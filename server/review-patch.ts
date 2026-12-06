import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { isScalar } from "yaml";
import { PATCH_LIMIT, type ReviewInput } from "../shared/review-contract.ts";
import { TASK_LIMIT, readTaskSource } from "./task-source.ts";

type Source = NonNullable<Awaited<ReturnType<typeof readTaskSource>>>;

function proposedTask(source: Source, input: ReviewInput, date: string) {
  const { original, opening, yaml, doc, mapping } = source;
  const status = doc.get("status", true);
  if (!isScalar(status) || !status.range || (status.value !== "draft" && status.value !== "ready")
      || doc.has("accepted_by") || doc.has("accepted_on")) return;

  const newline = opening.endsWith("\r\n") ? "\r\n" : "\n";
  const identity = JSON.stringify(input.reviewer);
  if (input.outcome === "approve") {
    const [start, end] = status.range;
    const endOfValue = /\r?\n$/.exec(yaml.slice(start, end))?.[0] ?? "";
    const rest = `${yaml.slice(0, start)}done${endOfValue}${yaml.slice(end)}`;
    const accepted = mapping.flow && mapping.range
      ? rest.slice(0, mapping.range[0] + 1) + `accepted_by: ${identity}, accepted_on: "${date}", ` + rest.slice(mapping.range[0] + 1)
      : `accepted_by: ${identity}${newline}accepted_on: "${date}"${newline}${rest}`;
    return opening + accepted + original.slice(opening.length + yaml.length);
  }

  const plain = (value: string) => value.replace(/[&<>\\`*_\[\]]/g, (char) => `&#${char.charCodeAt(0)};`);
  const reason = input.reason.split("\n").map((line) => `> ${plain(line.trimEnd())}`.trimEnd());
  const label = input.outcome === "reject" ? "Rejected" : "Rework requested";
  return original + (original.endsWith("\n") ? newline : newline + newline)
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
    const source = await readTaskSource(workspace, project, input.task);
    if (!source) return;
    const { original, path } = source;
    const next = proposedTask(source, input, date);
    if (!next || next === original || Buffer.byteLength(next) > TASK_LIMIT) return;
    const patch = createTwoFilesPatch(`a/${path}`, `b/${path}`, original, next, "original", "proposed", {
      headerOptions: FILE_HEADERS_ONLY,
      context: 2,
      timeout: 150,
    });
    return patch && Buffer.byteLength(patch) <= PATCH_LIMIT ? { path, original, proposed: next, patch } : undefined;
  } catch {
    return;
  }
}
