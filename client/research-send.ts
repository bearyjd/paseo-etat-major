import type { usePaseo } from "@getpaseo/plugin/client";
import type { Advice, AdvicePrompt, Recommendation } from "../shared/advice-contract.ts";
import type { DecisionInput } from "../shared/discover-proposal-contract.ts";
import { parseAdvice } from "./advice-model.ts";
import { ANSWER_LIMIT, parseAnswer, type DecisionDraft } from "./decision-draft.ts";
import { utf8Length } from "../shared/roadmap-preview-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";

type Agents = ReturnType<typeof usePaseo>["agents"];
export const RESEARCH_LABEL = "etat-major-research";
// The exporter's project id rule, so the label value is never free text.
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Finds the one session the person labelled for this project. Navigation data only.
export async function findResearchSession(agents: Pick<Agents, "list">, project: string) {
  if (!PROJECT_ID.test(project)) return { kind: "invalid" } as const;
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
  if (!session?.id || session.id !== sanitizeText(session.id, CAPS.ref) || session.labels[RESEARCH_LABEL] !== project || session.archivedAt || session.internal || session.background) {
    return { kind: "missing" } as const;
  }
  return { kind: "found", agentId: session.id, title: session.title ?? "" } as const;
}

// One queued send per tap. A decision send also supplies its own client message ID.
async function enqueue(agents: Pick<Agents, "ref">, agentId: string, text: string, messageId?: string) {
  const handle = agents.ref(agentId);
  await handle.send(text, { activeTurnBehavior: "queue", ...(messageId ? { messageId } : {}) });
  return handle;
}

// The brief never exposes a handle or an answer check to its caller.
export async function sendBrief(agents: Pick<Agents, "ref">, agentId: string, text: string): Promise<void> {
  await enqueue(agents, agentId, text);
}

const PAGE_LIMIT = 8;
const unavailable = { ok: false, error: "No matching answer yet. Check again or paste the answer." } as const;
const invalid = { ok: false, error: "The answer does not match the prompt format or reviewed findings. Check the session." } as const;
const failed = (error: string) => ({ ok: false, error } as const);

function labelError(kind: string) {
  return failed(kind === "ambiguous" ? "More than one research session is labelled for this project."
    : kind === "missing" ? "No research session is labelled for this project."
    : kind === "invalid" ? "The project id in settings is not a valid id."
    : "The labelled research session changed. Close the form and start again.");
}

export type DecisionTarget = { readonly agentId: string; readonly title: string };

// Names the session a decision prompt would go to, so the person sees it before the send. It sends nothing.
export async function findDecisionTarget(agents: Pick<Agents, "list">, project: string) {
  const found = await findResearchSession(agents, project);
  if (found.kind !== "found") return failed(`${labelError(found.kind).error} Nothing was sent.`);
  return { ok: true, target: { agentId: found.agentId, title: sanitizeText(found.title, CAPS.title) } } as const;
}

interface Ask<T> {
  readonly prompt: string;
  readonly pageLimit: number;
  /** "only": the turn may hold one assistant message. "last": a turn that opened sources says more, and its last message is the answer. */
  readonly answer: "only" | "last";
  /** An error made only of fixed words and known field names may be shown; any other could hold session text. */
  readonly explain?: boolean;
  readonly parse: (text: string) => { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };
}

