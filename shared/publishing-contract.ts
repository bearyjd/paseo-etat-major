import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { GitHubRepository, GitHubWorkspacePath } from "./review-contract.ts";

// Where the current project's draft pull requests go, or why there are none:
//   off: the host has no readable private GitHub file. no-repository: this project names none in Settings.
//   not-listed: the private file does not allow the repository and folder that Settings names.
export const PublishingStatus = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("off") }).strict(),
  z.object({ kind: z.literal("no-repository") }).strict(),
  z.object({ kind: z.enum(["not-listed", "ready"]), repository: GitHubRepository, workspacePath: GitHubWorkspacePath }).strict(),
]);
export type PublishingStatus = z.infer<typeof PublishingStatus>;

export const publishingStatus = defineRpc({ name: "etat-major.publishing.status", input: z.object({}), output: PublishingStatus });
