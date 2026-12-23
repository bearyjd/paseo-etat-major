import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { ScopedId } from "./roadmap-schema.ts";
import { allSeen } from "./unseen.ts";

// `etat-major task context`: one Markdown text about one task, for a person to copy. État-major keeps it within 16,384
// characters and writes control and format characters as codes. A raw one is refused.
export const PACK_LIMIT = 64 * 1024;
export const PACK_MESSAGE_LIMIT = 400;

// What may be shown and copied: nothing in it is there without being visible.
export const ContextPackText = z.string().min(1).max(PACK_LIMIT).refine(allSeen);

export const PACK_FAILURES = ["unsupported", "refused", "busy", "timeout", "too-large", "input-invalid", "settings-changed", "unavailable"] as const;
export type PackFailure = (typeof PACK_FAILURES)[number];

export const ContextPackResult = z.discriminatedUnion("ok", [
  // escaped: how many characters the plugin wrote as codes because they cannot be seen.
  z.object({ ok: z.literal(true), text: ContextPackText, escaped: z.number().int().min(0), preparedAt: z.string() }).strict(),
  // message: the field and reason État-major gave for a refusal.
  z.object({ ok: z.literal(false), code: z.enum(PACK_FAILURES), message: z.string().max(PACK_MESSAGE_LIMIT).optional() }).strict(),
]);
export type ContextPackResult = z.infer<typeof ContextPackResult>;

// Read-only and never cached. The text goes to the app that asked and nowhere else.
export const taskContextPack = defineRpc({
  name: "etat-major.task.context-pack",
  input: z.object({ task: ScopedId, revision: z.string().min(1).max(256) }).strict(),
  output: ContextPackResult,
});
