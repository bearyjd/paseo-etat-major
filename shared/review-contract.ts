import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const REVIEWER_LIMIT = 80;
export const REASON_LIMIT = 1500;
export const PATCH_LIMIT = 16 * 1024;
export const EDITOR_FILE_LIMIT = 64 * 1024;
export const ACCEPTANCE_LIMIT = 20;
export const CRITERION_LIMIT = 400;
export const GitHubRepository = z.string().max(140).regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/);
export const GitHubWorkspacePath = z.string().max(240).regex(/^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*)?$/);
export interface GitHubDestination { repository: string; workspacePath: string }
const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const Destination = z.object({ repository: GitHubRepository, digest: Digest });
const reviewer = z.string().trim().min(1).max(REVIEWER_LIMIT).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);
const reason = z.string().trim().min(1).max(REASON_LIMIT)
  .transform((text) => text.replaceAll("\r\n", "\n"))
  .refine((text) => /^[^\p{C}\p{Zl}\p{Zp}]+$/u.test(text.replaceAll("\n", " ")));
const task = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}\/[0-9]{1,32}$/);

export const ReviewInput = z.discriminatedUnion("outcome", [
  z.object({ task, reviewer, outcome: z.literal("approve") }),
  z.object({ task, reviewer, outcome: z.enum(["reject", "rework"]), reason }),
]);
export type ReviewInput = z.infer<typeof ReviewInput>;

const ReviewResult = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    patch: z.string().max(PATCH_LIMIT),
    draft: Destination.optional(),
    editor: Destination.optional(),
  }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "not-in-review", "task-changed"]) }),
]);
export type ReviewResult = z.infer<typeof ReviewResult>;

export const reviewPrepare = defineRpc({
  name: "etat-major.review.prepare",
  input: ReviewInput,
  output: ReviewResult,
});

const DraftResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), number: z.number().int().positive(), remembered: z.boolean() }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "task-changed", "base-changed", "github-failed"]) }),
]);
export type DraftResult = z.infer<typeof DraftResult>;

export const reviewCreateDraft = defineRpc({
  name: "etat-major.review.create-draft",
  input: z.object({ review: ReviewInput, digest: Digest }),
  output: DraftResult,
});

export const EditorFile = z.object({
  ok: z.literal(true),
  url: z.string().max(4096).regex(/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/edit\/[^\s?#]+$/),
  proposed: z.string().max(EDITOR_FILE_LIMIT),
});
const EditorResult = z.discriminatedUnion("ok", [
  EditorFile,
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "task-changed", "base-changed", "github-failed", "too-large"]) }),
]);
export type EditorResult = z.infer<typeof EditorResult>;

export const reviewPrepareEditor = defineRpc({
  name: "etat-major.review.prepare-editor",
  input: z.object({ review: ReviewInput, digest: Digest }),
  output: EditorResult,
});

export const ReviewPullState = z.enum(["draft", "open", "merged", "closed", "unavailable"]);
export type ReviewPullState = z.infer<typeof ReviewPullState>;

/** Whether the workspace on the host has a merged change: it has it, it does not have it yet, or that could not be told. */
export const WorkspaceState = z.enum(["in", "behind", "unknown"]);
export type WorkspaceState = z.infer<typeof WorkspaceState>;

const ReviewStatus = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["none", "unavailable"]) }),
  z.object({
    kind: z.literal("linked"),
    repository: GitHubRepository,
    number: z.number().int().positive(),
    state: ReviewPullState,
    proposal: ReviewInput.optional(),
    // Merged only.
    workspace: WorkspaceState.optional(),
  }),
]);
export type ReviewStatus = z.infer<typeof ReviewStatus>;

export const reviewStatus = defineRpc({
  name: "etat-major.review.status",
  input: z.object({ task }),
  output: ReviewStatus,
});

export const RecordedAcceptance = z.object({
  by: z.string().min(1).max(REVIEWER_LIMIT * 2),
  on: z.iso.date(),
});

const TaskReviewDetails = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unavailable") }),
  z.object({
    kind: z.literal("available"),
    criteria: z.array(z.string().min(1).max(CRITERION_LIMIT * 2)).max(ACCEPTANCE_LIMIT),
    omitted: z.number().int().nonnegative(),
    accepted: RecordedAcceptance.optional(),
  }),
]);
export type TaskReviewDetails = z.infer<typeof TaskReviewDetails>;

export const reviewDetails = defineRpc({
  name: "etat-major.review.details",
  input: z.object({ task }),
  output: TaskReviewDetails,
});
