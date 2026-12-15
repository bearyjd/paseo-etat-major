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

/** The patch must be bounded and touch exactly the one record file named by the export. */
export function patchTouchesOnly(patch: string, kind: "task" | "feature", project: string, local: string): boolean {
  if (Buffer.byteLength(patch) > PATCH_LIMIT) return false;
  const files = [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)];
  const prefix = `${kind}s/${project}/${local}-`;
  return files.length === 1 && files[0]![1] === files[0]![2] && files[0]![1]!.startsWith(prefix) && files[0]![1]!.endsWith(".md") && !files[0]![1]!.slice(prefix.length).includes("/");
}

/** A roadmap preview may only add milestone and feature files of the configured project. */
export function patchCreatesOnly(patch: string, project: string): boolean {
  const headers = [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)\n(new file mode 100644\n)?/gm)];
  const allowed = [`milestones/${project}/`, `features/${project}/`];
  return headers.length > 0 && headers.every(([, from, to, mode]) => from === to && mode !== undefined &&
    allowed.some((prefix) => from!.startsWith(prefix) && from!.endsWith(".md") && !from!.slice(prefix.length).includes("/")));
}
