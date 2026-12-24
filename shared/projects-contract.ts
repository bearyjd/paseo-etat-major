import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// One set of records the screen can switch to. Paths are the same values the settings page holds.
export const ProjectChoice = z.object({
  project: z.string().max(64),
  name: z.string().max(500),
  workspace: z.string().max(4096),
  // Main folder of the Paseo project the records were found in; null for a selection known only from settings.
  root: z.string().max(4096).nullable(),
  // False for a Paseo project whose folder holds no État-major records yet. Absent otherwise.
  records: z.literal(false).optional(),
  prs: z.string().max(4096).optional(),
  releases: z.string().max(4096).optional(),
  repository: z.string().max(4096).optional(),
  understand: z.string().max(4096).optional(),
  editorRepository: z.string().max(256).optional(),
  editorWorkspacePath: z.string().max(4096).optional(),
});
export type ProjectChoice = z.infer<typeof ProjectChoice>;

export const ProjectList = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), choices: z.array(ProjectChoice), paseoUnavailable: z.boolean() }),
  z.object({ ok: z.literal(false) }),
]);
export type ProjectList = z.infer<typeof ProjectList>;

export const projectsList = defineRpc({ name: "etat-major.projects.list", input: z.object({}), output: ProjectList });
