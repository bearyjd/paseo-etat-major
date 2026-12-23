import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { GitHubRepository, PATCH_LIMIT } from "./review-contract.ts";
import { ScopedId } from "./roadmap-schema.ts";

const Text = z.string().min(1).max(1000);
const Item = z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/), text: Text });

/** A bounded change to one task or feature. Only the fields that differ are sent; État-major validates them and builds the patch. */
export const RecordChangeInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("task"), record: ScopedId, acceptance: z.array(Text).max(20).optional(), depends_on: z.array(ScopedId).max(20).optional() }),
  z.object({ kind: z.literal("feature"), record: ScopedId, acceptance: z.array(Item).max(20).optional() }),
]).refine((input) => input.acceptance !== undefined || ("depends_on" in input && input.depends_on !== undefined), "Nothing to change");
export type RecordChangeInput = z.infer<typeof RecordChangeInput>;

const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const RecordChangeResult = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    patch: z.string().max(PATCH_LIMIT),
    // Present only when draft publishing is configured and the file change could be rebuilt and checked.
    draft: z.object({ repository: GitHubRepository, digest: Digest }).optional(),
  }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "stale", "rejected", "no-change", "unsupported"]) }),
]);
export type RecordChangeResult = z.infer<typeof RecordChangeResult>;

/** Prepares a Git patch for a task or feature change. Preparing writes and publishes nothing. */
export const recordPrepareChange = defineRpc({
  name: "etat-major.record.prepare-change",
  input: RecordChangeInput,
  output: RecordChangeResult,
});

const RecordDraftResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), number: z.number().int().positive(), remembered: z.boolean() }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "stale", "record-changed", "base-changed", "pr-closed", "github-failed"]) }),
]);
export type RecordDraftResult = z.infer<typeof RecordDraftResult>;

/** Publishes the previewed task or feature change as a draft pull request. The digest ties it to that exact preview. */
export const recordCreateDraft = defineRpc({
  name: "etat-major.record.create-draft",
  input: z.object({ change: RecordChangeInput, digest: Digest }),
  output: RecordDraftResult,
});
