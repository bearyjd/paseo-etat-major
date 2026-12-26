import { createHash } from "node:crypto";
import { z } from "zod";
import { EDITOR_FILE_LIMIT, type DraftResult, type EditorResult, type GitHubDestination, type ReviewInput, type ReviewPullState } from "../shared/review-contract.ts";
import type { MilestoneMoveInput } from "../shared/milestone-contract.ts";
import type { FollowedProposal } from "../shared/proposal-follow.ts";
import type { GitHubConfig } from "./github-config.ts";
import type { ReviewPatch } from "./review-patch.ts";

const MAX_RESPONSE = 8 * 1024 * 1024;
const Sha = z.string().regex(/^[a-f0-9]{40}$/);
const WithSha = z.object({ sha: Sha });
const Ref = z.object({ object: WithSha });
const Commit = z.object({ tree: WithSha, parents: z.array(WithSha) });
const DefaultBranch = z.object({ default_branch: z.string().min(1).max(250) });
const PublicRepository = DefaultBranch.extend({ private: z.literal(false), archived: z.literal(false) });
const Tree = z.object({ truncated: z.literal(false), tree: z.array(z.object({
  path: z.string(), type: z.string(), mode: z.string(), sha: Sha,
})) });
const Pull = z.object({
  number: z.number().int().positive(),
  state: z.enum(["open", "closed"]).optional(),
  head: z.object({ sha: Sha, repo: z.object({ full_name: z.string() }) }),
  base: z.object({ ref: z.string() }),
});
const Pulls = z.array(Pull).max(2);
const PullState = Pull.extend({
  state: z.enum(["open", "closed"]),
  draft: z.boolean(),
  merged: z.boolean(),
  head: Pull.shape.head.extend({ ref: z.string() }),
});

class GitHubResponseError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("GitHub rejected the request.");
    this.status = status;
  }
}
class BaseChanged extends Error {}

type Network = typeof globalThis.fetch;
function githubRequest(config: GitHubDestination & { token?: string }, send: Network, signal: AbortSignal) {
  return async function request<T extends z.ZodType>(
    path: string, schema: T, method: "GET" | "POST" = "GET", data?: object,
  ): Promise<z.infer<T>> {
    const endpoint = `https://api.github.com/repos/${config.repository}${path ? `/${path}` : ""}`;
    const response = await send(endpoint, {
      method, redirect: "error", signal,
      headers: {
        Accept: "application/vnd.github+json",
        ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "paseo-etat-major",
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new GitHubResponseError(response.status);
    }
    const chunks: Uint8Array[] = [];
    let length = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE) {
        await reader.cancel().catch(() => {});
        throw new Error("GitHub response exceeded the limit.");
      }
      chunks.push(value);
    }
    return schema.parse(JSON.parse(Buffer.concat(chunks, length).toString("utf8")));
  };
}

export function blobSha(contents: string) {
  return createHash("sha1").update(`blob ${Buffer.byteLength(contents)}\0`).update(contents).digest("hex");
}

