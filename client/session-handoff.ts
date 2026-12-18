import type { usePaseo } from "@getpaseo/plugin/client";
import { localId } from "./links.ts";

type Agents = ReturnType<typeof usePaseo>["agents"];
const TASK_LABEL = "etat-major-task";

// What a miss tells the person. The command is the README's "Open a linked session" instruction with this
// task's own id; an id that is not in the exporter's format is never printed.
export function sessionMissMessage(kind: "missing" | "ambiguous", taskId: string): string {
  const label = `${TASK_LABEL}=${localId(taskId) ?? "<task id>"}`;
  return kind === "ambiguous"
    ? `Multiple sessions are linked to this task. Keep the label ${label} on one session only. This screen stays on the task.`
    : `No accessible session is linked to this task. On the same Paseo host, label an existing session: paseo agent update <agent-id> --label ${label}. This screen stays on the task.`;
}

export async function findTaskSession(agents: Pick<Agents, "list">, taskId: string) {
  if (localId(taskId) === null) return { kind: "missing" } as const;
  const { entries, pageInfo } = await agents.list({
    filter: {
      labels: { [TASK_LABEL]: taskId },
      includeArchived: false,
      includeInternal: false,
      includeBackground: false,
    },
    page: { limit: 2 },
  });
  if (pageInfo.hasMore || entries.length > 1) return { kind: "ambiguous" } as const;
  const session = entries[0]?.agent;
  if (!session?.id || session.labels[TASK_LABEL] !== taskId || session.archivedAt || session.internal || session.background) {
    return { kind: "missing" } as const;
  }
  return { kind: "found", agentId: session.id } as const;
}

// A return is local to this app and host. It carries only the original task ID.
const returns = new Map<string, string>();
const listeners = new Set<() => void>();

export function subscribeSessionReturn(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const getSessionReturn = (hostId: string) => returns.get(hostId) ?? null;

export function setSessionReturn(hostId: string, taskId: string | null) {
  if (taskId === null) returns.delete(hostId);
  else returns.set(hostId, taskId);
  for (const listener of listeners) listener();
}
