import { ProposalsResult } from "../shared/contracts.ts";
import type { ProposalState } from "./decision-queue.ts";
import type { PlanningVm } from "./view-model.ts";

// Turns the answer of etat-major.proposals.pending into what the "Needs you" list uses. Pure.
//   not-checked: not asked yet. ok: asked and read. not-configured: GitHub is not set up, so there is
//   nothing to check (silent). failed: the call or any one PR check failed, so the list may be missing
//   a proposal and must never read as all clear.
export type ProposalsState = "not-checked" | "ok" | "failed" | "not-configured";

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
  if (parsed.data.kind === "not-configured") return { state: "not-configured", proposals: [], incomplete: false };
  const tasks = new Map((planning?.lanes ?? []).flatMap((lane) => lane.tasks).map((t) => [t.linkId, t.title] as const));
  const milestones = new Map((planning?.roadmap?.milestones ?? []).map((m) => [m.id, m.title] as const));
  const proposals = parsed.data.proposals.map((p): ProposalState => ({
    kind: p.kind, subject: p.subject, number: p.number, state: p.state,
    title: (p.kind === "review" ? tasks.get(p.subject) : milestones.get(p.subject)) ?? p.subject,
  }));
  return {
    // A PR that could not be read may be waiting on a human.
    state: proposals.some((p) => p.state === "unavailable") ? "failed" : "ok",
    proposals,
    incomplete: !parsed.data.complete,
  };
}