export function draftDigest(config: GitHubDestination, workspace: string, change: ReviewPatch) {
  return createHash("sha256").update(JSON.stringify([
    config.repository, config.workspacePath, workspace, change.path, blobSha(change.original), blobSha(change.proposed),
  ])).digest("hex");
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
const branchRef = (name: string) => `git/ref/heads/${encodePath(name)}`;
const taskPath = (config: GitHubDestination, change: ReviewPatch) => [config.workspacePath, change.path].filter(Boolean).join("/");

async function checkedTaskTree(request: ReturnType<typeof githubRequest>, parent: string, path: string, blob: string) {
  const original = await request(`git/commits/${parent}`, Commit);
  const { tree } = await request(`git/trees/${original.tree.sha}?recursive=1`, Tree);
  const file = tree.find((entry) => entry.path === path);
  if (!file || !["100644", "100755"].includes(file.mode) || file.type !== "blob" || file.sha !== blob) throw new BaseChanged();
  return { tree: original.tree.sha, mode: file.mode };
}

export async function prepareGitHubEditor(
  config: GitHubDestination, change: ReviewPatch, send: Network = globalThis.fetch,
): Promise<EditorResult> {
  if (Buffer.byteLength(change.proposed) > EDITOR_FILE_LIMIT) return { ok: false, code: "too-large" };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const request = githubRequest(config, send, controller.signal);
    const { default_branch: branch } = await request("", PublicRepository);
    const { object: { sha } } = await request(branchRef(branch), Ref);
    const path = taskPath(config, change);
    await checkedTaskTree(request, sha, path, blobSha(change.original));
    return {
      ok: true,
      url: `https://github.com/${config.repository}/edit/${encodePath(branch)}/${encodePath(path)}`,
      proposed: change.proposed,
    };
  } catch (error) {
    return { ok: false, code: error instanceof BaseChanged ? "base-changed" : "github-failed" };
  } finally {
    clearTimeout(timeout);
  }
}

const titles = { approve: "Approve", reject: "Reject", rework: "Request rework for" } as const;

export type PublishedReview = Extract<DraftResult, { ok: false }> | { ok: false; code: "pr-closed" } | {
  ok: true;
  number: number;
  head: string;
};

interface DraftSubject {
  /** Branch names are `${prefix}/${id}-${hash}`; tasks keep their original prefix so existing links stay valid. */
  readonly prefix: string;
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** A matched pull request that is no longer open is reported instead of being presented as new. */
  readonly rejectClosed?: boolean;
}

export function createGitHubDraft(
  config: GitHubConfig, review: ReviewInput, change: ReviewPatch, send: Network = globalThis.fetch,
): Promise<PublishedReview> {
  return publishDraft(config, {
    prefix: "etat-major/review", id: review.task, title: `${titles[review.outcome]} ${review.task}`,
    body: `Review proposal for \`${review.task}\`. See the task diff for the proposed outcome.`,
  }, change, send);
}

function milestoneTitle(move: MilestoneMoveInput): string {
  const others = [move.outcome !== undefined && "outcome", move.target_date !== undefined && "target date", move.checkpoints !== undefined && "checkpoints"].filter(Boolean);
  if (others.length === 0 && move.horizon) return `Move ${move.milestone} to ${move.horizon}`;
  return `Update ${move.milestone}: ${[move.horizon && "horizon", ...others].filter(Boolean).join(", ")}`;
}

export function createGitHubMilestoneDraft(
  config: GitHubConfig, move: MilestoneMoveInput, change: ReviewPatch, send: Network = globalThis.fetch,
): Promise<PublishedReview> {
  return publishDraft(config, {
    prefix: "etat-major/milestone", id: move.milestone, title: milestoneTitle(move),
    body: `Milestone proposal for \`${move.milestone}\`. See the milestone diff for the proposed change.`,
    rejectClosed: true,
  }, change, send);
}

/** The branch prefix of each followed kind. Its publisher and its status check share it. */
const FOLLOWED_PREFIX = {
  decision: "etat-major/decision",
  "source-review": "etat-major/research-review",
  brainstorm: "etat-major/research",
  task: "etat-major/task",
  feature: "etat-major/feature",
} as const satisfies Record<FollowedProposal["kind"], string>;

const FIELD_NAMES = { acceptance: "acceptance", depends_on: "dependencies" } as const;
export interface RecordDraftSubject {
  readonly kind: "task" | "feature";
  readonly record: string;
  readonly fields: readonly (keyof typeof FIELD_NAMES)[];
}

/** An edit of one task's or feature's acceptance items or dependencies. Tasks and features have separate prefixes because their ids overlap. */
export function createGitHubRecordDraft(
  config: GitHubConfig, subject: RecordDraftSubject, change: ReviewPatch, send: Network = globalThis.fetch,
): Promise<PublishedReview> {
  const { kind, record, fields } = subject;
  return publishDraft(config, {
    prefix: FOLLOWED_PREFIX[kind], id: record, title: `Update ${fields.map((field) => FIELD_NAMES[field]).join(" and ")} of ${kind} ${record}`,
    body: `Proposed edit of ${kind} \`${record}\`. It does not record acceptance or mark work done. See the diff for the proposed change.`,
    rejectClosed: true,
  }, change, send);
}

