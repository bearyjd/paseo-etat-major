import { PATCH_LIMIT } from "../shared/review-contract.ts";
import type { RecordChangeInput } from "../shared/record-contract.ts";
import type { RoadmapPayload } from "../shared/roadmap-schema.ts";

type TaskRow = RoadmapPayload["task_details"][number];
type FeatureRow = RoadmapPayload["feature_details"][number];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields that differ from the export, with dependencies as IDs inside the project. Undefined when a dependency names another project. */
export function changedRecordFields(input: RecordChangeInput, row: TaskRow | FeatureRow, project: string): Record<string, unknown> | undefined {
  const set: Record<string, unknown> = {};
  if (input.acceptance !== undefined) {
    const before = input.kind === "task" ? (row as TaskRow).acceptance : (row as FeatureRow).acceptance.map(({ id, text }) => ({ id, text }));
    if (!same(input.acceptance, before)) set.acceptance = input.acceptance;
  }
  if (input.kind === "task" && input.depends_on !== undefined) {
    const prefix = `${project}/`;
    if (input.depends_on.some((id) => !id.startsWith(prefix))) return undefined;
    const wanted = input.depends_on.map((id) => id.slice(prefix.length));
    const before = ((row as TaskRow).depends_on ?? []).map((id) => id.slice(prefix.length));
    if (!same(wanted, before)) set.depends_on = wanted;
  }
  return set;
}

/**
 * The patch must modify, in place, exactly the one record file named by the export. The file path is read whole from the
 * `diff --git` line (`a/<path> b/<path>`, so a path with spaces needs no splitting) and the entire patch is then checked
 * by `patchModifiesOnly`, which refuses extended git headers, extra sections and mismatched hunks.
 */
export function patchTouchesOnly(patch: string, kind: "task" | "feature", project: string, local: string): boolean {
  const first = patch.slice(0, patch.indexOf("\n"));
  const lead = "diff --git a/";
  if (!first.startsWith(lead) || (first.length - lead.length - 3) % 2 !== 0) return false;
  const path = first.slice(lead.length, lead.length + (first.length - lead.length - 3) / 2);
  const prefix = `${kind}s/${project}/${local}-`;
  if (!path.startsWith(prefix) || !path.endsWith(".md") || path.slice(prefix.length).includes("/")) return false;
  return patchModifiesOnly(patch, path);
}

const RECORD_PATH = /^(?:milestones|features)\/([^/]+)\/[A-Za-z0-9_-]+\.md$/;

/**
 * A roadmap preview may only add milestone and feature files of the configured project. The whole patch is read line by
 * line, because `git apply` also honours sections without a `diff --git` header and quoted or spaced paths.
 */
export function patchCreatesOnly(patch: string, project: string): boolean {
  const lines = patch.split("\n");
  if (lines.pop() !== "") return false;
  const seen = new Set<string>();
  let at = 0;
  while (at < lines.length) {
    const header = /^diff --git a\/(\S+) b\/(\S+)$/.exec(lines[at]!);
    const path = header?.[1];
    if (!path || header[2] !== path || seen.has(path) || RECORD_PATH.exec(path)?.[1] !== project) return false;
    if (lines[at + 1] !== "new file mode 100644" || lines[at + 2] !== "--- /dev/null" || lines[at + 3] !== `+++ b/${path}`) return false;
    const hunk = /^@@ -0,0 \+1(?:,([1-9]\d{0,5}))? @@$/.exec(lines[at + 4] ?? "");
    if (!hunk) return false;
    const size = Number(hunk[1] ?? 1);
    const body = lines.slice(at + 5, at + 5 + size);
    if (body.length !== size || !body.every((line) => line.startsWith("+"))) return false;
    seen.add(path);
    at += 5 + size;
  }
  return seen.size > 0;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/;
const INDEX = /^index [0-9a-f]{7,64}\.\.[0-9a-f]{7,64}(?: 100644)?$/;

/**
 * The patch must modify exactly `path` in place: `diff --git`, an optional plain `index` line, `---`, `+++` and hunks
 * whose line counts add up, and nothing else. Extended headers (modes, renames, deletions, symlinks) and any trailing
 * section are refused. The path is compared whole, so a path containing spaces needs no parsing.
 */
export function patchModifiesOnly(patch: string, path: string): boolean {
  if (Buffer.byteLength(patch) > PATCH_LIMIT) return false;
  const lines = patch.split("\n");
  if (lines.pop() !== "" || lines.length < 5) return false;
  let at = 0;
  if (lines[at++] !== `diff --git a/${path} b/${path}`) return false;
  if (INDEX.test(lines[at]!)) at += 1;
  // Git appends a tab to the file headers of paths containing spaces.
  if (lines[at]!.replace(/\t$/, "") !== `--- a/${path}` || lines[at + 1]?.replace(/\t$/, "") !== `+++ b/${path}`) return false;
  at += 2;
  let hunks = 0;
  while (at < lines.length) {
    const hunk = HUNK.exec(lines[at++]!);
    if (!hunk) return false;
    let old = Number(hunk[2] ?? 1), added = Number(hunk[4] ?? 1);
    while (old > 0 || added > 0) {
      const line = lines[at++];
      if (line === undefined) return false;
      if (line.startsWith(" ")) { old -= 1; added -= 1; }
      else if (line.startsWith("-")) old -= 1;
      else if (line.startsWith("+")) added -= 1;
      else return false;
      if (old < 0 || added < 0) return false;
    }
    if (lines[at]?.startsWith("\\")) at += 1;
    hunks += 1;
  }
  return hunks > 0;
}
