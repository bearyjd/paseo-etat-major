import { ProposalsResult } from "../shared/contracts.ts";
import type { ProposalState } from "./decision-queue.ts";
import type { PlanningVm } from "./view-model.ts";

// Turns the answer of etat-major.proposals.pending into what the "Needs you" list uses. Pure.
//   not-checked: not asked yet. ok: asked and read. not-configured: GitHub is not set up, so there is
//   nothing to check (silent). no-destination: this project names no repository it may publish to, so pull
//   requests it opened before are not checked. failed: the call or any one PR check failed, so the list may be missing
//   a proposal and must never read as all clear.
export type ProposalsState = "not-checked" | "ok" | "failed" | "not-configured" | "no-destination";

export interface ProposalsLoaded {
  readonly state: ProposalsState;
  readonly proposals: readonly ProposalState[];
  // More links were left unchecked than one call may ask GitHub about.
  readonly incomplete: boolean;
}

export const NOT_CHECKED: ProposalsLoaded = { state: "not-checked", proposals: [], incomplete: false };
export const FAILED: ProposalsLoaded = { state: "failed", proposals: [], incomplete: false };

export function proposalsFrom(result: unknown, planning: PlanningVm | null): ProposalsLoaded {
  const parsed = ProposalsResult.safeParse(result);
  if (!parsed.success || parsed.data.kind === "unavailable") return FAILED;
  if (parsed.data.kind !== "ok") return { state: parsed.data.kind, proposals: [], incomplete: false };
  const tasks = new Map((planning?.lanes ?? []).flatMap((lane) => lane.tasks).map((t) => [t.linkId, t.title] as const));
  const milestones = new Map((planning?.roadmap?.milestones ?? []).map((m) => [m.id, m.title] as const));
  const features = new Map((planning?.features ?? []).map((f) => [f.linkId, f.title] as const));
  const { repository } = parsed.data;
  const proposals = parsed.data.proposals.map((p): ProposalState => {
    const base = { kind: p.kind, subject: p.subject, number: p.number, state: p.state, ...(p.workspace ? { workspace: p.workspace } : {}) };
    if (p.kind === "review") return { ...base, title: tasks.get(p.subject) ?? p.subject };
    if (p.kind === "milestone") return { ...base, title: milestones.get(p.subject) ?? p.subject };
    // A merged one opens its record: what is left to do is on this side, not on GitHub.
    const pull = repository === undefined || p.state === "merged" ? {} : { url: `https://github.com/${repository}/pull/${p.number}` };
    if ("fields" in p) {
      const name = (p.kind === "task" ? tasks : features).get(p.subject);
      return { ...base, ...pull, fields: p.fields, title: name ?? p.subject, ...(name === undefined ? {} : { detail: p.subject }) };
    }
    const title = p.kind === "decision" ? `Decision ${p.subject}` : p.kind === "source-review" ? `Research ${p.subject}` : `Research ${p.subject} and proposed roadmap`;
    return { ...base, ...pull, title };
  });
  return {
    // A PR that could not be read may be waiting on a human.
    state: proposals.some((p) => p.state === "unavailable") ? "failed" : "ok",
    proposals,
    incomplete: !parsed.data.complete,
  };
}

// A proposal answer may be applied only if the screen is still there, no newer proposal load started, and
// the project has not changed since it was asked (the generation moves on every project switch). Pure.
export function isCurrentLoad(l: { mounted: boolean; token: number; latestToken: number; asked: number; generation: number }): boolean {
  return l.mounted && l.token === l.latestToken && l.asked === l.generation;
}

// What the list may show from a stored answer: only one read for the export now on screen and the same
// reload. Anything else counts as not checked. Pure.
export function shownProposals(slot: { for: PlanningVm; reload: number; loaded: ProposalsLoaded } | null, vm: PlanningVm | null, reload: number): ProposalsLoaded {
  return vm !== null && slot !== null && slot.for === vm && slot.reload === reload ? slot.loaded : NOT_CHECKED;
}
