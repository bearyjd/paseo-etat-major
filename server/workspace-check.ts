import type { PendingProposal } from "../shared/contracts.ts";
import type { WorkspaceState } from "../shared/review-contract.ts";
import type { GitHubConfig } from "./github-config.ts";
import { blobSha, openMergeReader, type CommitFiles, type MergeReader } from "./github-review.ts";
import { readWorkspaceFile } from "./task-source.ts";

// Whether the workspace on this host already has a merged proposal. It compares the record's file in the workspace with
// the versions GitHub holds, and only reads: pulling stays a person's own step.

const CHECK_MS = 8_000;
const FOLDERS = {
  review: "tasks", task: "tasks", feature: "features", milestone: "milestones", decision: "decisions", "source-review": "research", brainstorm: "research",
} as const satisfies Record<PendingProposal["kind"], string>;

export interface MergedProposal {
  readonly kind: PendingProposal["kind"];
  readonly subject: string;
  readonly project: string;
  readonly number: number;
  /** The commit the plugin published. */
  readonly head: string;
}

/** The record files a merged pull request changed, relative to the workspace. Undefined when the record's own file is not exactly one of them. */
function recordFiles(paths: readonly string[], workspacePath: string, { kind, subject, project }: MergedProposal): readonly string[] | undefined {
  const root = workspacePath ? `${workspacePath}/` : "";
  const inside = paths.filter((path) => path.startsWith(root)).map((path) => path.slice(root.length));
  const isFile = (path: string, start: string) => path.startsWith(start) && /^[^/\\\p{C}]+\.md$/u.test(path.slice(start.lastIndexOf("/") + 1));
  const own = inside.filter((path) => isFile(path, `${FOLDERS[kind]}/${subject}-`));
  if (own.length !== 1) return;
  // A Brainstorm pull request also adds the milestones and features it proposes.
  return kind === "brainstorm" ? [...own, ...inside.filter((path) => isFile(path, `milestones/${project}/`) || isFile(path, `features/${project}/`))] : own;
}

interface Placed { readonly merge: string; readonly files: readonly string[] }
interface Versions { readonly after: CommitFiles; readonly before: readonly CommitFiles[] }
interface Held { readonly path: string; readonly at: string; readonly blob: string | null | undefined }

/** Checks merged proposals against the workspace. What a merge changed never changes again, so it is kept in memory once read. */
export function createWorkspaceCheck(open: (config: GitHubConfig, signal: AbortSignal) => MergeReader = openMergeReader) {
  const placed = new Map<string, Placed>();
  const versions = new Map<string, Versions>();

  return async function check(config: GitHubConfig, workspace: string, proposals: readonly MergedProposal[]): Promise<WorkspaceState[]> {
    if (proposals.length === 0) return [];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CHECK_MS);
    const reader = open(config, controller.signal);
    // One reading of the default branch serves every proposal of this call. It starts after they were seen merged.
    let current: Promise<CommitFiles> | undefined;

    async function stateOf(proposal: MergedProposal): Promise<WorkspaceState> {
      const key = [config.repository, config.workspacePath, proposal.project, proposal.kind, proposal.subject, proposal.number].join("\0");
      let place = placed.get(key);
      if (!place) {
        const merge = await reader.merge(proposal.number);
        const files = recordFiles(merge.paths, config.workspacePath, proposal);
        if (!files) return "unknown";
        placed.set(key, place = { merge: merge.commit, files });
      }
      const { merge, files } = place;
      const now = await (current ??= reader.current());
      const root = config.workspacePath ? `${config.workspacePath}/` : "";
      const hold = async (path: string): Promise<Held> => {
        const text = await readWorkspaceFile(workspace, path);
        return { path, at: root + path, blob: typeof text === "string" ? blobSha(text) : text };
      };
      const held = await Promise.all(files.map(hold));
      // The workspace holds what GitHub holds now, so there is nothing to pull, whatever was edited after the merge.
      // A file that neither has any more says nothing yet: it may have been renamed on GitHub.
      const open = held.filter(({ at, blob }) => blob === null || blob !== now.get(at));
      if (open.length === 0) return "in";
      let known = versions.get(key);
      if (!known) {
        const read = await reader.versions(merge, proposal.head);
        // Only what the checks below ask for is kept: the record's files, their copies, and the names in their folders.
        const own = new Set(held.map(({ at }) => at));
        const texts = new Set(held.map(({ at }) => read.after.get(at)));
        const folders = [...new Set(files.map((path) => `${root}${path.split("/")[0]}/`))];
        const keep = (all: CommitFiles, wanted: (path: string, blob: string) => boolean): CommitFiles => new Map([...all].filter(([path, blob]) => wanted(path, blob)));
        versions.set(key, known = {
          after: keep(read.after, (path, blob) => texts.has(blob) || (path.endsWith(".md") && folders.some((folder) => path.startsWith(folder)))),
          before: read.before.map((all) => keep(all, (path) => own.has(path))),
        });
      }
      const { after, before } = known;

      /** Where a file went that neither the workspace nor GitHub has under its merged name. */
      async function renamed({ path, at }: Held): Promise<WorkspaceState> {
        const folder = `${root}${path.split("/")[0]}/`;
        const added = [...now].filter(([name]) => !after.has(name));
        const id = path.startsWith(`${FOLDERS[proposal.kind]}/${proposal.subject}-`) ? `${root}${FOLDERS[proposal.kind]}/${proposal.subject}-` : undefined;
        const same = added.filter(([name, blob]) => blob === after.get(at) || (id !== undefined && name.startsWith(id) && name.endsWith(".md")));
        if (same.length > 0) {
          if (same.some(([name]) => !name.startsWith(root))) return "unknown";
          const copies = await Promise.all(same.map(async ([name, blob]) => ({ copy: await hold(name.slice(root.length)), blob })));
          if (copies.every(({ copy, blob }) => typeof copy.blob === "string" && (copy.blob === blob || copy.blob === after.get(at)))) return "in";
          // Only a new record was absent before the merge. An edited one had a file then, so its absence places nothing.
          return copies.some(({ copy }) => copy.blob === null) && before.some((version) => !version.has(at)) ? "behind" : "unknown";
        }
        // Deleted, or renamed and changed beyond recognition. Only a workspace that has every record of this kind added
        // since the merge is known to be past it.
        for (const [name, blob] of added) {
          if (name.startsWith(folder) && name.endsWith(".md") && (await hold(name.slice(root.length))).blob !== blob) return "unknown";
        }
        return "in";
      }

      const states = await Promise.all(open.map((file): WorkspaceState | Promise<WorkspaceState> => {
        const { at, blob } = file;
        if (blob === null && !now.has(at)) return renamed(file);
        if (blob !== null && blob === after.get(at)) return "in";
        return before.some((version) => (version.get(at) ?? null) === blob) ? "behind" : "unknown";
      }));
      return states.includes("behind") ? "behind" : states.includes("unknown") ? "unknown" : "in";
    }

    try {
      return await Promise.all(proposals.map((proposal) => stateOf(proposal).catch((): WorkspaceState => "unknown")));
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  };
}
