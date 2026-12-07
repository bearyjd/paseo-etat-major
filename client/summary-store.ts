// Tiny external store: the screen publishes the last summary, the sidebar row reads it.
// Keeps the row free of its own export call; it shows nothing until the screen has data.
export interface Summary {
  readonly short: string;
  readonly label: string;
}

let current: { hostId: string; project: string; summary: Summary } | null = null;
const listeners = new Set<() => void>();

export function getSummary(hostId: string, project: string | undefined): Summary | null {
  return current?.hostId === hostId && current.project === project ? current.summary : null;
}

export function publishSummary(hostId: string, project: string | null, next: Summary | null): void {
  current = project && next ? { hostId, project, summary: next } : null;
  listeners.forEach((l) => l());
}

export function subscribeSummary(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
