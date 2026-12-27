import { z } from "zod";
import { allSeen } from "./unseen.ts";

export const PROJECT_BRIEF_LIMIT = 128 * 1024;
// What may be shown, copied and sent: nothing in it is there without being visible.
export const ProjectBriefText = z.string().min(1).max(PROJECT_BRIEF_LIMIT).refine(allSeen);

// The project briefs État-major can write. A closed set: a kind picks a fixed argument, its text is never passed on.
export const PROJECT_BRIEF_KINDS = ["competitor", "comparison", "market"] as const;
export const ProjectBriefKind = z.enum(PROJECT_BRIEF_KINDS);
export type ProjectBriefKind = z.infer<typeof ProjectBriefKind>;
export const DEFAULT_BRIEF_KIND: ProjectBriefKind = "competitor";

export function supportsProjectBrief(version: string): boolean {
  // The previous release lacks the reviewed location and ambiguity fixes.
  return /^0\.(?:5\.[1-9]\d*|(?:[6-9]|10)\.\d+)$/.test(version);
}

// `research brief --type`, which the comparison and market briefs need, came with 0.9.0.
export function supportsBriefKinds(version: string): boolean {
  return /^0\.(?:9|10)\.\d+$/.test(version);
}
