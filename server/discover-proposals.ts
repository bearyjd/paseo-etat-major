import { applyPatch } from "diff";
import { parseDocument } from "yaml";
import type { DecisionInput, ResearchReviewInput } from "../shared/discover-proposal-contract.ts";
import { parseNewFiles, type NewFile } from "./import-patch.ts";
import { patchModifiesOnly } from "./record-patch.ts";
import type { ReviewPatch } from "./review-patch.ts";
import { TASK_LIMIT, readResearchSource } from "./task-source.ts";

// Checks on what État-major returns for a person's source review or proposed Decision, before it is shown or published.
// État-major builds and validates the patch; these checks only make sure it is the one change that was asked for and that
// it records nothing a person did not do: no status change, no `reviewed`, no decider.

const FRONT = /^(﻿?---[ \t]*\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m;

/** The top-level front matter keys as plain values, and the text after it; undefined when the file has no readable front matter. */
export function parts(text: string): { readonly front: Record<string, unknown>; readonly body: string } | undefined {
  const match = FRONT.exec(text);
  if (!match || match.index !== 0) return;
  const doc = parseDocument(match[2]!, { schema: "failsafe", strict: true });
  const front = doc.errors.length || doc.warnings.length ? undefined : doc.toJS({ maxAliasCount: 0 });
  if (typeof front !== "object" || front === null || Array.isArray(front)) return;
  return { front: front as Record<string, unknown>, body: text.slice(match[0].length) };
}

/**
 * The patch must change exactly the one research file, keep its status and body, and add the reviewer and date the person
 * typed. The proposed file is rebuilt from the patch so a draft pull request can carry it. Undefined when anything differs.
 */
export async function prepareResearchReviewChange(workspace: string, review: ResearchReviewInput, patch: string): Promise<ReviewPatch | undefined> {
  try {
    const source = await readResearchSource(workspace, review.research);
    if (!source || !patchModifiesOnly(patch, source.path)) return;
    const proposed = applyPatch(source.original, patch);
    if (typeof proposed !== "string" || proposed === source.original || Buffer.byteLength(proposed) > TASK_LIMIT) return;
    const before = parts(source.original);
    const after = parts(proposed);
    if (!before || !after || after.body !== before.body) return;
    if (after.front.status !== before.front.status || after.front.status === "reviewed") return;
    if (after.front.reviewed_by !== review.reviewer || after.front.reviewed_on !== review.reviewed_on) return;
    if (!onlyReviewDiffers(before.front, after.front, review)) return;
    return { path: source.path, original: source.original, proposed, patch };
  } catch {
    return;
  }
}

const sorted = (_key: string, v: unknown) => record(v) ? Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => (a < b ? -1 : 1))) : v;
export const same = (a: unknown, b: unknown) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
const record = (v: unknown): Record<string, unknown> | undefined => typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Every front matter key except `reviewed_by`, `reviewed_on` and each finding's `evidence` and `date` must be unchanged, and
 * those must be what the person chose: the typed class on each finding they reviewed, the typed date only when one was typed.
 */
function onlyReviewDiffers(before: Record<string, unknown>, after: Record<string, unknown>, review: ResearchReviewInput): boolean {
  const { reviewed_by: _b, reviewed_on: _o, findings: oldFindings, ...restBefore } = before;
  const { reviewed_by: _a, reviewed_on: _p, findings: newFindings, ...restAfter } = after;
  if (!same(restBefore, restAfter) || !Array.isArray(oldFindings) || !Array.isArray(newFindings) || oldFindings.length !== newFindings.length) return false;
  const chosen = new Map(review.findings.map((f) => [f.id, f]));
  return oldFindings.every((old, i) => {
    const prev = record(old);
    const next = record(newFindings[i]);
    if (!prev || !next) return false;
    const { evidence: _e, date: _d, ...restPrev } = prev;
    const { evidence, date, ...restNext } = next;
    if (!same(restPrev, restNext)) return false;
    const pick = typeof prev.id === "string" ? chosen.get(prev.id) : undefined;
    if (!pick) return same({ evidence: prev.evidence, date: prev.date }, { evidence, date });
    return evidence === pick.evidence && (pick.date === undefined ? date === prev.date : date === pick.date);
  });
}

const DECISION_FILE = /^decisions\/(\d{4})-decision\.md$/;

/** The question, alternatives and evidence must be the typed ones, and the chosen option and rationale must appear in the file. */
function matchesDecision(doc: { readonly front: Record<string, unknown>; readonly body: string }, decision: DecisionInput): boolean {
  const { front, body } = doc;
  const has = (key: "chosen" | "rationale") => {
    const typed = collapse(decision[key]);
    const value = front[key];
    return typeof value === "string" ? collapse(value) === typed : collapse(body).includes(typed);
  };
  return typeof front.question === "string" && collapse(front.question) === collapse(decision.question) && has("chosen") && has("rationale")
    && same(front.alternatives, decision.alternatives.map((a) => ({ option: a.option, why_not: a.why_not })))
    && same(front.evidence, decision.evidence);
}

/** The patch must be exactly one new `proposed` Decision with no decider and no decision date. */
export function parseDecisionPatch(patch: string, decision?: DecisionInput): { readonly id: string; readonly file: NewFile } | undefined {
  try {
    const files = parseNewFiles(patch);
    const file = files?.length === 1 ? files[0]! : undefined;
    const id = file && DECISION_FILE.exec(file.path)?.[1];
    if (!file || !id) return;
    const doc = parts(file.content);
    const front = doc?.front;
    if (decision && (!doc || !matchesDecision(doc, decision))) return;
    if (!front || front.id !== id || front.status !== "proposed" || "decided_by" in front || "decided_on" in front) return;
    return { id, file };
  } catch {
    return;
  }
}
