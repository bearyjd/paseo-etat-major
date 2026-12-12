import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { PATCH_LIMIT } from "./review-contract.ts";
import { HORIZONS } from "./roadmap-schema.ts";

const milestone = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9]{1,32}$/);

export const MilestoneMoveInput = z.object({ milestone, horizon: z.enum(HORIZONS) });
export type MilestoneMoveInput = z.infer<typeof MilestoneMoveInput>;

const MilestoneMoveResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), patch: z.string().max(PATCH_LIMIT) }),
  z.object({ ok: z.literal(false), code: z.enum(["unavailable", "milestone-changed", "no-change"]) }),
]);
export type MilestoneMoveResult = z.infer<typeof MilestoneMoveResult>;

/** Prepares a bounded Git patch that moves one milestone to another horizon. Never writes to the workspace. */
export const milestonePrepareMove = defineRpc({
  name: "etat-major.milestone.prepare-move",
  input: MilestoneMoveInput,
  output: MilestoneMoveResult,
});
