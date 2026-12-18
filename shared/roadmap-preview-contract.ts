import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { ANSWER_LIMIT, IMPORT_PATCH_LIMIT, ResearchDraftOffer, ResearchId } from "./research-import-contract.ts";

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
  z.object({
    ok: z.literal(true),
    patch: z.string().max(ROADMAP_PATCH_LIMIT),
    // Only when the request carried a research answer: the patch that records it, to be applied first.
    importPatch: z.string().max(IMPORT_PATCH_LIMIT).optional(),
    // Only with `importPatch`, and only when draft publishing is configured on the daemon.
    draft: ResearchDraftOffer.optional(),
  }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["refused", "too-large", "unsupported", "settings-changed", "unavailable", "exporter-too-old", "import-changed", "workspace-too-large"]),
    // Only with `refused`: État-major's field error, without the file it named.
    message: z.string().max(FIELD_ERROR_LIMIT).optional(),
  }),
]);
export type RoadmapPreviewResult = z.infer<typeof RoadmapPreviewResult>;

/** Asks État-major for a patch of new milestones and proposed features from a pasted JSON object. It writes nothing. */
export const roadmapPreview = defineRpc({
  name: "etat-major.roadmap.preview",
  input: z.object({
    proposal: z.string().min(1).max(PROPOSAL_LIMIT),
    revision: z.string().min(1).max(256),
    // Both or neither: the pasted research answer and the id its import preview showed. The roadmap is then checked
    // against a private copy of the workspace that already holds that research, so `research:<id>#fN` links resolve.
    importAnswer: z.string().min(1).max(ANSWER_LIMIT).optional(),
    researchId: ResearchId.optional(),
  }).strict().refine((i) => (i.importAnswer === undefined) === (i.researchId === undefined), "importAnswer and researchId go together"),
  output: RoadmapPreviewResult,
});
