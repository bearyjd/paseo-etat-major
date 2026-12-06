import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { GitHubRepository } from "../shared/review-contract.ts";

const Config = z.object({
  repository: GitHubRepository,
  workspacePath: z.string().max(240).regex(/^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*)?$/).default(""),
  token: z.string().min(1).max(512).regex(/^[A-Za-z0-9_]+$/),
}).strict();
export type GitHubConfig = z.infer<typeof Config>;

export async function readGitHubConfig(path = join(homedir(), ".config", "paseo-etat-major", "github.json")): Promise<GitHubConfig | undefined> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await file.stat();
      if (!before.isFile() || before.uid !== process.getuid?.() || (before.mode & 0o077) !== 0 || before.nlink !== 1 || before.size > 4096) return;
      const bytes = Buffer.alloc(before.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await file.stat();
      if (length !== before.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) return;
      const value = Config.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))));
      return { ...value, repository: value.repository.toLowerCase() };
    } finally {
      await file.close();
    }
  } catch {
    return;
  }
}
