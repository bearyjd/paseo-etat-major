import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { GitHubRepository, PATCH_LIMIT } from "./review-contract.ts";
import { HORIZONS, ScopedId } from "./roadmap-schema.ts";

export const MilestoneMoveInput = z.object({ milestone: ScopedId, horizon: z.enum(HORIZONS) });
export type MilestoneMoveInput = z.infer<typeof MilestoneMoveInput>;

const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const MilestoneMoveResult = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    patch: z.string().max(PATCH_LIMIT),
    draft: z.object({ repository: GitHubRepository, digest: Digest }).optional(),
  }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "milestone-changed", "not-prepared", "no-change", "stale"]) }),
]);
export type MilestoneMoveResult = z.infer<typeof MilestoneMoveResult>;

/** Prepares a bounded Git patch that moves one milestone to another horizon. Never writes to the workspace. */
export const milestonePrepareMove = defineRpc({
  name: "etat-major.milestone.prepare-move",
  input: MilestoneMoveInput,
  output: MilestoneMoveResult,
});

const MilestoneDraftResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), number: z.number().int().positive() }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "milestone-changed", "base-changed", "pr-closed", "github-failed"]) }),
]);
export type MilestoneDraftResult = z.infer<typeof MilestoneDraftResult>;

/** Publishes the previewed milestone patch as a draft pull request. The digest ties it to that exact preview. */
export const milestoneCreateDraft = defineRpc({
  name: "etat-major.milestone.create-draft",
  input: z.object({ move: MilestoneMoveInput, digest: Digest }),
  output: MilestoneDraftResult,
});
