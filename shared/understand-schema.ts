import { z } from "zod";

const Count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Artifact = z.object({
  label: z.enum(["Floorplan", "Trail"]),
  status: z.enum(["present", "missing", "invalid"]),
  freshness: z.enum(["fresh", "stale", "unknown"]),
  revision: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/).nullable(),
  digest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
});

// Project only the fields the inspector displays or uses to match declarations.
export const UnderstandRecording = z.object({
  schema: z.literal("etat-major/understand@1"),
  version: z.literal(1),
  project: z.string().max(128),
  artifacts: z.tuple([Artifact, Artifact]).refine(([floorplan, trail]) => floorplan.label === "Floorplan" && trail.label === "Trail"),
  coverage: z.object({
    inventory: z.enum(["available", "unavailable"]),
    owned: Count,
    unowned: Count,
    tied: Count,
    total: Count,
    unmatchable_paths: Count,
  }).refine((row) => row.owned + row.unowned + row.tied === row.total),
  components: z.array(z.object({
    id: z.string().max(385),
    paths: z.array(z.string().max(256)).max(1000),
    files: Count,
    symbols: Count,
  })).max(500),
  issues: z.array(z.object({ blocking: z.boolean() })).max(200),
  omitted_issues: Count,
});

export const ArchitectureEvidence = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), data: UnderstandRecording }),
  z.object({ status: z.enum(["missing", "invalid", "project-mismatch"]) }),
]);

export type ArchitectureEvidence = z.infer<typeof ArchitectureEvidence>;
