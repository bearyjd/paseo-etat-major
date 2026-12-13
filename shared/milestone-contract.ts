import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { GitHubRepository, PATCH_LIMIT } from "./review-contract.ts";
import { HORIZONS, PROOFS, ScopedId } from "./roadmap-schema.ts";

export const MilestoneCheckpoint = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
  title: z.string().min(1).max(1000),
  proof: z.enum(PROOFS),
});
export type MilestoneCheckpoint = z.infer<typeof MilestoneCheckpoint>;

/** A bounded change to one milestone. Only the fields that differ are sent; État-major validates them and builds the patch. */
export const MilestoneMoveInput = z.object({
  milestone: ScopedId,
  horizon: z.enum(HORIZONS).optional(),
  outcome: z.string().min(1).max(1000).optional(),
  // null removes the target date.
  target_date: z.iso.date().nullable().optional(),
  checkpoints: z.array(MilestoneCheckpoint).max(20).optional(),
}).refine((input) => Object.keys(input).some((key) => key !== "milestone" && (input as Record<string, unknown>)[key] !== undefined), "Nothing to change");
export type MilestoneMoveInput = z.infer<typeof MilestoneMoveInput>;

const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const MilestoneMoveResult = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    patch: z.string().max(PATCH_LIMIT),
    draft: z.object({ repository: GitHubRepository, digest: Digest }).optional(),
  }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "milestone-changed", "not-prepared", "no-change", "stale", "rejected"]) }),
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
