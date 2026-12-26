import { parseDocument, visit } from "yaml";
import { backing, decidedStatus, type AdviceDecision } from "../shared/advice-contract.ts";
import { parts, same } from "./discover-proposals.ts";
import { parseNewFiles, type NewFile } from "./import-patch.ts";

// Checks on the Decision that État-major returns for a person's answer to advice, before it is shown or published. It must
// be one new file with exactly the fields that the answer leads to and nothing else. The question holds the feature title from
// the records, which only État-major knows exactly, so only its form is checked. Thus a wrong or changed exporter cannot
// add to what the person agreed to.

const DECISION_FILE = /^decisions\/(\d{4})-decision\.md$/;
const QUESTION = /^Should we build this: [^\n]+\?$/;
const NO_REASON = "The person decided against this advice and gave no reason.";

/** The choice, reasons and alternatives. A person who overrules the advice does not get its reasons. */
function expectedChoice({ advice, answer, note }: AdviceDecision): Record<string, unknown> {
  const status = decidedStatus(advice, answer);
  if (status === decidedStatus(advice, "agree")) {
    return { chosen: advice.chosen, rationale: advice.rationale, alternatives: advice.alternatives };
  }
  return {
    chosen: status === "postponed" ? "Do not build this now." : "Do not build this.",
    ...(note ? { rationale: note } : {}),
    alternatives: [{ option: advice.chosen, why_not: note ?? NO_REASON }],
  };
}

function expectedFields(id: string, question: unknown, decision: AdviceDecision): Record<string, unknown> {
  const { advice, opened } = decision;
  return {
    id, question, status: decidedStatus(advice, decision.answer), decided_on: decision.decided_on, decided_by: "human", decided_name: decision.decided_name,
    ...expectedChoice(decision),
    evidence: backing(advice, opened), features: [`feature:${decision.feature}`],
    advice: {
      provenance: "ai-generated", followed: String(decidedStatus(advice, decision.answer) === decidedStatus(advice, "agree")), recommendation: advice.recommendation, against: advice.against, changed: advice.changed, would_change: advice.would_change,
      checks: advice.checks.map((c) => ({
        finding: c.finding,
        result: opened.includes(c.finding) ? "supported" : c.result,
        checked_by: opened.includes(c.finding) ? "person" : "ai",
        ...(opened.includes(c.finding) ? { checked_on: decision.decided_on } : {}),
        ...(c.quote ? { quote: c.quote } : {}),
      })),
    },
  };
}

/** Comments, anchors and tags are not fields, so the comparison would not see them, but a reader of the pull request would. */
function hasExtras(content: string): boolean {
  const front = /^---\n([\s\S]*\n)---\n$/.exec(content)?.[1];
  if (front === undefined) return true;
  const doc = parseDocument(front, { schema: "failsafe" });
  let found = Boolean(doc.comment || doc.commentBefore);
  visit(doc.contents, { Node: (_key, node) => { found ||= Boolean(node.comment || node.commentBefore || ("anchor" in node && node.anchor) || node.tag); }, Pair: (_key, pair) => {
    const key = pair.key as { comment?: string; commentBefore?: string } | null;
    found ||= Boolean(key?.comment || key?.commentBefore);
  } });
  return found;
}

export function parseAdvicePatch(patch: string, decision: AdviceDecision): { readonly id: string; readonly file: NewFile } | undefined {
  try {
    const files = parseNewFiles(patch);
    const file = files?.length === 1 ? files[0]! : undefined;
    const id = file && DECISION_FILE.exec(file.path)?.[1];
    const doc = file && parts(file.content);
    if (!file || !id || !doc || doc.body !== "" || hasExtras(file.content)) return;
    const { question } = doc.front;
    if (typeof question !== "string" || !QUESTION.test(question)) return;
    return same(doc.front, expectedFields(id, question, decision)) ? { id, file } : undefined;
  } catch {
    return;
  }
}