async function publishDraft(
  config: GitHubConfig, subject: DraftSubject, change: ReviewPatch, send: Network,
): Promise<PublishedReview> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  const request = githubRequest(config, send, controller.signal);
  const path = taskPath(config, change);
  const previousBlob = blobSha(change.original);
  const nextBlob = blobSha(change.proposed);
  const { title } = subject;
  const owner = config.repository.split("/")[0]!;
  try {
    const { default_branch: base } = await request("", DefaultBranch);
    const hash = createHash("sha256").update(JSON.stringify([base, path, previousBlob, nextBlob])).digest("hex");
    const branch = `${subject.prefix}/${subject.id}-${hash.slice(0, 24)}`;

    async function findBranch() {
      try {
        return (await request(branchRef(branch), Ref)).object.sha;
      } catch (error) {
        if (error instanceof GitHubResponseError && error.status === 404) return;
        throw error;
      }
    }

    async function proposedTree(parent: string) {
      const original = await checkedTaskTree(request, parent, path, previousBlob);
      return (await request("git/trees", WithSha, "POST", {
        base_tree: original.tree, tree: [{ path, mode: original.mode, type: "blob", content: change.proposed }],
      })).sha;
    }

    async function verifyBranch(head: string) {
      const commit = await request(`git/commits/${head}`, Commit);
      if (commit.parents.length !== 1 || commit.tree.sha !== await proposedTree(commit.parents[0]!.sha)) throw new BaseChanged();
    }

    let head = await findBranch();
    if (head) {
      await verifyBranch(head);
    } else {
      const { object: { sha: parent } } = await request(branchRef(base), Ref);
      const tree = await proposedTree(parent);
      const commit = await request("git/commits", WithSha, "POST", { message: title, tree, parents: [parent] });
      try {
        const created = await request("git/refs", Ref, "POST", { ref: `refs/heads/${branch}`, sha: commit.sha });
        if (created.object.sha !== commit.sha) throw new BaseChanged();
        head = commit.sha;
      } catch (error) {
        if (!(error instanceof GitHubResponseError) || error.status !== 422) throw error;
        const concurrent = await findBranch();
        if (!concurrent) throw error;
        await verifyBranch(concurrent);
        head = concurrent;
      }
    }

    async function findPull() {
      const query = new URLSearchParams({ head: `${owner}:${branch}`, base, state: "all", per_page: "2" });
      const pulls = await request(`pulls?${query}`, Pulls);
      if (pulls.length > 1) throw new Error("More than one pull request matches the review branch.");
      return pulls[0];
    }

    let pull = await findPull();
    if (!pull) {
      try {
        pull = await request("pulls", Pull, "POST", {
          title, head: branch, base, draft: true,
          body: subject.body,
        });
      } catch (error) {
        if (!(error instanceof GitHubResponseError) || error.status !== 422) throw error;
        pull = await findPull();
        if (!pull) throw error;
      }
    }
    if (subject.rejectClosed && pull.state === "closed" && pull.head.repo.full_name.toLowerCase() === config.repository) {
      return { ok: false, code: "pr-closed" };
    }
    if (pull.head.sha !== head || pull.head.repo.full_name.toLowerCase() !== config.repository || pull.base.ref !== base) {
      throw new BaseChanged();
    }
    return { ok: true, number: pull.number, head };
  } catch (error) {
    return { ok: false, code: error instanceof BaseChanged ? "base-changed" : "github-failed" };
  } finally {
    clearTimeout(timeout);
  }
}

export interface NewFileChange {
  readonly path: string;
  readonly content: string;
}

