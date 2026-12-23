import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import type { DiscoverVm } from "./discover-view-model.ts";
import { localId } from "./links.ts";
import { mergedNote } from "./merged-note.ts";
import type { PlanningVm } from "./view-model.ts";

// Pure derivation of the "Needs you" list (spec: SPEC-needs-your-decision.md, slice 1). It reads the
// already-sanitized view models and a small list of proposal PR states, and returns plain data.
// No React, no RPC, no stored state. It offers no action, verdict, score or dismiss: a row is only
// a pointer to a record and the reasons it is listed. Every string it returns goes through
// sanitizeText again, so a hand-built or future view model cannot carry raw text to the screen.

export const ROW_TYPES = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type RowType = (typeof ROW_TYPES)[number];
export type RowKind = "issue" | "task" | "proposal" | "decision" | "feature" | "research";

export const TYPE_LABELS: Readonly<Record<RowType, string>> = {
  1: "Records error",
  2: "In review",
  3: "Merged, not accepted",
  4: "Proposal waiting",
  5: "Decision open",
  6: "No decision recorded",
  7: "Decision and feature differ",
  8: "Research not reviewed",
  9: "Unsourced finding",
};

// What the chip on a row prints: the kind of record, never the reason (the reason line says why it is listed).
export const KIND_LABELS: Readonly<Record<RowKind, string>> = {
  issue: "Records error",
  task: "Task",
  proposal: "Proposal",
  decision: "Decision",
  feature: "Feature",
  research: "Research",
};

// GitHub state of a proposal PR made through this plugin; an empty list means no type 4 rows.
export interface ProposalState {
  // Which record the PR proposes a change to, so a tap can open that record's own detail. Both are optional:
  // without them the row opens nothing. The kinds after review and milestone have no detail that shows their PR,
  // so their row opens the PR itself (url).
  readonly kind?: "review" | "milestone" | "decision" | "source-review" | "brainstorm" | "task" | "feature";
  readonly subject?: string;
  // Task and feature edits only: which lists the PR changes.
  readonly fields?: readonly ("acceptance" | "depends_on")[];
  readonly url?: string;
  // The record's id when the title does not say it.
  readonly detail?: string;
  readonly number: number | null;
  readonly state: "draft" | "open" | "merged" | "closed" | "unavailable";
  // Merged only: the workspace does not have the change yet, or that could not be told.
  readonly workspace?: "behind" | "unknown";
  readonly title: string;
}

export interface QueueRow {
  // Unique within one result and never rendered.
  readonly key: string;
  readonly kind: RowKind;
  readonly type: RowType;
  readonly typeLabel: string;
  // The kind chip text (KIND_LABELS[kind]); typeLabel stays the reason-type name.
  readonly kindLabel: string;
  readonly types: readonly RowType[];
  readonly id: string;
  // A validated id to open the record with, or null (the row then opens the list view only).
  readonly linkId: string | null;
  // Type 4 rows only: which record the row opens. The kinds after milestone open it only once their PR is merged.
  readonly proposal: ProposalTarget | null;
  // Type 4 rows whose pull request no detail screen shows: its GitHub address, opened by the row. null for every other row.
  readonly url: string | null;
  readonly title: string;
  // Date (decisions) or finding count (research) when the view model already carries it, else "".
  readonly detail: string;
  readonly reasons: readonly string[];
}

export interface DecisionQueue {
  readonly rows: readonly QueueRow[];
  // Blocked tasks wait on something, not necessarily a person: they are counted, never listed as rows.
  readonly blockedCount: number;
  // True when Discover is missing, so types 5 to 9 could not be checked.
  readonly partial: boolean;
  readonly sourcesMissing: number;
  readonly incomplete: boolean;
}

