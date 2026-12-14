import type { RoadmapPayload } from "../shared/roadmap-schema.ts";

type Revisions = ReadonlyMap<string, string | undefined>;

function revisions(roadmap: RoadmapPayload): Revisions {
  const map = new Map<string, string | undefined>();
  for (const m of roadmap.milestones) map.set(`milestone:${m.id}`, m.revision);
  for (const t of roadmap.task_details) map.set(`task:${t.id}`, t.revision);
  for (const f of roadmap.feature_details) map.set(`feature:${f.id}`, f.revision);
  return map;
}

/** How many records differ between two exports: changed, added or removed. Null when the exporter sent no revisions, so nothing can be compared. */
export function countChangedRecords(before: RoadmapPayload | null | undefined, after: RoadmapPayload | null | undefined): number | null {
  if (!before || !after) return null;
  const a = revisions(before);
  const b = revisions(after);
  if (![...a.values(), ...b.values()].some((r) => r !== undefined)) return null;
  let changed = 0;
  for (const [key, revision] of b) if (!a.has(key) || a.get(key) !== revision) changed++;
  for (const key of a.keys()) if (!b.has(key)) changed++;
  return changed;
}
