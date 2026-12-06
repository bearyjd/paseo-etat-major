import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { isMap, isScalar, parseDocument } from "yaml";
import { PATCH_LIMIT, type ReviewInput } from "../shared/review-contract.ts";

const TASK_LIMIT = 1024 * 1024;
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

function proposedTask(source: string, input: ReviewInput, date: string, project: string, id: string) {
  const frontmatter = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(source);
  if (!frontmatter || frontmatter.index !== 0 || source.includes("\0")) return;
  const opening = frontmatter[1]!;
  const yaml = frontmatter[2]!;
  const doc = parseDocument(yaml, { schema: "failsafe", strict: true });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents) || doc.get("id") !== id || doc.get("project") !== project) return;
  const status = doc.get("status", true);
  if (!isScalar(status) || !status.range || (status.value !== "draft" && status.value !== "ready")
      || doc.has("accepted_by") || doc.has("accepted_on")) return;

  const newline = opening.endsWith("\r\n") ? "\r\n" : "\n";
  const identity = JSON.stringify(input.reviewer);
  if (input.outcome === "approve") {
    const [start, end] = status.range;
    const endOfValue = /\r?\n$/.exec(yaml.slice(start, end))?.[0] ?? "";
    const rest = `${yaml.slice(0, start)}done${endOfValue}${yaml.slice(end)}`;
    const accepted = doc.contents.flow && doc.contents.range
      ? rest.slice(0, doc.contents.range[0] + 1) + `accepted_by: ${identity}, accepted_on: "${date}", ` + rest.slice(doc.contents.range[0] + 1)
      : `accepted_by: ${identity}${newline}accepted_on: "${date}"${newline}${rest}`;
    return opening + accepted + source.slice(opening.length + yaml.length);
  }

  const plain = (value: string) => value.replace(/[&<>\\`*_\[\]]/g, (char) => `&#${char.charCodeAt(0)};`);
  const reason = input.reason.split("\n").map((line) => `> ${plain(line.trimEnd())}`.trimEnd());
  const label = input.outcome === "reject" ? "Rejected" : "Rework requested";
  return source + (source.endsWith("\n") ? newline : newline + newline)
    + [`## Review · ${label} · ${date}`, "", `Reviewer: ${plain(input.reviewer)}`, "", ...reason, ""].join(newline);
}

export interface ReviewPatch {
  readonly path: string;
  readonly original: string;
  readonly proposed: string;
  readonly patch: string;
}

export async function prepareReviewPatch(workspace: string, project: string, input: ReviewInput, date: string): Promise<ReviewPatch | undefined> {
  try {
    const [taskProject, id] = input.task.split("/");
    if (taskProject !== project || !id) return;
    const directory = join(await realpath(workspace), "tasks", project);
    if (await realpath(directory) !== directory) return;
    const name = await findTaskFile(directory, id);
    if (!name) return;
    const original = await readTaskFile(join(directory, name));
    if (original === undefined) return;
    const next = proposedTask(original, input, date, project, id);
    if (!next || next === original || Buffer.byteLength(next) > TASK_LIMIT) return;
    const relative = `tasks/${project}/${name}`;
    const patch = createTwoFilesPatch(`a/${relative}`, `b/${relative}`, original, next, "original", "proposed", {
      headerOptions: FILE_HEADERS_ONLY,
      context: 2,
      timeout: 150,
    });
    return patch && Buffer.byteLength(patch) <= PATCH_LIMIT ? { path: relative, original, proposed: next, patch } : undefined;
  } catch {
    return;
  }
}
