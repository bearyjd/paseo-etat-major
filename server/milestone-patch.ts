import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { isScalar } from "yaml";
import type { MilestoneMoveInput } from "../shared/milestone-contract.ts";
import { PATCH_LIMIT } from "../shared/review-contract.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import type { ReviewPatch } from "./review-patch.ts";
import { TASK_LIMIT, readMilestoneSource } from "./task-source.ts";

export type MilestonePatch =
  | ({ readonly kind: "patch" } & ReviewPatch)
  | { readonly kind: "no-change" }
  | { readonly kind: "mismatch" }
  | { readonly kind: "unavailable" };

/** The file must still carry the horizon the export showed; otherwise the export is stale. Rewrites only the `horizon` value in the milestone's frontmatter. Returns a patch; never writes. */
export async function prepareMilestoneMovePatch(workspace: string, project: string, input: MilestoneMoveInput, exported: (typeof HORIZONS)[number]): Promise<MilestonePatch> {
  try {
    const source = await readMilestoneSource(workspace, project, input.milestone);
    if (!source) return { kind: "unavailable" };
    const { original, opening, yaml, doc, path } = source;
    const horizon = doc.get("horizon", true);
    if (!isScalar(horizon) || !horizon.range || !HORIZONS.includes(horizon.value as never)) return { kind: "unavailable" };
    if (horizon.value !== exported) return { kind: "mismatch" };
    if (horizon.value === input.horizon) return { kind: "no-change" };
    const [start, end] = horizon.range;
    const next = opening + `${yaml.slice(0, start)}${input.horizon}${yaml.slice(end)}` + original.slice(opening.length + yaml.length);
    if (Buffer.byteLength(next) > TASK_LIMIT) return { kind: "unavailable" };
    const patch = createTwoFilesPatch(`a/${path}`, `b/${path}`, original, next, "original", "proposed", {
      headerOptions: FILE_HEADERS_ONLY, context: 2, timeout: 150,
    });
    return patch && Buffer.byteLength(patch) <= PATCH_LIMIT ? { kind: "patch", path, original, proposed: next, patch } : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}
