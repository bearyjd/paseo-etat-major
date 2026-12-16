import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { DiscoverPayload } from "./discover-schema.ts";
import { ErrorCode, ExeReason } from "./errors.ts";
import { PlanningPayload } from "./planning-schema.ts";
import { ProjectBriefText } from "./project-brief.ts";
import { ArchitectureEvidence } from "./understand-schema.ts";

export const status = defineRpc({
  name: "etat-major.status.get",
  input: z.object({}),
  output: z.object({
    version: z.string(),
    configured: z.boolean(),
    // Code of the most recent export attempt; null after a success or before any attempt.
    lastError: ErrorCode.nullable(),
    // Present only when lastError is EXE_INVALID and the reason is known.
    lastErrorReason: ExeReason.optional(),
  }),
});

// One UI state per result: data with the time it was exported, or exactly one error code.
const exportResult = <T extends z.ZodType>(data: T) =>
  z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), data, exportedAt: z.string(), version: z.string() }),
    z.object({ ok: z.literal(false), code: ErrorCode, reason: ExeReason.optional() }),
  ]);

export const PlanningResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: PlanningPayload, exportedAt: z.string(), version: z.string(), architectureEvidence: ArchitectureEvidence.optional() }),
  z.object({ ok: z.literal(false), code: ErrorCode, reason: ExeReason.optional() }),
]);
export const DiscoverResult = exportResult(DiscoverPayload);

// Serves the cached export; runs the exporter only when nothing is cached for the current settings.
export const planningGet = defineRpc({ name: "etat-major.planning.get", input: z.object({}), output: PlanningResult });

// The only call that re-runs the exporter over an existing cache entry.
export const planningRefresh = defineRpc({ name: "etat-major.planning.refresh", input: z.object({}), output: PlanningResult });

// Re-reads the records without replacing the cached export and counts how many differ from it. Not ok when it cannot tell.
export const planningChanges = defineRpc({
  name: "etat-major.planning.changes",
  input: z.object({}),
  output: z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), changed: z.number().int().min(0) }), z.object({ ok: z.literal(false) })]),
});

// The Discover view (research and decisions): same cache and refresh rules as planning.
export const discoverGet = defineRpc({ name: "etat-major.discover.get", input: z.object({}), output: DiscoverResult });

export const discoverRefresh = defineRpc({ name: "etat-major.discover.refresh", input: z.object({}), output: DiscoverResult });

// Explicit manual handoff, separate from the Discover export.
export const projectBriefGenerate = defineRpc({
  name: "etat-major.research-brief.generate",
  input: z.object({ revision: z.string().min(1).max(256) }).strict(),
  output: exportResult(ProjectBriefText),
});
