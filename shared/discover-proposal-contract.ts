import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { FINDING_KINDS } from "./discover-schema.ts";
import { FindingId, ResearchId, supportsResearchImport } from "./research-import-contract.ts";
import { GitHubRepository, PATCH_LIMIT, REVIEWER_LIMIT } from "./review-contract.ts";

// Two human steps of the research loop, each prepared by État-major as a patch: a person's source review of one research
// record (`research review propose`) and a proposed Decision (`decision propose`). Both are shown and copied only, or
// published as a draft pull request when that is configured. Neither ever sets `reviewed`, `decided_by` or `decided_on`:
// the person adds those lines where they apply the patch. Both need exporter 0.8.0 or newer.

/** The evidence classes État-major accepts for a checked finding. */
export const REVIEW_EVIDENCE = ["firsthand", "author", "secondhand", "opinion", "unverified"] as const;
export const REVIEW_FINDINGS_LIMIT = 20;
export const DECISION_LIST_LIMIT = 20;
export const TEXT_LIMIT = 1000;
export const REFUSED_MESSAGE_LIMIT = 240;

/** True for exporters that have `research review propose` and `decision propose` (0.8.0 and newer). Older ones keep every other feature. */
export const supportsResearchReview = supportsResearchImport;

const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const Text = z.string().trim().min(1).max(TEXT_LIMIT);
const Plain = z.string().regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);

/**
 * The person's own review. The reviewer name and the date are typed or confirmed by the person; nothing here has a default,
 * and État-major refuses what it does not accept (a date for a source that is already dated, a verified class for a finding
 * without a URL, a record that changed since the export).
 */
export const ResearchReviewInput = z.object({
  research: ResearchId,
  reviewer: z.string().trim().min(1).max(REVIEWER_LIMIT).pipe(Plain),
  reviewed_on: z.iso.date(),
  findings: z.array(z.object({
    id: FindingId,
    evidence: z.enum(REVIEW_EVIDENCE),
    date: z.iso.date().optional(),
    kind: z.enum(FINDING_KINDS).optional(),
  }).strict()).min(1).max(REVIEW_FINDINGS_LIMIT),
}).strict();
export type ResearchReviewInput = z.infer<typeof ResearchReviewInput>;

/** A research reference, such as `research:0007#f1`. État-major checks that it resolves to a finding of reviewed research. */
export const EvidenceRef = z.string().regex(/^research:\d{4}(?:#f[1-9]\d{0,3})?$/);

/** The person's own decision fields. The patch is always `proposed`; only a person records the decision. */
export const DecisionInput = z.object({
  question: Text,
  chosen: Text,
  rationale: Text,
  alternatives: z.array(z.object({ option: Text, why_not: Text }).strict()).min(1).max(DECISION_LIST_LIMIT),
  evidence: z.array(EvidenceRef).min(1).max(DECISION_LIST_LIMIT),
}).strict();
export type DecisionInput = z.infer<typeof DecisionInput>;

export const ProposalFailureCode = z.enum(["unavailable", "settings-changed", "exporter-too-old", "stale", "refused"]);
export type ProposalFailureCode = z.infer<typeof ProposalFailureCode>;

export const ProposalPatchResult = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    patch: z.string().max(PATCH_LIMIT),
    // Present only when draft publishing is configured. The digest ties a draft to this exact preview.
    draft: z.object({ repository: GitHubRepository, digest: Digest }).strict().optional(),
  }).strict(),
  z.object({
    ok: z.literal(false),
    code: ProposalFailureCode,
    // Only with `refused`: État-major's field error, without the file it named.
    message: z.string().max(REFUSED_MESSAGE_LIMIT).optional(),
  }).strict(),
]);
export type ProposalPatchResult = z.infer<typeof ProposalPatchResult>;

export const ProposalDraftResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), number: z.number().int().positive(), remembered: z.boolean() }).strict(),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "changed", "base-changed", "pr-closed", "github-failed"]) }).strict(),
]);
export type ProposalDraftResult = z.infer<typeof ProposalDraftResult>;

const Revision = z.string().min(1).max(256);

/** Asks État-major for the patch that records a person's source review of one research record. It writes nothing. */
export const researchReviewPrepare = defineRpc({
  name: "etat-major.research.review-prepare",
  input: z.object({ review: ResearchReviewInput, revision: Revision }).strict(),
  output: ProposalPatchResult,
});

/** Publishes the previewed review patch as a draft pull request. The digest ties it to that preview. */
export const researchReviewCreateDraft = defineRpc({
  name: "etat-major.research.review-create-draft",
  input: z.object({ review: ResearchReviewInput, revision: Revision, digest: Digest }).strict(),
  output: ProposalDraftResult,
});

/** Asks État-major for the patch that creates a `proposed` Decision from a person's fields. It writes nothing. */
export const decisionPrepare = defineRpc({
  name: "etat-major.decision.prepare",
  input: z.object({ decision: DecisionInput, revision: Revision }).strict(),
  output: ProposalPatchResult,
});

/** Publishes the previewed Decision patch as a draft pull request. The digest ties it to that preview. */
export const decisionCreateDraft = defineRpc({
  name: "etat-major.decision.create-draft",
  input: z.object({ decision: DecisionInput, revision: Revision, digest: Digest }).strict(),
  output: ProposalDraftResult,
});
