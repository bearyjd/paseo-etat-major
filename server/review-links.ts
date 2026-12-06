import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, mkdtemp, open, opendir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { ReviewInput } from "../shared/review-contract.ts";
import type { GitHubConfig } from "./github-config.ts";

const MAX_BYTES = 16 * 1024;
const MAX_LINKS = 2048;
const Record = z.object({
  number: z.number().int().positive(),
  head: z.string().regex(/^[a-f0-9]{40}$/),
  proposal: ReviewInput,
});
type Record = z.infer<typeof Record>;

const missing = (error: unknown) => error instanceof Error && (error as NodeJS.ErrnoException).code === "ENOENT";

async function privateDirectory(path: string) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error("Review link directory is not private.");
  }
}

async function readRecord(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || info.size > MAX_BYTES) {
      throw new Error("Invalid review link.");
    }
    const buffer = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== info.size) throw new Error("Review link changed.");
    return Record.parse(JSON.parse(buffer.subarray(0, length).toString("utf8")));
  } finally {
    await file.close();
  }
}

export function createReviewLinkStore(root = join(homedir(), ".config", "paseo-etat-major", "reviews")) {
  function directory(config: Pick<GitHubConfig, "repository" | "workspacePath">, task: string) {
    const key = createHash("sha256").update(JSON.stringify([config.repository, config.workspacePath, task])).digest("hex");
    return join(root, key);
  }

  return {
    async save(config: GitHubConfig, record: Record): Promise<boolean> {
      const target = directory(config, record.proposal.task);
      let temporary: string | undefined;
      try {
        await mkdir(root, { mode: 0o700, recursive: true });
        await privateDirectory(root);
        await mkdir(target, { mode: 0o700, recursive: true });
        await privateDirectory(target);
        temporary = await mkdtemp(join(root, ".link-"));
        const source = join(temporary, "review.json");
        await writeFile(source, JSON.stringify(record), { mode: 0o600, flag: "wx" });
        const final = join(target, `${record.number}.json`);
        try {
          await link(source, final);
        } catch (error) {
          if (!(error instanceof Error) || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          const existing = await readRecord(final);
          return existing.head === record.head && existing.proposal.task === record.proposal.task;
        }
        return true;
      } catch {
        return false;
      } finally {
        if (temporary) await rm(temporary, { recursive: true, force: true }).catch(() => {});
      }
    },

    async latest(config: GitHubConfig, task: string): Promise<Record | undefined> {
      const target = directory(config, task);
      let newest = 0;
      try {
        await privateDirectory(root);
        await privateDirectory(target);
        let count = 0;
        for await (const entry of await opendir(target)) {
          if (++count > MAX_LINKS) throw new Error("Too many review links.");
          const number = Number(/^([1-9][0-9]*)\.json$/.exec(entry.name)?.[1]);
          if (entry.isFile() && Number.isSafeInteger(number) && number > newest) newest = number;
        }
      } catch (error) {
        if (missing(error)) return;
        throw error;
      }
      if (!newest) return;
      const result = await readRecord(join(target, `${newest}.json`));
      if (result.number !== newest || result.proposal.task !== task) throw new Error("Review link does not match task.");
      return result;
    },
  };
}
