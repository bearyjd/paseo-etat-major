import type { DiscoverPayload } from "../shared/discover-schema.ts";
import type { ErrorCode } from "../shared/errors.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { findingId, globalId, localId, researchTarget, type ResearchTarget } from "./links.ts";
import { reviewChangesVm, type ReviewChangesVm } from "./review-changes-model.ts";
import { HOST_FIX, errorView, freshness, type ErrorView, type PlanningVm, type RecordRef } from "./view-model.ts";

// Pure mapping from the validated Discover payload to view rows. Every payload string goes
// through sanitizeText here, so the screen only ever renders already-clean plain text.

// The exporter keeps at most this many features for one record and does not count the rest.
export const FEATURE_CAP = 20;

type Research = DiscoverPayload["research"][number];
type Decision = DiscoverPayload["decisions"][number];

export interface CiteRow {
  readonly key: string;
  readonly ref: string;
  readonly detail: string;
  readonly needsCheck: boolean;
  readonly state: Decision["cites"][number]["state"];
  readonly target: ResearchTarget | null;
}
export interface DecisionRow {
  // Unique per row and never rendered: displayed ids can collide after sanitizing.
  readonly key: string;
  readonly id: string;
  readonly linkId: string | null;
  readonly question: string;
  readonly status: Decision["status"];
  readonly statusText: string;
  readonly tone: "rejected" | "pending" | "plain";
  readonly dateText: string;
  // Said above the choice when an AI agent wrote it.
  readonly adviceText: string | null;
  readonly chosen: string | null;
  readonly rationale: string | null;
  readonly alternatives: readonly { readonly option: string; readonly whyNot: string }[];
  readonly cites: readonly CiteRow[];
  readonly evidenceText: string;
  readonly evidenceNeedsCheck: boolean;
  readonly features: readonly RecordRef[];
  readonly featuresCapped: boolean;
  // What the export says changed since the review; null when nobody reviewed the record.
  readonly changes: ReviewChangesVm | null;
  readonly omitted: readonly string[];
}
export interface FindingRow {
  readonly key: string;
  readonly id: string;
  readonly linkId: string | null;
  readonly text: string;
  readonly unsourced: boolean;
  readonly kindText: string | null;
  // Shown as plain text only; never opened or turned into a link.
  readonly sourceUrl: string | null;
  readonly sourceDate: string | null;
}
export interface ResearchRow {
  readonly key: string;
  readonly id: string;
  readonly linkId: string | null;
  readonly title: string;
  readonly statusText: string;
  readonly status: Research["status"];
  readonly provenanceText: string;
  readonly needsCheck: boolean;
  readonly project: string;
  readonly findings: readonly FindingRow[];
  readonly findingsText: string;
  readonly features: readonly string[];
  readonly featureLinks: readonly (string | null)[];
  readonly changes: ReviewChangesVm | null;
  readonly omitted: readonly string[];
}
export interface DiscoverVm {
  readonly version: string;
  readonly exportedAt: string;
  readonly exportedAtText: string;
  readonly stale: PlanningVm["stale"];
  readonly notices: readonly string[];
  // True when the workspace reports issues in research or decisions, or records were left out of the export.
  readonly incomplete: boolean;
  // At the feature cap, the export cannot prove whether additional links exist.
  readonly decisionLinksComplete: boolean;
  readonly decisionsLabel: string;
  readonly researchLabel: string;
  readonly decisions: readonly DecisionRow[];
  readonly research: readonly ResearchRow[];
}

const DECISION_STATUS: Record<Decision["status"], string> = {
  proposed: "Proposed (not decided)",
  approved: "Approved",
  rejected: "Rejected",
  postponed: "Postponed",
  superseded: "Superseded",
};
// The statuses that record a person's decision.
const DECIDED: ReadonlySet<Decision["status"]> = new Set(["approved", "rejected", "postponed"]);
const RESEARCH_STATUS: Record<Research["status"], string> = {
  unreviewed: "Unreviewed",
  reviewed: "Reviewed",
  superseded: "Superseded",
};
const PROVENANCE: Record<Research["provenance"], string> = {
  verified: "Verified",
  inferred: "Inferred",
  "ai-generated": "AI-generated",
  human: "Human",
};

