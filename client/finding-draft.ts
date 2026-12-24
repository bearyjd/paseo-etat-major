import type { DiscoverVm, FindingRow, ResearchRow } from "./discover-view-model.ts";
import { findOne, localId, researchTarget } from "./links.ts";
import { reviewWarning } from "./review-changes-model.ts";
import type { PlanningVm } from "./view-model.ts";

// Starting a brainstorm from one reviewed finding. Pure: who may start one, whether the finding is still what the person
// read, and the proposals text a short form makes. État-major checks every value and builds the patch.

/** The finding a draft was started from, as it was shown when the person chose it. */
export interface Citation {
  readonly ref: string;
  readonly researchId: string;
  readonly findingId: string;
  readonly title: string;
  readonly text: string;
  readonly unsourced: boolean;
  readonly sourceUrl: string | null;
  readonly sourceDate: string | null;
  // Set when the review of its record may not cover this text. It warns and does not block.
  readonly reviewWarning: string | null;
}

/** Why no finding of this record can start a draft, or null when they can. */
export function recordBlock(vm: DiscoverVm, row: ResearchRow): string | null {
  if (row.status === "unreviewed") return "This record is unreviewed, so its findings cannot start a draft. Check its sources, set the record to reviewed where you keep it, then tap Refresh.";
  if (row.status !== "reviewed") return "This record is superseded, so its findings cannot start a draft. Use the record that replaced it.";
  return row.linkId !== null && findOne(vm.research, (r) => r.linkId, row.linkId).kind === "one" ? null
    : "This record's id is not usable or not unique in the export, so its findings cannot start a draft.";
}

/** The citation one finding gives, or null when its record is blocked or its own id cannot be linked. */
export function citationFor(vm: DiscoverVm, row: ResearchRow, finding: FindingRow): Citation | null {
  if (recordBlock(vm, row) !== null || row.linkId === null || finding.linkId === null
    || findOne(row.findings, (f) => f.linkId, finding.linkId).kind !== "one") return null;
  return {
    ref: `research:${row.linkId}#${finding.linkId}`, researchId: row.linkId, findingId: finding.linkId, title: row.title,
    text: finding.text, unsourced: finding.unsourced, sourceUrl: finding.sourceUrl, sourceDate: finding.sourceDate,
    reviewWarning: reviewWarning(row.changes),
  };
}

/** What changed since the person read the finding, against a fresh export, or null when it still stands. */
export function staleCitation(vm: DiscoverVm, cite: Citation): string | null {
  const record = findOne(vm.research, (r) => r.linkId, cite.researchId);
  if (record.kind !== "one") return `Research ${cite.researchId} is no longer a single record in the workspace.`;
  if (record.row.status !== "reviewed") return `Research ${cite.researchId} is now ${record.row.status}, not reviewed.`;
  const finding = findOne(record.row.findings, (f) => f.linkId, cite.findingId);
  if (finding.kind !== "one") return `Finding ${cite.findingId} is no longer a single finding in research ${cite.researchId}.`;
  const { text, sourceUrl, sourceDate } = finding.row;
  return text === cite.text && sourceUrl === cite.sourceUrl && sourceDate === cite.sourceDate ? null
    : `Finding ${cite.findingId} in research ${cite.researchId} changed since you read it.`;
}

/** The review warning a fresh export gives the cited record. Meant for a citation that is not stale. */
export function freshWarning(vm: DiscoverVm, cite: Citation): string | null {
  const record = findOne(vm.research, (r) => r.linkId, cite.researchId);
  return record.kind === "one" ? reviewWarning(record.row.changes) : null;
}

const sameRef = (value: unknown, cite: Citation): boolean => {
  const target = typeof value === "string" ? researchTarget(value) : null;
  return target !== null && target.researchId === cite.researchId && target.findingId === cite.findingId;
};

/** Whether a proposed feature in the proposals text lists the citation in its `research`. */
export function proposalCites(text: string, cite: Citation): boolean {
  try {
    const features = (JSON.parse(text) as { features?: unknown } | null)?.features;
    return Array.isArray(features) && features.some((f: { research?: unknown } | null) => Array.isArray(f?.research) && f.research.some((r) => sameRef(r, cite)));
  } catch {
    return false;
  }
}

