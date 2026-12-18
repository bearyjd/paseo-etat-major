import type { usePaseo } from "@getpaseo/plugin/client";

type Agents = ReturnType<typeof usePaseo>["agents"];
export const RESEARCH_LABEL = "etat-major-research";
// The exporter's project id rule, so the label value is never free text.
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Finds the one session the person labelled for this project. Navigation data only.
export async function findResearchSession(agents: Pick<Agents, "list">, project: string) {
  if (!PROJECT_ID.test(project)) return { kind: "missing" } as const;
  const { entries, pageInfo } = await agents.list({
    filter: {
      labels: { [RESEARCH_LABEL]: project },
      includeArchived: false,
      includeInternal: false,
      includeBackground: false,
    },
    page: { limit: 2 },
  });
  if (pageInfo.hasMore || entries.length > 1) return { kind: "ambiguous" } as const;
  const session = entries[0]?.agent;
  if (!session?.id || session.labels[RESEARCH_LABEL] !== project || session.archivedAt || session.internal || session.background) {
    return { kind: "missing" } as const;
  }
  return { kind: "found", agentId: session.id, title: session.title ?? "" } as const;
}

// The only place this plugin sends a message to a session. One call per tap, queued behind any
// running turn (never interrupting or steering it), with no other option: no credential, no
// working directory, no reply read. The caller shows the full text and the target first.
export async function sendBrief(agents: Pick<Agents, "ref">, agentId: string, text: string): Promise<void> {
  await agents.ref(agentId).send(text, { activeTurnBehavior: "queue" });
}
