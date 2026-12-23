import type { PendingProposal } from "../shared/contracts.ts";
import type { WorkspaceState } from "../shared/review-contract.ts";
import type { GitHubConfig } from "./github-config.ts";
import { blobSha, openMergeReader, type BlobAt, type MergeReader } from "./github-review.ts";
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
interface Versions { readonly after: BlobAt; readonly before: readonly BlobAt[] }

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
    let current: Promise<BlobAt> | undefined;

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
      const held = await Promise.all(files.map(async (path) => {
        const text = await readWorkspaceFile(workspace, path);
        return { at: [config.workspacePath, path].filter(Boolean).join("/"), blob: typeof text === "string" ? blobSha(text) : text };
      }));
      // The workspace holds what GitHub holds now, so there is nothing to pull, whatever was edited after the merge.
      const open = held.filter(({ at, blob }) => blob !== now(at));
      if (open.length === 0) return "in";
      let known = versions.get(key);
      if (!known) {
        const read = await reader.versions(merge, proposal.head);
        const keep = (blobs: BlobAt): BlobAt => {
          const kept = new Map(held.map(({ at }) => [at, blobs(at)]));
          return (path) => kept.get(path) ?? null;
        };
        versions.set(key, known = { after: keep(read.after), before: read.before.map(keep) });
      }
      const { after, before } = known;
      const missing = open.filter(({ at, blob }) => blob !== after(at));
      if (missing.length === 0) return "in";
      return missing.some(({ at, blob }) => before.some((version) => version(at) === blob)) ? "behind" : "unknown";
    }

    try {
      return await Promise.all(proposals.map((proposal) => stateOf(proposal).catch((): WorkspaceState => "unknown")));
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  };
}