/** Binds a combined preview to its destination, the workspace it was made from and every path and content, in order. */
export function researchDigest(config: GitHubDestination, workspace: string, files: readonly NewFileChange[]) {
  return newFilesDigest("research", config, workspace, files);
}

/** The same binding for another kind of new-file proposal, so a digest made for one kind never opens another. */
export function newFilesDigest(kind: string, config: GitHubDestination, workspace: string, files: readonly NewFileChange[]) {
  return createHash("sha256").update(JSON.stringify([
    kind, config.repository, config.workspacePath, workspace, files.map((f) => [f.path, blobSha(f.content)]),
  ])).digest("hex");
}

/**
 * Publishes new files (the research import and the proposed milestones and features) as one draft pull request. Every
 * file must be absent from the default branch and no file may stand where a folder is needed. The branch name is derived
 * from the files, so a retry finds the same branch and pull request instead of creating another. One that is no longer
 * open is reported instead of being presented as new.
 */
export function createGitHubResearchDraft(
  config: GitHubConfig, files: readonly NewFileChange[], researchId: string, send: Network = globalThis.fetch,
): Promise<PublishedReview> {
  return publishNewFiles(config, files, {
    prefix: FOLLOWED_PREFIX.brainstorm, id: researchId, title: `Add research ${researchId} and proposed roadmap`,
    body: "Research import and roadmap proposal. The findings are ai-generated and unreviewed, and the features are proposed. See the diff.",
  }, send);
}

/** A proposed Decision as one new file. It is always `proposed`; a person decides it where the draft is reviewed. */
export function createGitHubDecisionDraft(
  config: GitHubConfig, files: readonly NewFileChange[], decisionId: string, send: Network = globalThis.fetch,
): Promise<PublishedReview> {
  return publishNewFiles(config, files, {
    prefix: FOLLOWED_PREFIX.decision, id: decisionId, title: `Propose decision ${decisionId}`,
    body: "Decision proposal. The decision is proposed, not decided: only a person records it. See the diff.",
  }, send);
}

/** A person's own answer to advice on a feature, as one new Decision file. Merging it is what records the decision. */
export function createGitHubAdviceDraft(
  config: GitHubConfig, files: readonly NewFileChange[], decisionId: string, send: Network = globalThis.fetch,
): Promise<PublishedReview> {
  return publishNewFiles(config, files, {
    prefix: FOLLOWED_PREFIX.decision, id: decisionId, title: `Record decision ${decisionId}`,
    body: "A person's decision on AI-generated advice, with their name and the date. Merging this records it. A source marked `checked_by: ai` was opened by an agent and is not a review. See the diff.",
  }, send);
}

/** A person's source review of one research record, as an in-place change of that file. The status is not changed. */
export function createGitHubResearchReviewDraft(
  config: GitHubConfig, researchId: string, change: ReviewPatch, send: Network = globalThis.fetch,
): Promise<PublishedReview> {
  return publishDraft(config, {
    prefix: FOLLOWED_PREFIX["source-review"], id: researchId, title: `Record source review of research ${researchId}`,
    body: "Source review of one research record, with the reviewer, date and evidence classes a person chose. The status is unchanged: a person sets it. See the diff.",
    rejectClosed: true,
  }, change, send);
}

