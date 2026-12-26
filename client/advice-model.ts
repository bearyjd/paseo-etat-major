import { Advice, Recommendation, backing, decidedStatus, type AdviceAnswer, type AdviceDecision, type AdvicePrompt } from "../shared/advice-contract.ts";
import { utf8Length } from "../shared/roadmap-preview-contract.ts";
import type { DiscoverVm } from "./discover-view-model.ts";
import { findOne, researchTarget } from "./links.ts";
import { hasDuplicateKeys } from "./research-links.ts";
import type { FeatureRow } from "./view-model.ts";

// Pure parts of the advice screen: which features can get advice, reading an answer, and what is said about it.

const ANSWER_LIMIT = 64 * 1024;

/** Proposed features that no decision has approved, rejected or replaced. A postponed one can be advised again. */
export function adviceCandidates(features: readonly FeatureRow[], discover: DiscoverVm): FeatureRow[] {
  if (!discover.decisionLinksComplete) return [];
  const settled = new Set(discover.decisions.filter((d) => d.statusText !== "postponed").flatMap((d) => d.features.map((f) => f.linkId)));
  return features.filter((f) => f.status === "proposed" && f.linkId && !settled.has(f.linkId)
    && findOne(features, (row) => row.linkId, f.linkId).kind === "one");
}

export type ParsedAdvice = { readonly ok: true; readonly value: Recommendation | Advice } | { readonly ok: false; readonly error: string };

/** Reads one answer. A single code fence around the whole answer is allowed; any other text around it is not. */
export function parseAdvice(text: string, prompt: Pick<AdvicePrompt, "round" | "findings">): ParsedAdvice {
  const bad = (error: string) => ({ ok: false, error }) as const;
  if (text.length > ANSWER_LIMIT || utf8Length(text) > ANSWER_LIMIT) return bad("The answer is too long.");
  const json = /^\s*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(text)?.[1] ?? text;
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { return bad("The answer is not the one JSON object that the prompt asks for."); }
  if (hasDuplicateKeys(json)) return bad("The answer repeats a field.");
  const result = (prompt.round === 1 ? Recommendation : Advice).safeParse(raw);
  if (!result.success) {
    // Names a known field only: a key in the answer is session text.
    const field = result.error.issues[0]!.path.map(String).filter((p) => /^(?:\d+|[a-z_]{1,20})$/.test(p)).join(".");
    return bad(`The answer does not match the prompt${field ? `. Check ${field}` : ""}.`);
  }
  const checked = result.data.checks.map((c) => c.finding);
  if (checked.length !== prompt.findings.length || new Set(checked).size !== checked.length || checked.some((f) => !prompt.findings.includes(f))) {
    return bad("The answer must check every cited finding exactly once.");
  }
  return { ok: true, value: result.data };
}

export const HEADLINE: Readonly<Record<Recommendation["recommendation"], string>> = {
  approve: "Build it as written",
  change: "Build a changed version",
  postpone: "Not now",
  reject: "Do not build it",
};

const STATUS_TEXT = { approved: "approved", postponed: "postponed", rejected: "rejected" } as const;

/** What each button records, in the order shown. A button that would record the same as Agree is left out. */
export function choices(advice: Advice): { readonly answer: AdviceAnswer; readonly label: string; readonly records: string }[] {
  const agreed = decidedStatus(advice, "agree");
  const all = [
    { answer: "agree", label: "Agree" },
    { answer: "postpone", label: "Not now" },
    { answer: "reject", label: "Reject" },
  ] as const;
  return all.filter((c) => c.answer === "agree" || decidedStatus(advice, c.answer) !== agreed)
    .map((c) => ({ ...c, records: STATUS_TEXT[decidedStatus(advice, c.answer)] }));
}

/** Whether Agree would approve something that no opened source supports. État-major refuses that. */
export const needsSource = (advice: Advice, opened: readonly string[]): boolean =>
  decidedStatus(advice, "agree") === "approved" && backing(advice, opened).length === 0;

export interface SourceRow {
  readonly ref: string;
  readonly claim: string;
  readonly url: string | null;
  readonly text: string;
  readonly quote: string;
  /** The session could not open the page, so the person may confirm it. */
  readonly canConfirm: boolean;
  readonly confirmed: boolean;
}

const CHECK_TEXT = {
  supported: "Checked by AI: the page supports this.",
  partly: "Checked by AI: the page supports part of this.",
  "not-supported": "Checked by AI: the page does not support this.",
  "could-not-open": "Not checked: the session could not open the page.",
} as const;

export function sourceRows(advice: Recommendation, discover: DiscoverVm, opened: readonly string[]): SourceRow[] {
  return advice.checks.map((check) => {
    const [record, finding] = check.finding.split("#");
    const id = researchTarget(record!)?.researchId;
    const research = id === undefined ? null : findOne(discover.research, (r) => r.linkId, id);
    const hit = research?.kind === "one" ? findOne(research.row.findings, (f) => f.linkId, finding!) : null;
    const row = hit?.kind === "one" ? hit.row : null;
    const url = row?.sourceUrl ?? null;
    const confirmed = opened.includes(check.finding);
    return {
      ref: check.finding, claim: row?.text ?? "This finding is not in the export on screen. Refresh Discover.", url,
      text: confirmed ? "You opened the page and confirmed that it supports this." : CHECK_TEXT[check.result],
      quote: check.quote, canConfirm: check.result === "could-not-open" && url !== null, confirmed,
    };
  });
}

/** The person's local date, so a decision made in the evening is not dated tomorrow. */
export function localDate(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** The decision for one tap. Typed words go only with an answer that overrules the advice; the page does not offer Agree with them. */
export function decisionFor(input: { feature: string; base: string; advice: Advice; answer: AdviceAnswer; name: string; now: Date; opened: readonly string[]; note: string }): AdviceDecision {
  const note = input.note.replace(/\s+/g, " ").trim();
  return {
    feature: input.feature, base: input.base, advice: input.advice, answer: input.answer, decided_name: input.name.trim(),
    decided_on: localDate(input.now), opened: [...input.opened], ...(note ? { note } : {}),
  };
}
