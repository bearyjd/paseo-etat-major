import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const REVIEWER_LIMIT = 80;
export const REASON_LIMIT = 1500;
export const PATCH_LIMIT = 16 * 1024;
export const ACCEPTANCE_LIMIT = 20;
export const CRITERION_LIMIT = 400;
export const GitHubRepository = z.string().max(140).regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/);
const Digest = z.string().regex(/^[a-f0-9]{64}$/);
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
    draft: z.object({ repository: GitHubRepository, digest: Digest }).optional(),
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

export const ReviewPullState = z.enum(["draft", "open", "merged", "closed", "unavailable"]);
export type ReviewPullState = z.infer<typeof ReviewPullState>;

const ReviewStatus = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["none", "unavailable"]) }),
  z.object({
    kind: z.literal("linked"),
    repository: GitHubRepository,
    number: z.number().int().positive(),
    state: ReviewPullState,
    proposal: ReviewInput.optional(),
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
