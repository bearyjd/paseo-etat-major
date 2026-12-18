import { applyPatch } from "diff";
import { parseDocument } from "yaml";
import type { ResearchReviewInput } from "../shared/discover-proposal-contract.ts";
import { parseNewFiles, type NewFile } from "./import-patch.ts";
import { patchModifiesOnly } from "./record-patch.ts";
import type { ReviewPatch } from "./review-patch.ts";
import { TASK_LIMIT, readResearchSource } from "./task-source.ts";

// Checks on what État-major returns for a person's source review or proposed Decision, before it is shown or published.
// État-major builds and validates the patch; these checks only make sure it is the one change that was asked for and that
// it records nothing a person did not do: no status change, no `reviewed`, no decider.

const FRONT = /^(﻿?---[ \t]*\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m;

/** The top-level front matter keys as plain values, and the text after it; undefined when the file has no readable front matter. */
function parts(text: string): { readonly front: Record<string, unknown>; readonly body: string } | undefined {
  const match = FRONT.exec(text);
  if (!match || match.index !== 0) return;
  const doc = parseDocument(match[2]!, { schema: "failsafe", strict: true });
  const front = doc.errors.length || doc.warnings.length ? undefined : doc.toJS({ maxAliasCount: 0 });
  if (typeof front !== "object" || front === null || Array.isArray(front)) return;
  return { front: front as Record<string, unknown>, body: text.slice(match[0].length) };
}

/**
 * The patch must change exactly the one research file, keep its status and body, and add the reviewer and date the person
 * typed. The proposed file is rebuilt from the patch so a draft pull request can carry it. Undefined when anything differs.
 */
export async function prepareResearchReviewChange(workspace: string, review: ResearchReviewInput, patch: string): Promise<ReviewPatch | undefined> {
  try {
    const source = await readResearchSource(workspace, review.research);
    if (!source || !patchModifiesOnly(patch, source.path)) return;
    const proposed = applyPatch(source.original, patch);
    if (typeof proposed !== "string" || proposed === source.original || Buffer.byteLength(proposed) > TASK_LIMIT) return;
    const before = parts(source.original);
    const after = parts(proposed);
    if (!before || !after || after.body !== before.body) return;
    if (after.front.status !== before.front.status || after.front.status === "reviewed") return;
    if (after.front.reviewed_by !== review.reviewer || after.front.reviewed_on !== review.reviewed_on) return;
    return { path: source.path, original: source.original, proposed, patch };
  } catch {
    return;
  }
}

const DECISION_FILE = /^decisions\/(\d{4})-decision\.md$/;

/** The patch must be exactly one new `proposed` Decision with no decider and no decision date. */
export function parseDecisionPatch(patch: string): { readonly id: string; readonly file: NewFile } | undefined {
  try {
    const files = parseNewFiles(patch);
    const file = files?.length === 1 ? files[0]! : undefined;
    const id = file && DECISION_FILE.exec(file.path)?.[1];
    if (!file || !id) return;
    const front = parts(file.content)?.front;
    if (!front || front.id !== id || front.status !== "proposed" || "decided_by" in front || "decided_on" in front) return;
    return { id, file };
  } catch {
    return;
  }
}
