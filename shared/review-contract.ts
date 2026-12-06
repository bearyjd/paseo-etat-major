import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const REVIEWER_LIMIT = 80;
export const REASON_LIMIT = 1500;
export const PATCH_LIMIT = 16 * 1024;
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
  z.object({ ok: z.literal(true), number: z.number().int().positive() }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "task-changed", "base-changed", "github-failed"]) }),
]);
export type DraftResult = z.infer<typeof DraftResult>;

export const reviewCreateDraft = defineRpc({
  name: "etat-major.review.create-draft",
  input: z.object({ review: ReviewInput, digest: Digest }),
  output: DraftResult,
});