export type ProposalTarget = "review" | "milestone" | "task" | "feature" | "decision" | "research";
const MAX_NAMED_RUNGS = 3;
const SUBJECT = /^[a-z0-9][a-z0-9_-]{0,127}\/[a-z0-9]{1,64}$/;
const PULL_URL = /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}\/pull\/[1-9][0-9]{0,15}$/;
const NUMBER = /^[0-9]{4}$/;
const POSTPONED = "Status: Postponed";
const PROPOSED = "Status: Proposed (not decided)";
const UNREVIEWED = "Status: Unreviewed";
const REVIEWED = "Status: Reviewed";
const NO_DATE = "No decision date";

const title = (s: string): string => sanitizeText(s, CAPS.title);
const ref = (s: string): string => sanitizeText(s, CAPS.ref);
const prose = (s: string): string => sanitizeText(s, CAPS.prose);
const visible = (s: string): boolean => sanitizeText(s, CAPS.ref).trim() !== "";

// What a followed proposal is, in the words of the screen that published it; null for reviews and milestones.
function followedName(p: ProposalState): string | null {
  switch (p.kind) {
    case "decision": return "decision proposal";
    case "source-review": return "source review";
    case "brainstorm": return "Brainstorm proposal";
    case "task":
    case "feature": {
      const lists = [p.fields?.includes("acceptance") ? "acceptance list" : "", p.fields?.includes("depends_on") ? "dependency" : ""].filter((s) => s !== "");
      return `${lists.length === 0 ? p.kind : lists.join(" and ")} edit`;
    }
    default: return null;
  }
}

// The record a proposal is about; null when the subject is not a plain id, so the row then opens nothing.
function targetOf({ kind, subject }: ProposalState): { proposal: ProposalTarget; linkId: string } | null {
  if (kind === undefined || typeof subject !== "string") return null;
  if (kind === "decision" || kind === "source-review" || kind === "brainstorm") return NUMBER.test(subject) ? { proposal: kind === "decision" ? "decision" : "research", linkId: subject } : null;
  return SUBJECT.test(subject) ? { proposal: kind, linkId: subject } : null;
}

interface Draft {
  readonly kind: RowKind;
  readonly id: string;
  readonly linkId: string | null;
  readonly proposal: ProposalTarget | null;
  readonly url: string | null;
  readonly title: string;
  readonly detail: string;
  readonly types: Map<RowType, string>;
  // Fixed two-tier order inside type 8 only: research a proposed feature cites comes first.
  tier: 0 | 1;
}

