import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const REVIEWER_LIMIT = 80;
export const REASON_LIMIT = 1500;
export const PATCH_LIMIT = 16 * 1024;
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
  z.object({ ok: z.literal(true), patch: z.string().max(PATCH_LIMIT) }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "not-in-review", "task-changed"]) }),
]);
export type ReviewResult = z.infer<typeof ReviewResult>;

export const reviewPrepare = defineRpc({
  name: "etat-major.review.prepare",
  input: ReviewInput,
  output: ReviewResult,
});