interface NewFilesSubject {
  readonly prefix: string;
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

async function publishNewFiles(
  config: GitHubConfig, files: readonly NewFileChange[], subject: NewFilesSubject, send: Network,
): Promise<PublishedReview> {
  const researchId = subject.id;
  if (files.length === 0 || !/^\d{4}$/.test(researchId)) return { ok: false, code: "github-failed" };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  const request = githubRequest(config, send, controller.signal);
  const placed = files.map((f) => ({ ...f, at: [config.workspacePath, f.path].filter(Boolean).join("/") }));
  const owner = config.repository.split("/")[0]!;
  const { title } = subject;
  try {
    const { default_branch: base } = await request("", DefaultBranch);
    const hash = createHash("sha256").update(JSON.stringify([base, placed.map((f) => [f.at, blobSha(f.content)])])).digest("hex");
    const branch = `${subject.prefix}/${researchId}-${hash.slice(0, 24)}`;

    async function findBranch() {
      try {
        return (await request(branchRef(branch), Ref)).object.sha;
      } catch (error) {
        if (error instanceof GitHubResponseError && error.status === 404) return;
        throw error;
      }
    }

    async function proposedTree(parent: string) {
      const original = await request(`git/commits/${parent}`, Commit);
      const { tree } = await request(`git/trees/${original.tree.sha}?recursive=1`, Tree);
      const taken = new Map(tree.map((entry) => [entry.path, entry.type]));
      for (const file of placed) {
        const parts = file.at.split("/");
        const ancestors = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
        if (taken.has(file.at) || ancestors.some((a) => taken.get(a) === "blob")) throw new BaseChanged();
      }
      return (await request("git/trees", WithSha, "POST", {
        base_tree: original.tree.sha, tree: placed.map((f) => ({ path: f.at, mode: "100644", type: "blob", content: f.content })),
      })).sha;
    }

    async function verifyBranch(head: string) {
      const commit = await request(`git/commits/${head}`, Commit);
      if (commit.parents.length !== 1 || commit.tree.sha !== await proposedTree(commit.parents[0]!.sha)) throw new BaseChanged();
    }

    let head = await findBranch();
    if (head) {
      await verifyBranch(head);
    } else {
      const { object: { sha: parent } } = await request(branchRef(base), Ref);
      const tree = await proposedTree(parent);
      const commit = await request("git/commits", WithSha, "POST", { message: title, tree, parents: [parent] });
      try {
        const created = await request("git/refs", Ref, "POST", { ref: `refs/heads/${branch}`, sha: commit.sha });
        if (created.object.sha !== commit.sha) throw new BaseChanged();
        head = commit.sha;
      } catch (error) {
        if (!(error instanceof GitHubResponseError) || error.status !== 422) throw error;
        const concurrent = await findBranch();
        if (!concurrent) throw error;
        await verifyBranch(concurrent);
        head = concurrent;
      }
    }

    async function findPull() {
      const query = new URLSearchParams({ head: `${owner}:${branch}`, base, state: "all", per_page: "2" });
      const pulls = await request(`pulls?${query}`, Pulls);
      if (pulls.length > 1) throw new Error("More than one pull request matches the proposal branch.");
      return pulls[0];
    }

    let pull = await findPull();
    if (!pull) {
      try {
        pull = await request("pulls", Pull, "POST", {
          title, head: branch, base, draft: true,
          body: subject.body,
        });
      } catch (error) {
        if (!(error instanceof GitHubResponseError) || error.status !== 422) throw error;
        pull = await findPull();
        if (!pull) throw error;
      }
    }
    if (pull.state === "closed" && pull.head.repo.full_name.toLowerCase() === config.repository) return { ok: false, code: "pr-closed" };
    if (pull.head.sha !== head || pull.head.repo.full_name.toLowerCase() !== config.repository || pull.base.ref !== base) throw new BaseChanged();
    return { ok: true, number: pull.number, head };
  } catch (error) {
    return { ok: false, code: error instanceof BaseChanged ? "base-changed" : "github-failed" };
  } finally {
    clearTimeout(timeout);
  }
}

export function getGitHubReviewStatus(
  config: GitHubConfig, number: number, task: string, head: string, send: Network = globalThis.fetch,
): Promise<{ state: ReviewPullState; sameProposal: boolean }> {
  return pullStatus(config, number, `etat-major/review/${task}-`, head, send);
}

export function getGitHubMilestoneStatus(
  config: GitHubConfig, number: number, milestone: string, head: string, send: Network = globalThis.fetch,
): Promise<{ state: ReviewPullState; sameProposal: boolean }> {
  return pullStatus(config, number, `etat-major/milestone/${milestone}-`, head, send);
}

export function getGitHubProposalStatus(
  config: GitHubConfig, number: number, proposal: FollowedProposal, head: string, send: Network = globalThis.fetch,
): Promise<{ state: ReviewPullState; sameProposal: boolean }> {
  return pullStatus(config, number, `${FOLLOWED_PREFIX[proposal.kind]}/${proposal.subject}-`, head, send);
}

async function pullStatus(
  config: GitHubConfig, number: number, prefix: string, head: string, send: Network,
): Promise<{ state: ReviewPullState; sameProposal: boolean }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const request = githubRequest(config, send, controller.signal);
    const pull = await request(`pulls/${number}`, PullState);
    if (pull.number !== number || pull.head.repo.full_name.toLowerCase() !== config.repository ||
        !pull.head.ref.startsWith(prefix) || !/^[a-f0-9]{24}$/.test(pull.head.ref.slice(prefix.length))) {
      return { state: "unavailable", sameProposal: false };
    }
    const state = pull.merged ? "merged" : pull.state === "closed" ? "closed" : pull.draft ? "draft" : "open";
    return { state, sameProposal: pull.head.sha === head };
  } catch {
    return { state: "unavailable", sameProposal: false };
  } finally {
    clearTimeout(timeout);
  }
}

