import { test } from "node:test";
import assert from "node:assert/strict";
import { SEGMENTS, buildLanes, buildTimeline, progressOf } from "../client/roadmap-chart-model.ts";
import type { RoadmapVm } from "../client/roadmap-view-model.ts";
import { makeStyles } from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hosts, load, press, texts } from "./ui-harness.ts";

type M = RoadmapVm["milestones"][number];
const task = (state: string | null, explicitlyBlocked = false) => ({ state, explicitlyBlocked }) as unknown as M["tasks"][number];
const milestone = (id: string, horizon: M["horizon"], targetDate: string | null, tasks: M["tasks"], checkpoints: string[] = []): M =>
  ({ id, title: `Title ${id}`, horizon, targetDate, tasks, checkpoints, unverifiedCheckpoints: checkpoints.length, features: [], outcome: "", truncated: false }) as unknown as M;
const roadmap = (milestones: M[]): RoadmapVm => ({ complete: true, milestones });

test("progress counts tasks by lane, treats explicit blocks as blocked and leaves unfindable tasks out", () => {
  const progress = progressOf(milestone("p/m1", "now", null, [
    task("done"), task("done"), task("review"), task("in-progress"), task("ready"), task("draft"), task("unknown"), task("ready", true), task("done", true), task(null),
  ]));
  assert.deepEqual(progress.counts, { done: 3, review: 1, active: 1, blocked: 1, todo: 3 });
  assert.equal(progress.total, 10 - 1);
  assert.equal(progress.unavailable, 1);
  assert.equal(progress.summary, "3 done · 1 in review · 1 in progress · 1 blocked · 3 to do");
  assert.equal(progressOf(milestone("p/m2", "now", null, [])).summary, "No tasks linked");
  assert.equal(SEGMENTS.length, 5);
});

test("lanes group milestones by horizon in Now, Next, Later order", () => {
  const lanes = buildLanes(roadmap([
    milestone("p/m1", "later", null, []), milestone("p/m2", "now", "2026-12-20", [task("done")], ["a", "b"]), milestone("p/m3", "now", null, []),
  ]));
  assert.deepEqual(lanes.map((lane) => [lane.horizon, lane.cards.map((card) => card.id)]), [["now", ["p/m2", "p/m3"]], ["next", []], ["later", ["p/m1"]]]);
  assert.equal(lanes[0]!.cards[0]!.checkpoints, 2);
});

test("the timeline scales target dates against the export date and flags overdue work", () => {
  const timeline = buildTimeline(roadmap([
    milestone("p/m1", "now", "2026-12-20", [task("ready")]),
    milestone("p/m2", "next", "2026-12-30", [task("ready")]),
    milestone("p/m3", "now", "2026-12-01", [task("ready")]),
    milestone("p/m4", "now", "2026-12-02", [task("done")]),
    milestone("p/m5", "later", null, []),
  ]), "2026-12-10T12:00:00Z")!;
  assert.deepEqual([timeline.start, timeline.end], ["2026-12-01", "2026-12-30"]);
  assert.deepEqual(timeline.rows.map((row) => [row.id, row.late, row.when]), [
    ["p/m3", true, "9 days overdue"], ["p/m4", false, "All linked tasks done"], ["p/m1", false, "10 days left"], ["p/m2", false, "20 days left"],
  ]);
  assert.equal(timeline.rows.at(-1)!.percent, 100);
  assert.ok(timeline.rows.every((row) => row.percent >= 2 && row.percent <= 100));
  assert.deepEqual(timeline.undated.map((row) => row.id), ["p/m5"]);
  assert.equal(buildTimeline(roadmap([]), "not a date"), null);
  assert.deepEqual(buildTimeline(roadmap([milestone("p/m1", "now", null, [])]), "2026-12-10T00:00:00Z")!.rows, []);
});

test("the lanes and timeline views show progress text, open the milestone and never rely on colour alone", () => {
  const styles = makeStyles(sentinelTheme, { compact: true });
  const opened: string[] = [];
  const { RoadmapLanes } = load("RoadmapLanes.tsx", { "./roadmap-chart-model.ts": { SEGMENTS } }) as { RoadmapLanes: (props: unknown) => unknown };
  const { RoadmapTimeline } = load("RoadmapTimeline.tsx") as { RoadmapTimeline: (props: unknown) => unknown };
  const data = roadmap([milestone("p/m1", "now", "2026-12-20", [task("done"), task("ready")], ["a"])]);
  const lanes = hosts(RoadmapLanes({ styles, lanes: buildLanes(data), onOpen: (_: string, id: string) => opened.push(id) }));
  const lines = texts(lanes);
  assert.ok(lines.includes("Now (1)") && lines.includes("Next (0)"));
  assert.ok(lines.includes("1 done · 1 to do") && lines.includes("1 unverified checkpoint") && lines.includes("Target 2026-12-20"));
  press(lanes, "Title p/m1");
  assert.deepEqual(opened, ["p/m1"]);
  const timeline = hosts(RoadmapTimeline({ styles, timeline: buildTimeline(data, "2026-12-10T00:00:00Z"), onOpen: (_: string, id: string) => opened.push(id) }));
  assert.ok(texts(timeline).includes("Target 2026-12-20 · 10 days left · Now"));
  assert.ok(texts(hosts(RoadmapTimeline({ styles, timeline: null, onOpen: () => {} }))).some((line) => line.includes("timeline cannot be drawn")));
});