// A check is issued only after this screen's own send succeeds. No public
// reader takes a session ID, cursor, arbitrary prompt or reply text from the UI.
async function sendForAnswer<T>(agents: Pick<Agents, "list" | "ref">, project: string,
  ask: Ask<T>, target: DecisionTarget, active: () => boolean) {
  if (!active()) return unavailable;
  const found = await findResearchSession(agents, project);
  // Only the session the person saw may receive the prompt.
  if (found.kind !== "found" || found.agentId !== target.agentId) return failed("The labelled session changed. Nothing was sent. Check the target again.");
  if (!active()) return unavailable;
  const messageId = crypto.randomUUID();
  const foundId = found.agentId;
  const handle = await enqueue(agents, foundId, ask.prompt, messageId);
  if (!active()) return unavailable;

  async function check() {
    if (!active()) return unavailable;
    const current = await findResearchSession(agents, project);
    if (current.kind !== "found") return labelError(current.kind);
    if (current.agentId !== handle.id || current.agentId !== foundId) return labelError("changed");
    if (!active()) return unavailable;
    // wholeTurns can expand past the limit. Inspect routing metadata only until
    // the unique prompt and the following assistant row have both been proved.
    const page = await handle.timeline.refetch({ direction: "tail", limit: ask.pageLimit, projection: "projected", wholeTurns: false });
    if (!active() || page.agentId !== foundId || page.error || page.gap || page.staleCursor || page.hasNewer
        || page.entries.length > ask.pageLimit) return unavailable;
    const snapshot = page.agent;
    if (!snapshot || snapshot.id !== foundId || snapshot.labels[RESEARCH_LABEL] !== project ||
        snapshot.archivedAt || snapshot.internal || snapshot.background) return labelError("changed");
    // A complete-looking JSON row can arrive while the provider is still streaming.
    if (snapshot.status !== "idle" || snapshot.activeTurn || snapshot.nextTurnPending) return unavailable;

    const matches = page.entries.filter(({ item }) => item.type === "user_message"
      && (item.clientMessageId ?? item.messageId) === messageId);
    const prompt = matches[0];
    if (ask.answer === "last" && matches.length === 0 && page.entries.length === ask.pageLimit) {
      return failed("The session wrote too much after the prompt for this check. Copy its answer and paste it here.");
    }
    if (matches.length !== 1 || !prompt?.turnId || prompt.turnId !== sanitizeText(prompt.turnId, CAPS.ref)
        || !Number.isSafeInteger(prompt.seqEnd)
        || (page.activeSegmentStartSeq !== undefined && prompt.seqStart <= page.activeSegmentStartSeq)) return unavailable;
    const later = page.entries.slice(page.entries.indexOf(prompt) + 1).filter(({ item }) => ask.answer === "only" || !PASSIVE.has(item.type));
    if (later.some(row => row.item.type === "user_message" || row.item.type === "error" || row.turnId !== prompt.turnId)) return unavailable;
    const answers = later.filter(row => row.item.type === "assistant_message");
    const answer = answers.at(-1);
    // Work after the last message means that the turn stopped before it answered.
    if (ask.answer === "last" && later.at(-1) !== answer) return unavailable;
    if ((ask.answer === "only" && answers.length !== 1) || answer?.item.type !== "assistant_message" || !Number.isSafeInteger(answer.seqStart)
        || answer.seqStart <= prompt.seqEnd) return unavailable;
    const text = answer.item.text;
    if (typeof text !== "string" || text.length > ANSWER_LIMIT || utf8Length(text) > ANSWER_LIMIT) return invalid;
    const parsed = ask.parse(text);
    // Even an unknown key or SDK error may contain arbitrary session text.
    return parsed.ok ? parsed : ask.explain ? failed(parsed.error) : invalid;
  }

  return { ok: true, check } as const;
}

export async function sendDecisionPrompt(agents: Pick<Agents, "list" | "ref">, project: string,
  draft: DecisionDraft, target: DecisionTarget, active: () => boolean) {
  if (!draft.prompt || !draft.findings.length) return unavailable;
  return sendForAnswer<DecisionInput>(agents, project, { prompt: draft.prompt, pageLimit: PAGE_LIMIT, answer: "only", parse: (text) => parseAnswer(text, draft) }, target, active);
}

// Rows that can follow an answer without being work on it.
const PASSIVE: ReadonlySet<string> = new Set(["notification", "compaction", "todo", "plugin"]);

// A session that opens sources leaves a row for each, so one round of advice reads further back than a decision draft.
const ADVICE_PAGE_LIMIT = 100;

export async function sendAdvicePrompt(agents: Pick<Agents, "list" | "ref">, project: string,
  prompt: AdvicePrompt, target: DecisionTarget, active: () => boolean) {
  return sendForAnswer<Recommendation | Advice>(agents, project,
    { prompt: prompt.prompt, pageLimit: ADVICE_PAGE_LIMIT, answer: "last", explain: true, parse: (text) => parseAdvice(text, prompt) }, target, active);
}

export type PendingAdvice = Extract<Awaited<ReturnType<typeof sendAdvicePrompt>>, { ok: true }>;
export type PendingDecision = Extract<Awaited<ReturnType<typeof sendDecisionPrompt>>, { ok: true }>;
