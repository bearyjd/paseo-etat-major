import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { PATCH_LIMIT } from "./review-contract.ts";
import { ScopedId } from "./roadmap-schema.ts";

const Text = z.string().min(1).max(1000);
const Item = z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/), text: Text });

/** A bounded change to one task or feature. Only the fields that differ are sent; État-major validates them and builds the patch. */
export const RecordChangeInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("task"), record: ScopedId, acceptance: z.array(Text).max(20).optional(), depends_on: z.array(ScopedId).max(20).optional() }),
  z.object({ kind: z.literal("feature"), record: ScopedId, acceptance: z.array(Item).max(20).optional() }),
]).refine((input) => input.acceptance !== undefined || ("depends_on" in input && input.depends_on !== undefined), "Nothing to change");
export type RecordChangeInput = z.infer<typeof RecordChangeInput>;

const RecordChangeResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), patch: z.string().max(PATCH_LIMIT) }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "stale", "rejected", "no-change", "unsupported"]) }),
]);
export type RecordChangeResult = z.infer<typeof RecordChangeResult>;

/** Prepares a Git patch for a task or feature change. It is shown and copied only; the plugin never writes it. */
export const recordPrepareChange = defineRpc({
  name: "etat-major.record.prepare-change",
  input: RecordChangeInput,
  output: RecordChangeResult,
});
