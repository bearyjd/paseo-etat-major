import type { CiteRow, DecisionRow, DiscoverVm, FindingRow, ResearchRow } from "./discover-view-model.ts";
import { findOne } from "./links.ts";
import type { FeatureRow, PlanningVm, TaskRow } from "./view-model.ts";

// Pure joins between the two view models: task -> feature -> decision -> cited finding, and back.
// Inputs are already sanitized; joins use only the validated link ids. Anything that cannot be
// resolved is named, never left out silently.

export interface Acceptance {
  readonly accepted: boolean;
  readonly text: string;
  readonly warning: string | null;
}

export function acceptance(task: TaskRow): Acceptance {
  const has = (key: string): boolean => task.evidence.some((e) => e.key === key && !e.unverified);
  const accepted = has("accepted");
  return {
    accepted,
    text: accepted ? "Human acceptance: recorded" : "Human acceptance: unverified",
    warning: !accepted && has("merged") ? "Merged is not accepted: no human acceptance is recorded." : null,
  };
}

// The recorded rungs by name; acceptance is reported on its own line.
export function recordedText(task: TaskRow): string {
  const names = task.evidence.filter((e) => e.key !== "accepted" && !e.unverified).map((e) => e.label);
  return names.length === 0 ? "No delivery evidence recorded" : `Recorded evidence: ${names.join(", ")}`;
}

export const allTasks = (planning: PlanningVm): readonly { readonly task: TaskRow; readonly lane: PlanningVm["lanes"][number] }[] =>
  planning.lanes.flatMap((lane) => lane.tasks.map((task) => ({ task, lane })));

export interface TraceCite {
  readonly key: string;
  readonly ref: string;
  readonly detail: string;
  readonly needsCheck: boolean;
  readonly researchTitle: string | null;
  readonly finding: FindingRow | null;
  // Why the finding is not shown, or null.
  readonly note: string | null;
}
export interface TraceDecision {
  readonly row: DecisionRow;
  readonly cites: readonly TraceCite[];
}
export interface TraceFeature {
  readonly key: string;
  readonly feature: FeatureRow;
  // Null while the Discover export is not available: absence is then unknown, not "none".
  readonly decisions: readonly TraceDecision[] | null;
  readonly note: string | null;
}
export interface TaskTrace {
  readonly features: readonly TraceFeature[];
  readonly emptyLine: string | null;
  readonly notices: readonly string[];
}

function traceCite(cite: CiteRow, discover: DiscoverVm): TraceCite {
  const base = { key: cite.key, ref: cite.ref, detail: cite.detail, needsCheck: cite.needsCheck };
  const without = (note: string, researchTitle: string | null = null): TraceCite => ({ ...base, needsCheck: true, researchTitle, finding: null, note });
  if (cite.state === "missing") return without("The cited record is missing from the workspace.");
  const target = cite.target;
  if (target === null) return without("This citation is not in a recognised form, so it cannot be followed.");
  const research = findOne(discover.research, (r) => r.linkId, target.researchId);
  if (research.kind === "none") return without(`Research ${target.researchId} is not in this export.`);
  if (research.kind === "many") return without(`More than one research record has the id ${target.researchId}, so none is shown.`);
  const researchTitle = research.row.title;
  if (target.findingId === null) return { ...base, researchTitle, finding: null, note: "The whole research record is cited, not one finding." };
  const finding = findOne(research.row.findings, (f) => f.linkId, target.findingId);
  if (finding.kind === "none") return without(`Finding ${target.findingId} is not in this export.`, researchTitle);
  if (finding.kind === "many") return without(`More than one finding has the id ${target.findingId}, so none is shown.`, researchTitle);
  return { ...base, needsCheck: cite.needsCheck || finding.row.unsourced, researchTitle, finding: finding.row, note: null };
}

const INCOMPLETE = "Some decision or research records are not in this export, so this trace may be incomplete.";

