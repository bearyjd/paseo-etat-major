import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { GitHubRepository } from "./review-contract.ts";

// État-major reads the pasted answer up to 1 MiB; the plugin keeps it far smaller so a paste stays quick to review.
export const ANSWER_LIMIT = 128 * 1024;
export const IMPORT_PATCH_LIMIT = 256 * 1024;
export const FINDINGS_LIMIT = 100;
export const FINDING_TEXT_LIMIT = 1000;
export const IMPORT_FIELD_ERROR_LIMIT = 240;
// The first exporter with `research import --preview`.
export const IMPORT_MIN_VERSION = "0.8.0";

/** True for exporters that have `research import --preview` (0.8.0 and newer). Older ones keep every other feature. */
export function supportsResearchImport(version: string): boolean {
  const m = /^(\d+)\.(\d+)\./.exec(version);
  return !!m && (Number(m[1]) > 0 || Number(m[2]) >= 8);
}

export const ResearchId = z.string().regex(/^\d{4}$/);
export const FindingId = z.string().regex(/^f[1-9]\d{0,3}$/);
/** One finding as the preview will record it. The text is shown as plain text only. */
export const ImportFinding = z.object({ id: FindingId, text: z.string().max(FINDING_TEXT_LIMIT) }).strict();
export type ImportFinding = z.infer<typeof ImportFinding>;

export const ImportFailureCode = z.enum(["refused", "too-large", "exporter-too-old", "settings-changed", "unavailable"]);
export type ImportFailureCode = z.infer<typeof ImportFailureCode>;

export const ImportPreviewResult = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    patch: z.string().max(IMPORT_PATCH_LIMIT),
    id: ResearchId,
    findings: z.array(ImportFinding).min(1).max(FINDINGS_LIMIT),
  }).strict(),
  z.object({
    ok: z.literal(false),
    code: ImportFailureCode,
    // Only with `refused`: État-major's field error, without the file it named.
    message: z.string().max(IMPORT_FIELD_ERROR_LIMIT).optional(),
  }).strict(),
]);
export type ImportPreviewResult = z.infer<typeof ImportPreviewResult>;

/** Asks État-major for the patch that would record a pasted research answer as unreviewed findings. It writes nothing. */
export const researchImportPreview = defineRpc({
  name: "etat-major.research.import-preview",
  input: z.object({ answer: z.string().min(1).max(ANSWER_LIMIT), revision: z.string().min(1).max(256) }).strict(),
  output: ImportPreviewResult,
});

const Digest = z.string().regex(/^[a-f0-9]{64}$/);

export const ResearchDraftResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), number: z.number().int().positive(), remembered: z.boolean() }).strict(),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "changed", "base-changed", "pr-closed", "github-failed"]) }).strict(),
]);
export type ResearchDraftResult = z.infer<typeof ResearchDraftResult>;

/** The destination a combined patch can be published to, with a digest that ties it to that exact preview. */
export const ResearchDraftOffer = z.object({ repository: GitHubRepository, digest: Digest, files: z.number().int().min(2).max(41) }).strict();
export type ResearchDraftOffer = z.infer<typeof ResearchDraftOffer>;

/** Publishes the previewed import and roadmap patches together as one draft pull request. The digest ties it to that preview. */
export const researchCreateDraft = defineRpc({
  name: "etat-major.research.create-draft",
  input: z.object({
    answer: z.string().min(1).max(ANSWER_LIMIT),
    proposal: z.string().min(1).max(64 * 1024),
    researchId: ResearchId,
    revision: z.string().min(1).max(256),
    digest: Digest,
  }).strict(),
  output: ResearchDraftResult,
});