/** Every file of one commit: its path and its Git blob. */
export type CommitFiles = ReadonlyMap<string, string>;
const MergedPull = PullState.extend({ merged: z.literal(true), merge_commit_sha: Sha });
const CHANGED_FILES = 100;
const ChangedFiles = z.array(z.object({ filename: z.string().min(1).max(4096) })).max(CHANGED_FILES);

/**
 * Read-only lookups that place one merged pull request on the default branch, for the workspace check. Paths are those
 * of the repository. Everything throws when it cannot be read whole: a cut-off answer must never look like a missing file.
 */
export function openMergeReader(config: GitHubConfig, signal: AbortSignal, send: Network = globalThis.fetch) {
  const request = githubRequest(config, send, signal);
  const commit = (sha: string) => request(`git/commits/${sha}`, Commit);
  async function filesOf(sha: string): Promise<CommitFiles> {
    const { tree } = await request(`git/trees/${(await commit(sha)).tree.sha}?recursive=1`, Tree);
    return new Map(tree.filter((entry) => entry.type === "blob").map((entry) => [entry.path, entry.sha]));
  }
  async function parentFiles(sha: string): Promise<CommitFiles> {
    const parent = (await commit(sha)).parents[0];
    if (!parent) throw new Error("The commit has no parent.");
    return filesOf(parent.sha);
  }
  return {
    /** The commit a pull request was merged as on the default branch, and every path it changed. */
    async merge(number: number): Promise<{ readonly commit: string; readonly paths: readonly string[] }> {
      const [pull, repository, files] = await Promise.all([
        request(`pulls/${number}`, MergedPull), request("", DefaultBranch), request(`pulls/${number}/files?per_page=${CHANGED_FILES}`, ChangedFiles),
      ]);
      if (pull.number !== number || pull.base.ref !== repository.default_branch) throw new Error("Not merged into the default branch.");
      if (files.length === CHANGED_FILES) throw new Error("The list of changed files may be cut off.");
      return { commit: pull.merge_commit_sha, paths: files.map((file) => file.filename) };
    },
    /** The files of the default branch now. */
    async current(): Promise<CommitFiles> {
      const { default_branch } = await request("", DefaultBranch);
      return filesOf((await request(branchRef(default_branch), Ref)).object.sha);
    },
    /** The files right after the merge, and the two versions a workspace may still hold: before the merge, and what the proposal was made on. */
    async versions(merge: string, proposal: string): Promise<{ readonly after: CommitFiles; readonly before: readonly CommitFiles[] }> {
      const [after, ...before] = await Promise.all([filesOf(merge), parentFiles(merge), parentFiles(proposal)]);
      return { after, before };
    },
  };
}
export type MergeReader = ReturnType<typeof openMergeReader>;