/** Whether a new record in État-major's patch lists the citation under `research:`. The same words in prose do not count. */
export function patchCites(patch: string, cite: Citation): boolean {
  return [...patch.matchAll(/^\+research:\n((?:\+ *- .*\n)+)/gm)].some((block) =>
    block[1]!.split("\n").some((line) => sameRef(line.replace(/^\+ *- /, "").replace(/^(['"])(.*)\1$/, "$2"), cite)));
}

export const HORIZONS = ["now", "next", "later"] as const;
export const FIELD_LIMIT = 1000;

export interface DraftForm {
  readonly kind: "feature" | "milestone";
  // Null until typed: the suggested id is used.
  readonly featureId: string | null;
  readonly title: string;
  readonly problem: string;
  readonly outcome: string;
  readonly milestoneId: string | null;
  readonly milestoneTitle: string;
  readonly milestoneOutcome: string;
  readonly horizon: (typeof HORIZONS)[number] | null;
}

export const emptyForm: DraftForm = { kind: "feature", featureId: null, title: "", problem: "", outcome: "", milestoneId: null, milestoneTitle: "", milestoneOutcome: "", horizon: null };

export const hasForm = (f: DraftForm): boolean =>
  f.horizon !== null || [f.featureId, f.title, f.problem, f.outcome, f.milestoneId, f.milestoneTitle, f.milestoneOutcome].some((text) => (text ?? "").trim() !== "");

const after = (numbers: readonly number[]): number => Math.max(0, ...numbers.filter(Number.isSafeInteger)) + 1;

/** The next ids after the ones in the Planning export. A suggestion only: État-major refuses an id that exists. */
export function suggestedIds(planning: Pick<PlanningVm, "features" | "roadmap"> | null): { readonly feature: string; readonly milestone: string } {
  if (planning === null) return { feature: "", milestone: "" };
  return {
    feature: String(after(planning.features.flatMap((f) => (f.linkId === null ? [] : [Number(f.linkId.split("/")[1])])))).padStart(4, "0"),
    // Without milestones in the export there is nothing to count from.
    milestone: planning.roadmap ? `m${after(planning.roadmap.milestones.map((m) => Number(/(?:^|\/)m(\d{1,9})$/.exec(m.id)?.[1] ?? 0)))}` : "",
  };
}

// État-major takes single-line text.
const line = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The form as the proposals text, with the citation on its feature, or what still has to be filled in. */
export function formProposal(form: DraftForm, ids: { readonly feature: string; readonly milestone: string }, project: string, cite: Citation):
  { readonly ok: true; readonly text: string } | { readonly ok: false; readonly missing: string } {
  const id = line(form.featureId ?? ids.feature);
  const milestoneId = line(form.milestoneId ?? ids.milestone);
  const milestone = form.kind === "milestone";
  const missing = [
    ...(milestone && !/^[a-z0-9]{1,32}$/.test(milestoneId) ? ["a milestone ID such as m2"] : []),
    ...(milestone && !line(form.milestoneTitle) ? ["a milestone title"] : []),
    ...(milestone && !line(form.milestoneOutcome) ? ["a milestone outcome"] : []),
    ...(milestone && form.horizon === null ? ["a horizon"] : []),
    ...(localId(`x/${id}`) === null ? ["a feature ID in digits"] : []),
    ...(line(form.title) ? [] : ["a feature title"]),
  ];
  if (missing.length) return { ok: false, missing: `Still needed: ${missing.join(", ")}.` };
  const feature = {
    id, title: line(form.title),
    ...(line(form.problem) ? { problem: line(form.problem) } : {}),
    ...(line(form.outcome) ? { outcome: line(form.outcome) } : {}),
    research: [cite.ref],
    ...(milestone ? { milestones: [`milestone:${project}/${milestoneId}`] } : {}),
  };
  const milestones = milestone ? [{ id: milestoneId, title: line(form.milestoneTitle), horizon: form.horizon, outcome: line(form.milestoneOutcome) }] : [];
  return { ok: true, text: JSON.stringify({ milestones, features: [feature] }, null, 2) };
}
