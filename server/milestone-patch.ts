import { applyPatch, createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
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
  | { readonly kind: "stale" }
  | { readonly kind: "rejected" }
  | { readonly kind: "unavailable" };

/** The file must still carry the horizon the export showed; otherwise the export is stale. Rewrites only the `horizon` value in the milestone's frontmatter. Returns a patch; never writes. */
export async function prepareMilestoneMovePatch(workspace: string, project: string, input: MilestoneMoveInput, exported: (typeof HORIZONS)[number]): Promise<MilestonePatch> {
  try {
    // The horizon-only path cannot edit anything else; those edits need an exporter with `milestone propose`.
    if (input.horizon === undefined || input.outcome !== undefined || input.target_date !== undefined || input.checkpoints !== undefined) return { kind: "unavailable" };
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

export type ProposeSet = (set: Record<string, unknown>) => Promise<
  { readonly ok: true; readonly patch: string } | { readonly ok: false; readonly code: "stale" | "unsupported" | "invalid" | "failed" }
>;

/** What the export showed for the milestone, to drop fields the request leaves unchanged. */
export interface ExportedMilestone {
  readonly horizon: (typeof HORIZONS)[number];
  readonly outcome: string;
  readonly target_date: string | null;
  readonly checkpoints: readonly { readonly id: string; readonly title: string; readonly proof: string }[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields that differ from the export; empty means there is nothing to propose. */
export function changedFields(input: MilestoneMoveInput, exported: ExportedMilestone): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  if (input.horizon !== undefined && input.horizon !== exported.horizon) set.horizon = input.horizon;
  if (input.outcome !== undefined && input.outcome !== exported.outcome) set.outcome = input.outcome;
  if (input.target_date !== undefined && input.target_date !== exported.target_date) set.target_date = input.target_date;
  const previous = exported.checkpoints.map(({ id, title, proof }) => ({ id, title, proof }));
  if (input.checkpoints !== undefined && !same(input.checkpoints.map(({ id, title, proof }) => ({ id, title, proof })), previous)) set.checkpoints = input.checkpoints;
  return set;
}

/** Asks État-major for the patch, so the plugin holds no milestone-rewriting logic. `base` is the revision the export showed; a changed record comes back as stale. Reads the file only to rebuild the proposed text for the draft PR; never writes. */
export async function prepareMilestoneProposalPatch(workspace: string, project: string, input: MilestoneMoveInput, exported: ExportedMilestone, propose: ProposeSet): Promise<MilestonePatch> {
  try {
    const set = changedFields(input, exported);
    if (Object.keys(set).length === 0) return { kind: "no-change" };
    const source = await readMilestoneSource(workspace, project, input.milestone);
    if (!source) return { kind: "unavailable" };
    const result = await propose(set);
    if (!result.ok) return result.code === "stale" ? { kind: "stale" } : result.code === "invalid" ? { kind: "rejected" } : { kind: "unavailable" };
    if (Buffer.byteLength(result.patch) > PATCH_LIMIT) return { kind: "unavailable" };
    const { original, path } = source;
    // The patch must touch exactly the file the export named, and nothing else.
    const files = [...result.patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)];
    if (files.length !== 1 || files[0]![1] !== path || files[0]![2] !== path) return { kind: "unavailable" };
    const proposed = applyPatch(original, result.patch);
    if (typeof proposed !== "string" || proposed === original || Buffer.byteLength(proposed) > TASK_LIMIT) return { kind: "unavailable" };
    return { kind: "patch", path, original, proposed, patch: result.patch };
  } catch {
    return { kind: "unavailable" };
  }
}
