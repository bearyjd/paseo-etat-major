import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { isAlias, isMap, isScalar, isSeq, parseDocument } from "yaml";
import { ACCEPTANCE_LIMIT, CRITERION_LIMIT, REVIEWER_LIMIT, RecordedAcceptance, type TaskReviewDetails } from "../shared/review-contract.ts";
import { sanitizeText } from "../shared/sanitize.ts";

export const TASK_LIMIT = 1024 * 1024;
const TASK_DIRECTORY_LIMIT = 10_000;

async function findTaskFile(directory: string, id: string) {
  let found: string | undefined;
  let count = 0;
  for await (const entry of await opendir(directory)) {
    if (++count > TASK_DIRECTORY_LIMIT) return;
    if (!entry.name.startsWith(`${id}-`) || !entry.name.endsWith(".md")) continue;
    if (found || !entry.isFile() || /[\p{C}\p{Zl}\p{Zp}"\\]/u.test(entry.name)) return;
    found = entry.name;
  }
  return found;
}

async function readTaskFile(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > TASK_LIMIT) return;
    const bytes = Buffer.alloc(before.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    const after = await file.stat();
    const named = await lstat(path);
    if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs
        || after.ctimeMs !== before.ctimeMs || named.dev !== after.dev || named.ino !== after.ino
        || await realpath(path) !== path) return;
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
  } finally {
    await file.close();
  }
}

/** One file of the workspace by its relative path: its text, null when there is no such file, undefined when it cannot be read as a plain file. Read only. */
export async function readWorkspaceFile(workspace: string, path: string): Promise<string | null | undefined> {
  const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
  try {
    const root = await realpath(workspace);
    const parts = path.split("/");
    if (parts.some((part) => part === "" || part === "." || part === "..")) return;
    const target = join(root, ...parts);
    try {
      // A link anywhere on the way is refused, never followed.
      const directory = join(target, "..");
      if (await realpath(directory) !== directory) return;
      await lstat(target);
    } catch (error) {
      return absent(error);
    }
    return await readTaskFile(target);
  } catch {
    return;
  }
}

async function readRecordSource(workspace: string, kind: "tasks" | "features" | "milestones" | "research", project: string, id: string) {
  try {
    // Research records sit directly in `research/`; they belong to no project folder.
    const directory = kind === "research" ? join(await realpath(workspace), kind) : join(await realpath(workspace), kind, project);
    if (await realpath(directory) !== directory) return;
    const name = await findTaskFile(directory, id);
    if (!name) return;
    const original = await readTaskFile(join(directory, name));
    if (original === undefined || original.includes("\0")) return;
    const frontmatter = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(original);
    if (!frontmatter || frontmatter.index !== 0) return;
    const opening = frontmatter[1]!;
    const yaml = frontmatter[2]!;
    const doc = parseDocument(yaml, { schema: "failsafe", strict: true });
    if (doc.errors.length || doc.warnings.length || !isMap(doc.contents) || doc.get("id") !== id) return;
    if (kind === "tasks" && doc.get("project") !== project) return;
    return { original, path: kind === "research" ? `research/${name}` : `${kind}/${project}/${name}`, opening, yaml, doc, mapping: doc.contents };
  } catch {
    return;
  }
}

export async function readTaskSource(workspace: string, project: string, task: string) {
  const [taskProject, id] = task.split("/");
  if (taskProject !== project || !id) return;
  return readRecordSource(workspace, "tasks", project, id);
}

export async function readFeatureSource(workspace: string, project: string, feature: string) {
  const [featureProject, id] = feature.split("/");
  if (featureProject !== project || !id) return;
  return readRecordSource(workspace, "features", project, id);
}

export async function readMilestoneSource(workspace: string, project: string, milestone: string) {
  const [milestoneProject, id] = milestone.split("/");
  if (milestoneProject !== project || !id) return;
  return readRecordSource(workspace, "milestones", project, id);
}

/** One research record by its four-digit id, for rebuilding a proposed review. Read only. */
export async function readResearchSource(workspace: string, id: string) {
  return /^\d{4}$/.test(id) ? readRecordSource(workspace, "research", "", id) : undefined;
}

export async function readTaskReviewDetails(
  workspace: string, project: string, task: string, verifiedAcceptance: boolean,
): Promise<TaskReviewDetails> {
  const source = await readTaskSource(workspace, project, task);
  if (!source) return { kind: "unavailable" };
  const { doc } = source;
  const resolve = (value: unknown) => isAlias(value) ? value.resolve(doc) : value;
  const checklist = resolve(doc.get("acceptance", true));
  if (checklist !== undefined && !isSeq(checklist)) return { kind: "unavailable" };

  const items = checklist?.items ?? [];
  const criteria: string[] = [];
  for (const item of items.slice(0, ACCEPTANCE_LIMIT)) {
    const value = resolve(item);
    const text = isScalar(value) ? sanitizeText(value.value, CRITERION_LIMIT, { allowNewline: true }).trim() : "";
    if (text) criteria.push(text);
  }

  const accepted = verifiedAcceptance && doc.get("status") === "done" ? RecordedAcceptance.safeParse({
    by: sanitizeText(doc.get("accepted_by"), REVIEWER_LIMIT).trim(), on: doc.get("accepted_on"),
  }) : undefined;
  return { kind: "available", criteria, omitted: items.length - criteria.length, accepted: accepted?.data };
}
