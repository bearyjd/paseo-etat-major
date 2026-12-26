import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { DECISION_LIST_LIMIT, ProposalDraftResult, ProposalFailureCode, REFUSED_MESSAGE_LIMIT, TEXT_LIMIT } from "./discover-proposal-contract.ts";
import { PROJECT_BRIEF_LIMIT, ProjectBriefText } from "./project-brief.ts";
import { GitHubRepository, REVIEWER_LIMIT } from "./review-contract.ts";
import { ScopedId } from "./roadmap-schema.ts";

// Advice on one feature: a recommendation, the case against it and a way ahead that survives that case. État-major writes
// the prompts and checks every answer (`advice prompt`, `advice decide`); a session runs them, one tap each; a person
// answers with one tap. An agent's source check is only ever stored as checked by AI, never as a review.

export const RECOMMENDATIONS = ["approve", "change", "postpone", "reject"] as const;
export const CHECK_RESULTS = ["supported", "partly", "not-supported", "could-not-open"] as const;
export const ANSWERS = ["agree", "postpone", "reject"] as const;
export type AdviceAnswer = (typeof ANSWERS)[number];
export const ADVICE_PATCH_LIMIT = 128 * 1024;

export const FindingRef = z.string().regex(/^research:\d{4}#f[1-9]\d{0,3}$/);
const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const Base = z.string().regex(/^[a-f0-9]{16}$/);
const Line = z.string().min(1).max(TEXT_LIMIT).refine((s) => s.trim() !== "" && !/[\p{C}\p{Zl}\p{Zp}]/u.test(s));

/** One cited finding in a prompt: the exact address when it may be shown, and who can confirm it. */
export const AdviceFinding = z.object({
  finding: FindingRef,
  claim: z.string().max(PROJECT_BRIEF_LIMIT),
  source: z.string().max(4096).refine((s) => !/[\s\p{C}]/u.test(s)).nullable(),
  // open: the prompt shows the address. withheld: it may be private, so only the person can confirm it.
  // undated: the address is shown, but no date is recorded for it, so only the person can confirm it. none: nobody can.
  access: z.enum(["open", "withheld", "undated", "none"]),
}).strict().refine((f) => (f.access === "open" || f.access === "undated") === (f.source !== null));
export type AdviceFinding = z.infer<typeof AdviceFinding>;

/** The first answer: a recommendation and one check of every cited finding. */
export const Recommendation = z.object({
  recommendation: z.enum(RECOMMENDATIONS),
  chosen: Line,
  rationale: Line,
  alternatives: z.array(z.object({ option: Line, why_not: Line }).strict()).min(1).max(DECISION_LIST_LIMIT),
  checks: z.array(z.object({ finding: FindingRef, result: z.enum(CHECK_RESULTS), quote: z.union([z.literal(""), Line]) }).strict()).max(DECISION_LIST_LIMIT),
}).strict();
export type Recommendation = z.infer<typeof Recommendation>;

/** The final answer: the same, after arguing against itself. Only this can be decided on. */
export const Advice = Recommendation.extend({
  against: z.array(Line).min(1).max(5),
  changed: Line,
  would_change: Line,
}).strict();
export type Advice = z.infer<typeof Advice>;

export const AdviceRound = z.object({
  base: Base,
  answer: z.union([Advice, Recommendation]),
  note: Line.optional(),
}).strict();
export type AdviceRound = z.infer<typeof AdviceRound>;

/** The person's own answer to advice they were shown. The name and the date are theirs. */
export const AdviceDecision = z.object({
  feature: ScopedId,
  base: Base,
  advice: Advice,
  answer: z.enum(ANSWERS),
  decided_name: z.string().trim().min(1).max(REVIEWER_LIMIT).pipe(Line),
  decided_on: z.iso.date(),
  opened: z.array(FindingRef).max(DECISION_LIST_LIMIT),
  note: Line.optional(),
}).strict();
export type AdviceDecision = z.infer<typeof AdviceDecision>;

const Failure = z.object({
  ok: z.literal(false),
  code: ProposalFailureCode,
  message: z.string().max(REFUSED_MESSAGE_LIMIT).optional(),
}).strict();

export const AdvicePrompt = z.object({
  base: Base,
  round: z.union([z.literal(1), z.literal(2)]),
  findings: z.array(AdviceFinding).max(DECISION_LIST_LIMIT),
  prompt: ProjectBriefText.max(PROJECT_BRIEF_LIMIT),
}).strict();
export type AdvicePrompt = z.infer<typeof AdvicePrompt>;

export const AdvicePromptResult = z.discriminatedUnion("ok", [
  // The repository is named only when draft publishing is configured, so the person knows where an answer would go.
  AdvicePrompt.extend({ ok: z.literal(true), repository: GitHubRepository.optional() }).strict(),
  Failure,
]);
export type AdvicePromptResult = z.infer<typeof AdvicePromptResult>;

export const AdviceDecisionResult = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    patch: z.string().max(ADVICE_PATCH_LIMIT),
    draft: z.object({ repository: GitHubRepository, digest: Digest }).strict().optional(),
  }).strict(),
  Failure,
]);
export type AdviceDecisionResult = z.infer<typeof AdviceDecisionResult>;

const Revision = z.string().min(1).max(256);

/** Asks État-major for the prompt of one round. It runs no model and sends nothing. */
export const advicePrompt = defineRpc({
  name: "etat-major.advice.prompt",
  input: z.object({ feature: ScopedId, revision: Revision, round: AdviceRound.optional() }).strict(),
  output: AdvicePromptResult,
});

export const AdviceCheckResult = z.discriminatedUnion("ok", [z.object({ ok: z.literal(true) }).strict(), Failure]);
export type AdviceCheckResult = z.infer<typeof AdviceCheckResult>;

/** Asks État-major whether a person could decide on a final answer, before it is shown. It writes nothing. */
export const adviceCheck = defineRpc({
  name: "etat-major.advice.check",
  input: z.object({ feature: ScopedId, revision: Revision, base: Base, answer: Advice }).strict(),
  output: AdviceCheckResult,
});

/** Asks État-major for the patch that records the person's answer. It writes nothing. */
export const advicePrepare = defineRpc({
  name: "etat-major.advice.prepare",
  input: z.object({ decision: AdviceDecision, revision: Revision }).strict(),
  output: AdviceDecisionResult,
});

/** Publishes that patch as a draft pull request. The digest ties it to the prepared patch. */
export const adviceCreateDraft = defineRpc({
  name: "etat-major.advice.create-draft",
  input: z.object({ decision: AdviceDecision, revision: Revision, digest: Digest }).strict(),
  output: ProposalDraftResult,
});

/** The findings that can back an approval: opened by the session and supporting, or opened by the person. */
export const backing = (advice: Recommendation, opened: readonly string[]): string[] =>
  advice.checks.filter((c) => c.result === "supported" || c.result === "partly" || opened.includes(c.finding)).map((c) => c.finding);

/** The status that an answer records. Agreeing with "change" approves the changed version. */
export function decidedStatus(advice: Recommendation, answer: AdviceAnswer): "approved" | "postponed" | "rejected" {
  const effective = answer === "agree" ? advice.recommendation : answer;
  return effective === "postpone" ? "postponed" : effective === "reject" ? "rejected" : "approved";
}
