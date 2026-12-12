import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { PATCH_LIMIT } from "./review-contract.ts";
import { HORIZONS, ScopedId } from "./roadmap-schema.ts";

export const MilestoneMoveInput = z.object({ milestone: ScopedId, horizon: z.enum(HORIZONS) });
export type MilestoneMoveInput = z.infer<typeof MilestoneMoveInput>;

const MilestoneMoveResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), patch: z.string().max(PATCH_LIMIT) }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "milestone-changed", "not-prepared", "no-change"]) }),
]);
export type MilestoneMoveResult = z.infer<typeof MilestoneMoveResult>;

/** Prepares a bounded Git patch that moves one milestone to another horizon. Never writes to the workspace. */
export const milestonePrepareMove = defineRpc({
  name: "etat-major.milestone.prepare-move",
  input: MilestoneMoveInput,
  output: MilestoneMoveResult,
});
