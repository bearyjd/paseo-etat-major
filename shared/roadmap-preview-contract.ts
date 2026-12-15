import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// The builder's own cap on the proposal file.
export const PROPOSAL_LIMIT = 64 * 1024;
export const ROADMAP_PATCH_LIMIT = 256 * 1024;
export const FIELD_ERROR_LIMIT = 240;

/** UTF-8 size without TextEncoder, which not every app runtime has. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export const RoadmapPreviewResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), patch: z.string().max(ROADMAP_PATCH_LIMIT) }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["refused", "too-large", "unsupported", "settings-changed", "unavailable"]),
    // Only with `refused`: État-major's field error, without the file it named.
    message: z.string().max(FIELD_ERROR_LIMIT).optional(),
  }),
]);
export type RoadmapPreviewResult = z.infer<typeof RoadmapPreviewResult>;

/** Asks État-major for a patch of new milestones and proposed features from a pasted JSON object. It writes nothing. */
export const roadmapPreview = defineRpc({
  name: "etat-major.roadmap.preview",
  input: z.object({ proposal: z.string().min(1).max(PROPOSAL_LIMIT), revision: z.string().min(1).max(256) }).strict(),
  output: RoadmapPreviewResult,
});
