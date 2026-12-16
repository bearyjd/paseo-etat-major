import { z } from "zod";
import { sanitizeText } from "./sanitize.ts";

export const HORIZONS = ["now", "next", "later"] as const;
export const PROOFS = ["commit", "pr", "check", "release", "acceptance"] as const;
export const ScopedId = z.string().max(128).regex(/^[a-z0-9][a-z0-9_-]*\/[a-z0-9]+$/);
const Count = z.number().int().nonnegative();

export const RoadmapPayload = z.object({
  milestones: z.array(z.object({
    id: ScopedId,
    title: z.string(),
    horizon: z.enum(HORIZONS),
    outcome: z.string(),
    target_date: z.iso.date().nullable(),
    task_ids: z.array(ScopedId).max(20),
    feature_ids: z.array(ScopedId).max(20),
    // Digest of the milestone record; sent back as `base` so a changed record is refused as stale. Absent from older exporters.
    revision: z.string().regex(/^[0-9a-f]{16}$/).optional(),
    // Absent from exporters before checkpoints. A checkpoint names the proof that would close it.
    // `proofs` (exporter 0.6.3 or newer) holds the recorded proof refs and is empty unless the checkpoint is proven; older exporters omit it and only ever send `unverified`.
    checkpoints: z.array(z.object({
      id: z.string(), title: z.string(), proof: z.enum(PROOFS), state: z.enum(["unverified", "proven"]),
      proofs: z.array(z.string().max(128).refine((ref) => sanitizeText(ref, 128).trim().length > 0, "a proof ref must have visible content")).max(20).default([]),
    }).refine((c) => (c.state === "proven") === (c.proofs.length > 0), "proofs must be present exactly when proven")).max(20).default([]),
  })).max(100),
  task_details: z.array(z.object({
    id: ScopedId,
    explicitly_blocked: z.boolean(),
    blockers: z.array(z.object({ id: ScopedId, status: z.enum(["open", "missing", "unavailable"]) })).max(20),
    acceptance: z.array(z.string()).max(20),
    // Declared dependencies and a digest of the task record. Absent from exporters before 0.6.0.
    depends_on: z.array(ScopedId).max(20).optional(),
    revision: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  })).max(100),
  feature_details: z.array(z.object({
    id: ScopedId,
    acceptance: z.array(z.object({ id: z.string(), text: z.string(), state: z.literal("unverified") })).max(20),
    revision: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  })).max(100),
  complete: z.boolean(),
  omitted: z.object({
    milestones: Count.optional(), task_details: Count.optional(), feature_details: Count.optional(),
    references: Count.optional(), acceptance_items: Count.optional(),
  }),
});

export type RoadmapPayload = z.infer<typeof RoadmapPayload>;
