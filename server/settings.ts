import { z } from "zod";
import { GitHubRepository, GitHubWorkspacePath, REVIEWER_LIMIT } from "../shared/review-contract.ts";
import { isCleanAbsolute } from "./validate-exe.ts";
import { isValidProject } from "./validate-input.ts";

// Messages are fixed strings: a rejected value is never echoed back or logged.
const absolutePath = z.string().max(4096).refine(isCleanAbsolute, { message: "must be a clean absolute path" });
// Empty means "not passed", so it must not invalidate the whole document.
const optionalPath = z.union([z.literal(""), absolutePath]).optional();
const projectId = z.string().refine(isValidProject, { message: "must be a valid project id" });

// What one project needs, kept for the projects switched away from. The executable is shared.
const selection = z.object({
  workspace: absolutePath,
  project: projectId,
  prs: optionalPath,
  releases: optionalPath,
  repository: optionalPath,
  understand: optionalPath,
  editorRepository: z.union([z.literal(""), GitHubRepository]).optional(),
  editorWorkspacePath: GitHubWorkspacePath.optional(),
});

export const SettingsSchema = z.object({
  executable: absolutePath.optional(),
  workspace: absolutePath.optional(),
  project: projectId.optional(),
  prs: optionalPath,
  releases: optionalPath,
  repository: optionalPath,
  understand: optionalPath,
  editorRepository: z.union([z.literal(""), GitHubRepository]).optional(),
  editorWorkspacePath: GitHubWorkspacePath.optional(),
  // The name recorded on decisions made here. It belongs to the person, not to a project.
  decider: z.string().max(REVIEWER_LIMIT).refine((s) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(s), { message: "must be a plain name" }).optional(),
  remembered: z.array(selection).max(32).optional(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const SETTINGS_ID = "etat-major";
export const SETTINGS_VERSION = 1;
