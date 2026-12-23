import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, mkdtemp, open, opendir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { MilestoneMoveInput } from "../shared/milestone-contract.ts";
import { FollowedProposal } from "../shared/proposal-follow.ts";
import { ReviewInput } from "../shared/review-contract.ts";
import type { GitHubConfig } from "./github-config.ts";

const MAX_BYTES = 16 * 1024;
const MAX_LINKS = 2048;
const linkRecord = <P extends z.ZodType>(proposal: P) => z.object({
  number: z.number().int().positive(),
  head: z.string().regex(/^[a-f0-9]{40}$/),
  proposal,
});
export interface LinkRecord<P> { readonly number: number; readonly head: string; readonly proposal: P }

const missing = (error: unknown) => error instanceof Error && (error as NodeJS.ErrnoException).code === "ENOENT";

async function privateDirectory(path: string) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error("Review link directory is not private.");
  }
}

async function readRecord<P extends z.ZodType>(path: string, schema: ReturnType<typeof linkRecord<P>>): Promise<LinkRecord<z.infer<P>>> {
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
    return schema.parse(JSON.parse(buffer.subarray(0, length).toString("utf8"))) as LinkRecord<z.infer<P>>;
  } finally {
    await file.close();
  }
}

const defaultRoot = (name: string) => join(homedir(), ".config", "paseo-etat-major", name);

/** Stores one private JSON link per pull request, keyed by destination and subject. `listAll` lists every link of a subject, not only its newest. */
function createLinkStore<P extends z.ZodType>(root: string, proposal: P, subjectOf: (proposal: z.infer<P>) => string, listAll = false) {
  type Record = LinkRecord<z.infer<P>>;
  const Record = linkRecord(proposal);
  function directory(config: Pick<GitHubConfig, "repository" | "workspacePath">, task: string) {
    const key = createHash("sha256").update(JSON.stringify([config.repository, config.workspacePath, task])).digest("hex");
    return join(root, key);
  }

  return {
    async save(config: GitHubConfig, record: Record): Promise<boolean> {
      const target = directory(config, subjectOf(record.proposal));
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
          const existing = await readRecord(final, Record);
          return existing.head === record.head && subjectOf(existing.proposal) === subjectOf(record.proposal);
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
        newest = (await savedNumbers(target))[0] ?? 0;
      } catch (error) {
        if (missing(error)) return;
        throw error;
      }
      if (!newest) return;
      const result = await readRecord(join(target, `${newest}.json`), Record);
      if (result.number !== newest || subjectOf(result.proposal) !== task) throw new Error("Review link does not match task.");
      return result;
    },

    /**
     * The newest saved link (or every one, with `listAll`) of each subject saved for this repository and workspace path,
     * newest first. A folder whose record does not hash back to its own name for this destination, or that cannot be read,
     * is skipped: it is another destination's link, a stale one or a forged one.
     */
    async list(config: GitHubConfig): Promise<Record[]> {
      const found: Record[] = [];
      try {
        await privateDirectory(root);
        let folders = 0;
        for await (const entry of await opendir(root)) {
          if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
          if (++folders > MAX_LINKS) throw new Error("Too many review links.");
          const target = join(root, entry.name);
          try {
            await privateDirectory(target);
            const numbers = await savedNumbers(target);
            for (const number of listAll ? numbers : numbers.slice(0, 1)) {
              const result = await readRecord(join(target, `${number}.json`), Record);
              if (result.number !== number || directory(config, subjectOf(result.proposal)) !== target) break;
              found.push(result);
            }
          } catch {
            continue;
          }
        }
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
      return found.sort((a, b) => b.number - a.number);
    },
  };
}

/** The pull request numbers saved in one folder, newest first. */
async function savedNumbers(target: string): Promise<number[]> {
  const numbers: number[] = [];
  let count = 0;
  for await (const entry of await opendir(target)) {
    if (++count > MAX_LINKS) throw new Error("Too many review links.");
    const number = Number(/^([1-9][0-9]*)\.json$/.exec(entry.name)?.[1]);
    if (entry.isFile() && Number.isSafeInteger(number) && number > 0) numbers.push(number);
  }
  return numbers.sort((a, b) => b - a);
}

export const createReviewLinkStore = (root = defaultRoot("reviews")) => createLinkStore(root, ReviewInput, (proposal) => proposal.task);
export const createMilestoneLinkStore = (root = defaultRoot("milestones")) => createLinkStore(root, MilestoneMoveInput, (proposal) => proposal.milestone);

/** The other proposals the plugin publishes. Two of them can name the same record, so every one is listed. The project scopes the list. */
export const FollowedLink = z.object({ project: z.string().min(1).max(128), change: FollowedProposal }).strict();
export const createProposalLinkStore = (root = defaultRoot("proposals")) =>
  createLinkStore(root, FollowedLink, ({ project, change }) => JSON.stringify([project, change.kind, change.subject]), true);
