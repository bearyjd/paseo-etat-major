import { z } from "zod";

export const PROJECT_BRIEF_LIMIT = 128 * 1024;
export const ProjectBriefText = z.string().min(1).max(PROJECT_BRIEF_LIMIT).refine(
  (text) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text.replaceAll("\n", "")),
);

export function supportsProjectBrief(version: string): boolean {
  // The previous release lacks the reviewed location and ambiguity fixes.
  return /^0\.(?:5\.[1-9]\d*|[678]\.\d+)$/.test(version);
}