export function taskTrace(planning: PlanningVm, task: TaskRow, discover: DiscoverVm | null): TaskTrace {
  const empty = (emptyLine: string): TaskTrace => ({ features: [], emptyLine, notices: [] });
  const id = task.linkId;
  if (id === null) return empty("This task id is not in a recognised form, so it cannot be traced.");
  if (findOne(allTasks(planning), (t) => t.task.linkId, id).kind === "many") return empty(`More than one task has the id ${id}, so it is not traced.`);
  const features = planning.features.filter((f) => f.tasks.some((t) => t.linkId === id));
  if (features.length === 0) return empty("No feature in this planning export lists this task.");
  const capped = discover?.decisions.some((d) => d.featuresCapped) ?? false;
  return {
    emptyLine: null,
    notices: discover === null ? [] : [
      ...discover.notices,
      ...(discover.incomplete ? [INCOMPLETE] : []),
      ...(capped ? ["A decision lists more features than the export carries, so this trace may be incomplete."] : []),
    ],
    features: features.map((feature, i): TraceFeature => {
      const key = `${i}:${feature.id}`;
      const featureId = feature.linkId;
      if (featureId === null) return { key, feature, decisions: null, note: "This feature id is not in a recognised form, so decisions cannot be linked." };
      if (findOne(planning.features, (f) => f.linkId, featureId).kind === "many") {
        return { key, feature, decisions: null, note: `More than one feature has the id ${featureId}, so decisions are not linked.` };
      }
      if (discover === null) return { key, feature, decisions: null, note: null };
      const decisions = discover.decisions
        .filter((d) => d.features.some((f) => f.linkId === featureId))
        .map((row): TraceDecision => ({ row, cites: row.cites.map((c) => traceCite(c, discover)) }));
      return { key, feature, decisions, note: decisions.length === 0 ? "No decision in this export is linked to this feature." : null };
    }),
  };
}

export interface DeliveryTask {
  readonly key: string;
  readonly id: string;
  // Null when the task cannot be shown; note then says why.
  readonly found: { readonly linkId: string; readonly title: string; readonly lane: string; readonly recorded: string; readonly acceptance: Acceptance } | null;
  readonly note: string | null;
}
export interface DeliveryFeature {
  readonly key: string;
  readonly id: string;
  readonly feature: FeatureRow | null;
  readonly note: string | null;
  readonly tasks: readonly DeliveryTask[];
}
export interface Delivery {
  readonly features: readonly DeliveryFeature[];
  readonly emptyLine: string | null;
  readonly notices: readonly string[];
}

function deliveryTask(planning: PlanningVm, ref: FeatureRow["tasks"][number], i: number): DeliveryTask {
  const base = { key: `${i}:${ref.id}`, id: ref.id };
  const id = ref.linkId;
  if (id === null) return { ...base, found: null, note: "This task id is not in a recognised form." };
  const hit = findOne(allTasks(planning), (t) => t.task.linkId, id);
  if (hit.kind !== "one") {
    return { ...base, found: null, note: hit.kind === "none" ? "Not in this planning export." : "More than one task has this id." };
  }
  const { task, lane } = hit.row;
  return { ...base, found: { linkId: id, title: task.title, lane: lane.label, recorded: recordedText(task), acceptance: acceptance(task) }, note: null };
}

export function decisionDelivery(decision: DecisionRow, planning: PlanningVm): Delivery {
  const notices = [
    ...(planning.issueCount === 0 ? [] : ["The planning export reports workspace issues, so this list may be incomplete."]),
    ...(decision.featuresCapped ? ["The export carries a limited number of features for each decision; there may be more."] : []),
  ];
  return {
    notices,
    emptyLine: decision.features.length === 0 ? "No feature is linked to this decision in this export." : null,
    features: decision.features.map((ref, i): DeliveryFeature => {
      const base = { key: `${i}:${ref.id}`, id: ref.id, feature: null, tasks: [] };
      if (ref.linkId === null) return { ...base, note: "This feature id is not in a recognised form." };
      const hit = findOne(planning.features, (f) => f.linkId, ref.linkId);
      if (hit.kind === "none") return { ...base, note: `Not in the planning export for project ${planning.project}.` };
      if (hit.kind === "many") return { ...base, note: "More than one feature has this id." };
      const tasks = hit.row.tasks.map((t, n) => deliveryTask(planning, t, n));
      return { ...base, feature: hit.row, tasks, note: tasks.length === 0 ? "This feature lists no tasks." : null };
    }),
  };
}

export interface CitingDecision {
  readonly row: DecisionRow;
  readonly citedText: string;
}

// The step back from research: the decisions that cite this record.
export function citingDecisions(discover: DiscoverVm, research: ResearchRow): readonly CitingDecision[] {
  const id = research.linkId;
  if (id === null || findOne(discover.research, (r) => r.linkId, id).kind !== "one") return [];
  return discover.decisions.flatMap((row): CitingDecision[] => {
    const cited = row.cites.flatMap((c) => (c.target?.researchId === id ? [c.target.findingId ?? "the whole record"] : []));
    return cited.length === 0 ? [] : [{ row, citedText: `Cites ${cited.join(", ")}` }];
  });
}