// The exporter writes a newline in a value as these six characters (block scalars end with one).
// Interim until it keeps real newlines in prose; the same characters typed literally are replaced too.
const unescapeNewlines = (s: string, to: string): string => s.replaceAll("\\u000a", to).trim();
const title = (s: string): string => sanitizeText(unescapeNewlines(s, " "), CAPS.title);
const ref = (s: string): string => sanitizeText(s, CAPS.ref);
const prose = (s: string): string => sanitizeText(unescapeNewlines(s, "\n"), CAPS.prose, { allowNewline: true });
// Absent when null, or when nothing visible is left after cleaning.
const optional = (s: string | null, clean: (v: string) => string): string | null => {
  const out = s === null ? "" : clean(s);
  return out.trim() === "" ? null : out;
};
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const omitted = (n: number, one: string, many = `${one}s`, where = ""): string[] =>
  n === 0 ? [] : [`${count(n, one, many)} ${n === 1 ? "is" : "are"} not included${where}.`];
// A cited record's own words when known; an empty or unrecognised value is shown cleaned.
const label = (names: Readonly<Record<string, string>>, value: string): string =>
  Object.hasOwn(names, value) ? names[value]! : title(value) || "unknown";

function citeRow(c: Decision["cites"][number], i: number): CiteRow {
  return {
    key: `${i}:${ref(c.ref)}`,
    ref: ref(c.ref),
    detail: `Evidence: ${c.state}. Status: ${label(RESEARCH_STATUS, c.status)}. Provenance: ${label(PROVENANCE, c.provenance)}.`,
    needsCheck: c.state !== "ok" || c.status !== "reviewed",
    state: c.state,
    target: researchTarget(c.ref),
  };
}

function evidence(cites: readonly CiteRow[], hidden: number): Pick<DecisionRow, "evidenceText" | "evidenceNeedsCheck"> {
  const total = cites.length + hidden;
  if (total === 0) return { evidenceText: "No evidence cited", evidenceNeedsCheck: true };
  const flagged = cites.filter((c) => c.needsCheck).length;
  const parts = [
    count(total, "citation"),
    ...(flagged === 0 ? [] : [`${flagged} need${flagged === 1 ? "s" : ""} checking`]),
    ...(hidden === 0 ? [] : [`${hidden} not shown`]),
  ];
  return { evidenceText: parts.join(", "), evidenceNeedsCheck: flagged > 0 || hidden > 0 };
}

function decisionRow(d: Decision, i: number): DecisionRow {
  const cites = d.cites.map(citeRow);
  const date = optional(d.decided_on, title);
  return {
    key: `${i}:${ref(d.id)}`,
    id: ref(d.id),
    linkId: globalId(d.id),
    question: title(d.question),
    status: d.status,
    statusText: `Status: ${DECISION_STATUS[d.status]}`,
    tone: d.status === "rejected" ? "rejected" : d.status === "proposed" ? "pending" : "plain",
    dateText: date === null ? "No decision date" : `Decided ${date}${d.decided_name ? ` by ${title(d.decided_name)}` : ""}`,
    adviceText: d.advice?.followed ? "An AI agent wrote the choice, rationale and alternatives. The person agreed to them." : null,
    chosen: optional(d.chosen, prose),
    rationale: optional(d.rationale, prose),
    alternatives: d.alternatives.map(([option, whyNot]) => ({ option: prose(option), whyNot: prose(whyNot) })),
    cites,
    ...evidence(cites, d.omitted_cites),
    features: d.features.map((f) => ({ id: ref(f), linkId: localId(f) })),
    featuresCapped: d.features.length >= FEATURE_CAP,
    changes: reviewChangesVm(d.review_changes, DECIDED.has(d.status), "decision"),
    omitted: [...omitted(d.omitted_alternatives, "alternative"), ...omitted(d.omitted_cites, "citation")],
  };
}