class Drafts {
  readonly byRecord = new Map<string, Draft>();
  add(record: string, init: { kind: RowKind; id: string; linkId: string | null; title: string; detail?: string; proposal?: ProposalTarget; url?: string | null }, type: RowType, reason: string, tier: 0 | 1 = 1): void {
    let d = this.byRecord.get(record);
    if (d === undefined) {
      d = { kind: init.kind, id: ref(init.id), linkId: init.linkId, proposal: init.proposal ?? null, url: init.url ?? null, title: title(init.title), detail: ref(init.detail ?? ""), types: new Map(), tier: 1 };
      this.byRecord.set(record, d);
    }
    if (!d.types.has(type)) d.types.set(type, prose(reason));
    if (tier === 0) d.tier = 0;
  }
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function buildDecisionQueue(planning: PlanningVm | null, discover: DiscoverVm | null, proposals: readonly ProposalState[] = []): DecisionQueue {
  const drafts = new Drafts();
  let blockedCount = 0;
  const proposedFeatures = new Set<string>();
  const decisionFeatureIds = new Set<string>();

  if (planning !== null) {
    // 1: blocking records errors.
    (planning.issues?.rows ?? []).forEach((issue, i) => {
      if (!issue.blocking) return;
      drafts.add(`issue:${i}`, { kind: "issue", id: issue.path, linkId: null, title: issue.path.trim() === "" ? "Workspace issue" : issue.path }, 1, `Records need fixing: ${issue.message}`);
    });

    for (const lane of planning.lanes) {
      if (lane.state === "blocked") blockedCount += lane.count;
      for (const t of lane.tasks) {
        const init = { kind: "task" as const, id: t.id, linkId: t.linkId, title: t.title };
        // Only a reference with visible content is proof: an empty or blank one is not.
        const has = (key: string): boolean => t.evidence.find((e) => e.key === key)?.refs.some(visible) ?? false;
        if (lane.state === "review") {
          const missing = t.evidence.filter((e) => !e.refs.some(visible)).map((e) => e.key);
          const named = missing.slice(0, MAX_NAMED_RUNGS).join(", ");
          const more = missing.length > MAX_NAMED_RUNGS ? `, and ${missing.length - MAX_NAMED_RUNGS} more` : "";
          drafts.add(`task:${t.key}`, init, 2, `In review. ${missing.length} of ${t.evidence.length} evidence items unverified${missing.length === 0 ? "." : `: ${named}${more}.`}`);
        }
        if (has("merged") && !has("accepted")) {
          drafts.add(`task:${t.key}`, init, 3, "Merged, but no human acceptance is recorded. A merged PR is not human acceptance.");
        }
      }
    }
    for (const f of planning.features) if (f.status === "proposed" && f.linkId !== null) proposedFeatures.add(f.linkId);
  }

  for (const [i, p] of proposals.entries()) {
    // An unreadable status is a row only for a kind no other screen follows; reviews and milestones say it in their own detail.
    const name = followedName(p);
    // A merged one is a row only while the server says its change has not been seen in the workspace.
    const waits = p.state === "merged" && p.workspace !== undefined;
    if (!waits && p.state !== "draft" && p.state !== "open" && !(p.state === "unavailable" && name !== null)) continue;
    const n = Number.isSafeInteger(p.number) && (p.number as number) > 0 ? (p.number as number) : null;
    const label = n === null ? "Your proposal PR" : `Your proposal PR #${n}`;
    if (waits) {
      const pr = name === null ? "proposal PR" : `${name} PR`;
      const target = targetOf(p);
      drafts.add(`proposal:${i}`, { kind: "proposal", id: n === null ? "" : String(n).padStart(12, "0"), linkId: target?.linkId ?? null, ...(target ? { proposal: target.proposal } : {}),
        title: p.title.trim() === "" ? `Your ${pr}` : p.title, detail: p.detail ?? "" }, 4,
      `Your ${pr}${n === null ? "" : ` #${n}`} is merged on GitHub. ${mergedNote(p.workspace)} A merged PR is not human acceptance`);
      continue;
    }
    // The subject is only ever used to look a record up in the export; anything but a plain scoped id opens nothing.
    if (name !== null) {
      const pr = n === null ? `${name} PR` : `${name} PR #${n}`;
      drafts.add(`proposal:${i}`, { kind: "proposal", id: n === null ? "" : String(n).padStart(12, "0"), linkId: null, url: p.url !== undefined && PULL_URL.test(p.url) ? p.url : null,
        title: p.title.trim() === "" ? `Your ${pr}` : p.title, detail: p.detail ?? "" }, 4,
      p.state === "unavailable" ? `The status of your ${pr} could not be read. Open it on GitHub to check`
        : `Your ${pr} is ${p.state === "draft" ? "a draft" : "open"}. Merge it on GitHub, then pull the workspace on the host. A merged PR is not human acceptance`);
      continue;
    }
    const target = targetOf(p);
    drafts.add(`proposal:${i}`, { kind: "proposal", id: n === null ? "" : String(n).padStart(12, "0"), linkId: target?.linkId ?? null, ...(target ? { proposal: target.proposal } : {}), title: p.title.trim() === "" ? label : p.title },
      4, `${label} is ${p.state === "draft" ? "a draft" : "open"}. Merge it on GitHub, then pull the workspace on the host`);
  }

  if (discover !== null) {
    for (const d of discover.decisions) for (const f of d.features) if (f.linkId !== null) decisionFeatureIds.add(f.linkId);

    discover.decisions.forEach((d, i) => {
      const init = { kind: "decision" as const, id: d.id, linkId: d.linkId, title: `Decision ${d.id}`, detail: d.dateText };
      if (d.statusText === PROPOSED || d.statusText === POSTPONED) {
        const postponed = d.statusText === POSTPONED;
        const date = d.dateText === NO_DATE ? "" : d.dateText.replace(/^Decided /, "");
        drafts.add(`decision:${i}`, init, 5, `Decision open: ${d.question}${postponed ? ` (postponed${date === "" ? "" : ` ${date}`})` : ""}`);
      }
    });

    discover.research.forEach((r, i) => {
      const init = { kind: "research" as const, id: r.id, linkId: r.linkId, title: r.title, detail: r.findingsText };
      if (r.statusText === UNREVIEWED) {
        const cited = r.features.some((f) => { const id = localId(f); return id !== null && proposedFeatures.has(id); });
        drafts.add(`research:${i}`, init, 8, `Research not source-reviewed (${r.provenanceText.replace(/^Provenance: /, "")})`, cited ? 0 : 1);
      } else if (r.statusText === REVIEWED) {
        const bad = r.findings.filter((f) => f.unsourced);
        if (bad.length > 0) {
          drafts.add(`research:${i}`, init, 9, bad.length === 1 ? `Reviewed, but finding ${bad[0]!.id} has no source` : `Reviewed, but ${bad.length} findings have no source, starting with ${bad[0]!.id}`);
        }
      }
    });
  }

  if (planning !== null && discover !== null) {
    // 6 and 7 compare features with decisions, so they need both exports.
    const approvedFor = new Set<string>();
    for (const d of discover.decisions) if (d.statusText === "Status: Approved") for (const f of d.features) if (f.linkId !== null) approvedFor.add(f.linkId);
    planning.features.forEach((f, i) => {
      if (f.status !== "proposed") return;
      const init = { kind: "feature" as const, id: f.id, linkId: f.linkId, title: f.title };
      const listed = f.linkId !== null && decisionFeatureIds.has(f.linkId);
      if (!listed) drafts.add(`feature:${i}`, init, 6, "Proposed feature with no decision recorded");
      if (f.linkId !== null && approvedFor.has(f.linkId)) drafts.add(`feature:${i}`, init, 7, "Decision approved; the feature record still says proposed");
    });
  }

  const sorted = [...drafts.byRecord.values()]
    .map((d) => {
      const types = [...d.types.keys()].sort((a, b) => a - b);
      return { d, types, type: types[0]!, reasons: types.map((t) => d.types.get(t)!) };
    })
    .sort((a, b) => a.type - b.type || (a.type === 8 ? a.d.tier - b.d.tier : 0) || compare(a.d.id, b.d.id) || compare(a.d.kind, b.d.kind)
      || compare(a.d.title, b.d.title) || compare(a.reasons.join("\n"), b.reasons.join("\n")));
  const seen = new Map<string, number>();
  const rows = sorted.map(({ d, types, type, reasons }): QueueRow => {
    const base = `${d.kind}:${d.id}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: n === 0 ? base : `${base}~${n}`, kind: d.kind, type, typeLabel: TYPE_LABELS[type], kindLabel: KIND_LABELS[d.kind], types, id: d.kind === "proposal" ? d.id.replace(/^0+(?=\d)/, "") : d.id, linkId: d.linkId, proposal: d.proposal, url: d.url, title: d.title, detail: d.detail, reasons };
  });

  return {
    rows,
    blockedCount,
    partial: discover === null,
    sourcesMissing: planning === null ? 0 : planning.sources.filter((s) => s.status.trim().toLowerCase() === "missing").length,
    incomplete: planning?.roadmap?.complete === false || discover?.incomplete === true,
  };
}

// How many rows the card shows that come from the Planning export alone (types 1 to 3). The sidebar label uses
// this and nothing else, so it never waits on Discover or on a pull request check, and it equals the number of
// those rows in the card.
export function planningNeedCount(planning: PlanningVm | null): number {
  return buildDecisionQueue(planning, null, []).rows.filter((r) => r.type <= 3).length;
}
