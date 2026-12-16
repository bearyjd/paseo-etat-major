import type { TaskState } from "../shared/planning-schema.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import type { RoadmapVm } from "./roadmap-view-model.ts";

// Pure chart data for the roadmap views. Every string here is already sanitized by buildRoadmapVm.

type Milestone = RoadmapVm["milestones"][number];
export type Segment = "done" | "review" | "active" | "blocked" | "todo";
export const SEGMENTS: readonly Segment[] = ["done", "review", "active", "blocked", "todo"];
export const SEGMENT_LABELS: Record<Segment, string> = {
  done: "done", review: "in review", active: "in progress", blocked: "blocked", todo: "to do",
};

const SEGMENT_OF: Record<TaskState, Segment> = {
  done: "done", review: "review", "in-progress": "active", blocked: "blocked", draft: "todo", ready: "todo", unknown: "todo",
};
const DAY = 86_400_000;

export interface Progress {
  readonly counts: Record<Segment, number>;
  readonly total: number;
  /** Tasks whose lane is unknown are counted as to do; tasks that cannot be found are not counted. */
  readonly unavailable: number;
  readonly summary: string;
}

export function progressOf(milestone: Milestone): Progress {
  const counts: Record<Segment, number> = { done: 0, review: 0, active: 0, blocked: 0, todo: 0 };
  let unavailable = 0;
  for (const task of milestone.tasks) {
    if (task.state === null) unavailable++;
    else counts[task.explicitlyBlocked && task.state !== "done" ? "blocked" : SEGMENT_OF[task.state]]++;
  }
  const total = SEGMENTS.reduce((sum, key) => sum + counts[key], 0);
  const parts = SEGMENTS.filter((key) => counts[key] > 0).map((key) => `${counts[key]} ${SEGMENT_LABELS[key]}`);
  const summary = total === 0 ? "No tasks linked" : parts.join(" · ");
  return { counts, total, unavailable, summary };
}

export interface LaneCard {
  readonly id: string;
  readonly title: string;
  readonly targetDate: string | null;
  readonly progress: Progress;
  readonly checkpoints: number;
}
export interface Lane { readonly horizon: (typeof HORIZONS)[number]; readonly cards: readonly LaneCard[] }

export function buildLanes(roadmap: RoadmapVm): Lane[] {
  return HORIZONS.map((horizon) => ({
    horizon,
    cards: roadmap.milestones.filter((row) => row.horizon === horizon).map((row) => ({
      id: row.id, title: row.title, targetDate: row.targetDate, progress: progressOf(row), checkpoints: row.unverifiedCheckpoints,
    })),
  }));
}

export interface TimelineRow {
  readonly id: string;
  readonly title: string;
  readonly horizon: (typeof HORIZONS)[number];
  readonly targetDate: string;
  /** Bar length from the export date to the target date, as a whole percentage of the axis (2 to 100). */
  readonly percent: number;
  readonly late: boolean;
  readonly when: string;
  readonly progress: Progress;
}
export interface Timeline {
  readonly start: string;
  readonly end: string;
  readonly rows: readonly TimelineRow[];
  readonly undated: readonly { id: string; title: string; horizon: (typeof HORIZONS)[number] }[];
}

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function buildTimeline(roadmap: RoadmapVm, exportedAt: string): Timeline | null {
  const exported = Date.parse(exportedAt);
  if (!Number.isFinite(exported)) return null;
  const today = day(isoDay(exported));
  const dated = roadmap.milestones.filter((row): row is Milestone & { targetDate: string } => row.targetDate !== null);
  const targets = dated.map((row) => day(row.targetDate)).filter(Number.isFinite);
  const start = Math.min(today, ...targets);
  const end = Math.max(today + DAY, ...targets);
  const span = end - start;
  const rows = dated.filter((row) => Number.isFinite(day(row.targetDate))).map((row): TimelineRow => {
    const target = day(row.targetDate);
    const progress = progressOf(row);
    const finished = progress.total > 0 && progress.counts.done === progress.total;
    const late = target < today && !finished;
    const days = Math.round((target - today) / DAY);
    const when = finished ? "All linked tasks done" : days === 0 ? "Due today" : days > 0 ? `${days} day${days === 1 ? "" : "s"} left` : `${-days} day${days === -1 ? "" : "s"} overdue`;
    return {
      id: row.id, title: row.title, horizon: row.horizon, targetDate: row.targetDate,
      percent: Math.max(2, Math.round(((Math.max(target, today) - start) / span) * 100)), late, when, progress,
    };
  }).sort((a, b) => a.targetDate.localeCompare(b.targetDate) || a.id.localeCompare(b.id));
  const undated = roadmap.milestones.filter((row) => row.targetDate === null).map((row) => ({ id: row.id, title: row.title, horizon: row.horizon }));
  return { start: isoDay(start), end: isoDay(end), rows, undated };
}