function findingRow(f: Research["findings"][number], i: number): FindingRow {
  const sourceUrl = optional(f.source, (s) => sanitizeText(s, CAPS.prose));
  const sourceDate = optional(f.source_date, title);
  return {
    key: `${i}:${ref(f.id)}`,
    id: ref(f.id),
    linkId: findingId(f.id),
    text: prose(f.text),
    // Without both a URL and a date a finding is unsourced, whatever the flag says.
    unsourced: f.unsourced || sourceUrl === null || sourceDate === null,
    kindText: f.kind === "ux" ? "UI and UX" : null,
    sourceUrl,
    sourceDate,
  };
}

function researchRow(r: Research, i: number): ResearchRow {
  const findings = r.findings.map(findingRow);
  const unsourced = findings.filter((f) => f.unsourced).length;
  const total = count(findings.length + r.omitted_findings, "finding");
  const project = optional(r.project, ref);
  return {
    key: `${i}:${ref(r.id)}`,
    id: ref(r.id),
    linkId: globalId(r.id),
    title: title(r.title),
    statusText: `Status: ${RESEARCH_STATUS[r.status]}`,
    status: r.status,
    provenanceText: `Provenance: ${PROVENANCE[r.provenance]}`,
    needsCheck: r.status !== "reviewed",
    project: project === null ? "Cross-project" : `Project ${project}`,
    findings,
    findingsText: unsourced === 0 ? total : `${total}, ${unsourced} unsourced`,
    features: r.features.map(ref),
    featureLinks: r.features.map(localId),
    changes: reviewChangesVm(r.review_changes, r.status === "reviewed", "review"),
    omitted: omitted(r.omitted_findings, "finding"),
  };
}

function notices(data: DiscoverPayload): string[] {
  const failed = data.issue_count;
  return [
    ...(failed === 0
      ? []
      : [`${count(failed, "issue")} found in research or decision records. Run etat-major workspace validate on the host for details.`]),
    ...omitted(data.omitted_decisions, "decision", "decisions", " in this export"),
    ...omitted(data.omitted_research, "research record", "research records", " in this export"),
  ];
}

export interface DiscoverInput {
  readonly data: DiscoverPayload;
  readonly exportedAt: string;
  readonly version: string;
}

export function buildDiscoverVm(input: DiscoverInput, now: () => number = Date.now): DiscoverVm {
  const { data } = input;
  const rejected = data.decisions.filter((d) => d.status === "rejected").length;
  return {
    version: title(input.version),
    exportedAt: input.exportedAt,
    ...freshness(input.exportedAt, now()),
    notices: notices(data),
    incomplete: data.issue_count + data.omitted_decisions + data.omitted_research > 0 || data.research.some((r) => r.omitted_findings > 0),
    decisionLinksComplete: data.omitted_decisions === 0 && data.decisions.every(d => d.features.length < FEATURE_CAP),
    decisionsLabel: `Decisions ${data.decisions.length}${rejected === 0 ? "" : ` (${rejected} rejected)`}`,
    researchLabel: `Research ${data.research.length}`,
    decisions: data.decisions.map(decisionRow),
    research: data.research.map(researchRow),
  };
}

// The shared error views name the planning export in places; these replace that wording.
const DISCOVER_ERRORS: Partial<Record<ErrorCode, ErrorView>> = {
  EXPORT_FAILED: {
    sentence: "The export did not finish.",
    hint: `${HOST_FIX} Check that the project has planning records, then run etat-major export discover --json by hand there to see the error and tap Try again.`,
    fix: "host",
  },
  SCHEMA_MISMATCH: {
    sentence: "The export has an unexpected shape.",
    hint: `${HOST_FIX} Update the plugin or etat-major so their Discover schema versions match (check etat-major --version).`,
    fix: "host",
  },
};

export const discoverErrorView = (code: ErrorCode, reason?: string): ErrorView => DISCOVER_ERRORS[code] ?? errorView(code, reason);
