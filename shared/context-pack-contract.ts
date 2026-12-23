import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { ScopedId } from "./roadmap-schema.ts";

// `etat-major task context`: one Markdown text about one task, for a person to copy. État-major keeps it within 16,384
// characters and writes control and format characters as codes. A raw one is refused.
export const PACK_LIMIT = 64 * 1024;
export const PACK_MESSAGE_LIMIT = 400;

// Characters that draw nothing but are in none of the refused categories: combining grapheme joiner, Hangul fillers,
// Khmer inherent vowels, Mongolian and other variation selectors (U+FE0F follows ordinary emoji), blank Braille,
// private use, noncharacters and the default-ignorable block. Explicit ranges, because an older engine may not know the property.
const UNSEEN = "\\u034f\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u2800\\u3164\\ufe00-\\ufe0f\\uffa0\\ufffc\\ufffe\\uffff\\u{e0000}-\\u{e0fff}\\p{Co}";
const REFUSED = "\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}";

/** Writes each character a person cannot see as a code, in the form État-major uses (`\ufe0f`), and counts them. */
export function showUnseen(text: string): { readonly text: string; readonly escaped: number } {
  let escaped = 0;
  const shown = text.replace(new RegExp(`(?![${REFUSED}])[${UNSEEN}]`, "gu"), (ch) => {
    escaped += 1;
    const hex = ch.codePointAt(0)!.toString(16);
    return hex.length <= 4 ? `\\u${hex.padStart(4, "0")}` : `\\U${hex.padStart(8, "0")}`;
  });
  return { text: shown, escaped };
}

// What may be shown and copied: nothing in it is there without being visible.
export const ContextPackText = z.string().min(1).max(PACK_LIMIT).refine(
  (text) => !new RegExp(`[${REFUSED}${UNSEEN}]`, "u").test(text.replaceAll("\n", "")),
);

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
