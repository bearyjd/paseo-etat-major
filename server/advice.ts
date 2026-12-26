import { backing, decidedStatus, type AdviceDecision } from "../shared/advice-contract.ts";
import { parts, same } from "./discover-proposals.ts";
import { parseNewFiles, type NewFile } from "./import-patch.ts";

// Checks on the Decision that État-major returns for a person's answer to advice, before it is shown or published: it is
// one new file, it holds the answer, name and date the person gave, and the advice in it stays labelled as AI-generated.

const DECISION_FILE = /^decisions\/(\d{4})-decision\.md$/;
type Fields = Record<string, unknown>;

function adviceMatches(value: unknown, decision: AdviceDecision): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { provenance, recommendation, against, changed, would_change, checks } = value as Fields;
  const { advice, opened } = decision;
  const expected = advice.checks.map((c) => ({
    finding: c.finding,
    result: opened.includes(c.finding) ? "supported" : c.result,
    checked_by: opened.includes(c.finding) ? "person" : "ai",
    ...(c.quote ? { quote: c.quote } : {}),
  }));
  return provenance === "ai-generated" && recommendation === advice.recommendation && same(against, advice.against)
    && changed === advice.changed && would_change === advice.would_change && same(checks ?? [], expected);
}

export function parseAdvicePatch(patch: string, decision: AdviceDecision): { readonly id: string; readonly file: NewFile } | undefined {
  try {
    const files = parseNewFiles(patch);
    const file = files?.length === 1 ? files[0]! : undefined;
    const id = file && DECISION_FILE.exec(file.path)?.[1];
    const front = file && parts(file.content)?.front;
    if (!file || !id || !front) return;
    if (front.id !== id || front.status !== decidedStatus(decision.advice, decision.answer)) return;
    if (front.decided_by !== "human" || front.decided_name !== decision.decided_name || front.decided_on !== decision.decided_on) return;
    if (!same(front.features, [`feature:${decision.feature}`]) || !same(front.evidence ?? [], backing(decision.advice, decision.opened))) return;
    return adviceMatches(front.advice, decision) ? { id, file } : undefined;
  } catch {
    return;
  }
}
