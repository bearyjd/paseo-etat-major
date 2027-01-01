import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { PublishingStatus } from "../shared/publishing-contract.ts";
import { GitHubRepository, GitHubWorkspacePath, type GitHubDestination } from "../shared/review-contract.ts";

// The private file holds the token and the repositories it may publish to. It never decides where a project publishes:
// each project names its own repository and folder in Settings. `repository` allows one folder, `repositories` any folder.
const HostFile = z.object({
  repository: GitHubRepository.optional(),
  workspacePath: GitHubWorkspacePath.optional(),
  repositories: z.array(GitHubRepository).max(64).default([]),
  token: z.string().min(1).max(512).regex(/^[A-Za-z0-9_]+$/),
}).strict().refine((f) => f.repository !== undefined || (f.repositories.length > 0 && f.workspacePath === undefined));
type HostFile = z.infer<typeof HostFile>;

export interface GitHubConfig extends GitHubDestination { token: string }
/** The project's own destination, as Settings holds it. */
export interface ProjectDestination { editorRepository?: string | undefined; editorWorkspacePath?: string | undefined }

const DEFAULT_PATH = () => join(homedir(), ".config", "paseo-etat-major", "github.json");

export function projectDestination(values: ProjectDestination): GitHubDestination | undefined {
  return values.editorRepository ? { repository: values.editorRepository.toLowerCase(), workspacePath: values.editorWorkspacePath ?? "" } : undefined;
}

function allows(file: HostFile, to: GitHubDestination): boolean {
  return file.repositories.some((r) => r.toLowerCase() === to.repository)
    || (file.repository?.toLowerCase() === to.repository && (file.workspacePath ?? "") === to.workspacePath);
}

/** The token with this project's own destination, or nothing. There is no fallback to another project's repository. */
export async function readGitHubConfig(values: ProjectDestination, path = DEFAULT_PATH()): Promise<GitHubConfig | undefined> {
  const to = projectDestination(values);
  const file = to && await readHostFile(path);
  return to && file && allows(file, to) ? { ...to, token: file.token } : undefined;
}

/** Where this project publishes, or why it does not. Never holds the token. */
export async function readGitHubPublishing(values: ProjectDestination, path = DEFAULT_PATH()): Promise<PublishingStatus> {
  const file = await readHostFile(path);
  if (!file) return { kind: "off" };
  const to = projectDestination(values);
  return to ? { kind: allows(file, to) ? "ready" : "not-listed", ...to } : { kind: "no-repository" };
}

async function readHostFile(path: string): Promise<HostFile | undefined> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await file.stat();
      if (!before.isFile() || before.uid !== process.getuid?.() || (before.mode & 0o077) !== 0 || before.nlink !== 1 || before.size > 16_384) return;
      const bytes = Buffer.alloc(before.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await file.stat();
      if (length !== before.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) return;
      return HostFile.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))));
    } finally {
      await file.close();
    }
  } catch {
    return;
  }
}
