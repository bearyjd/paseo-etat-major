import type { Advice, AdviceFinding, AdvicePrompt, Recommendation } from "../shared/advice-contract.ts";
import type { Notice } from "./ProposalPreview.tsx";
import type { DecisionTarget, PendingAdvice } from "./research-send.ts";

// Advice in progress, kept while the app is open. A session needs minutes to open sources, and a person leaves the screen
// in that time; without this, the answer could then only be pasted. Nothing is written to disk.

export interface AdviceState {
  readonly prompt: (AdvicePrompt & { readonly repository?: string | undefined }) | null;
  readonly target: DecisionTarget | null;
  readonly pending: PendingAdvice | null;
  readonly first: Recommendation | null;
  readonly final: Advice | null;
  /** The base and repository that came with the final advice. */
  readonly base: string;
  readonly repository: string | null;
  readonly findings: readonly AdviceFinding[];
  readonly opened: readonly string[];
  /** The local day of those confirmations, because the decision records its own day for them. */
  readonly openedOn: string;
  /** What the person would change. It stays until a revision answers it. */
  readonly remark: string;
  readonly busy: string | null;
  /** An answer is being recorded, which closing the page can no longer stop. */
  readonly recording: boolean;
  /** The patch of an answer whose draft pull request failed. */
  readonly unpublished: string | null;
  readonly note: string | null;
  readonly done: { readonly patch: string; readonly notice: Notice; readonly published: boolean } | null;
}

export const EMPTY: AdviceState = {
  prompt: null, target: null, pending: null, first: null, final: null, base: "", repository: null, findings: [], opened: [], openedOn: "", remark: "", busy: null, recording: false, unpublished: null, note: null, done: null,
};

const states = new Map<string, { readonly id: symbol; state: AdviceState }>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export const adviceKey = (hostId: string, workspace: string, project: string, feature: string): string => [hostId, workspace, project, feature].join("\0");
export const getAdvice = (key: string): AdviceState | null => states.get(key)?.state ?? null;

/** Starts or restarts one feature's advice. Work begun for an earlier start no longer applies. */
export function startAdvice(key: string): AdviceRun {
  states.set(key, { id: Symbol(), state: EMPTY });
  changed();
  return adviceRun(key)!;
}

export interface AdviceRun {
  readonly active: () => boolean;
  /** Applies a change unless the advice was closed or started again meanwhile. */
  readonly update: (patch: Partial<AdviceState>) => void;
  readonly state: () => AdviceState;
}

export function adviceRun(key: string): AdviceRun | null {
  const entry = states.get(key);
  if (!entry) return null;
  const active = () => states.get(key)?.id === entry.id;
  return {
    active,
    update: (patch) => { if (active()) { entry.state = { ...entry.state, ...patch }; changed(); } },
    state: () => entry.state,
  };
}

export function closeAdvice(key: string): void {
  states.delete(key);
  changed();
}

export function subscribeAdvice(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
