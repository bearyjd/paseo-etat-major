import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPlugin } from "../server/plugin.ts";
import { countChangedRecords } from "../server/planning-changes.ts";
import type { Runner } from "../server/runner.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { RoadmapPayload } from "../shared/roadmap-schema.ts";
import { fakeServer } from "./fake-server.ts";

const roadmap = (revisions: Record<string, string | undefined>): RoadmapPayload => RoadmapPayload.parse({
  milestones: [{ id: "p/m1", title: "M", horizon: "now", outcome: "o", target_date: null, task_ids: [], feature_ids: [], revision: revisions.m1 }],
  task_details: [{ id: "p/0001", explicitly_blocked: false, blockers: [], acceptance: [], revision: revisions.t1 }],
  feature_details: [],
  complete: true,
  omitted: {},
});
const A = "aaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbb";

test("counts records whose revision changed, appeared or disappeared", () => {
  assert.equal(countChangedRecords(roadmap({ m1: A, t1: A }), roadmap({ m1: A, t1: A })), 0);
  assert.equal(countChangedRecords(roadmap({ m1: A, t1: A }), roadmap({ m1: B, t1: B })), 2);
  const bigger = roadmap({ m1: A, t1: A });
  bigger.task_details.push({ id: "p/0002", explicitly_blocked: false, blockers: [], acceptance: [], revision: A });
  assert.equal(countChangedRecords(roadmap({ m1: A, t1: A }), bigger), 1);
  assert.equal(countChangedRecords(bigger, roadmap({ m1: A, t1: A })), 1);
});

test("says nothing when an exporter sends no revisions or no roadmap", () => {
  assert.equal(countChangedRecords(roadmap({}), roadmap({})), null);
  assert.equal(countChangedRecords(null, roadmap({ m1: A })), null);
});

test("the changes check re-reads the records but keeps the cached export", async () => {
  const source = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  let revision = A;
  let runs = 0;
  const runner: Runner = {
    exportPlanning: async () => ({ ok: true, data: { ...source, roadmap: roadmap({ m1: revision, t1: A }) }, exportedAt: `2026-12-14T10:00:0${runs++}Z`, version: "0.6.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }),
    exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
  };
  const s = fakeServer({ executable: "/test/etat-major", workspace: "/test/ws", project: source.project });
  createPlugin(s.ctx as never, runner);
  const changes = "etat-major.planning.changes";
  assert.deepEqual(await s.call(changes), { ok: false }, "nothing is cached yet");
  const first = await s.call("etat-major.planning.get");
  assert.deepEqual(await s.call(changes), { ok: true, changed: 0 });
  revision = B;
  assert.deepEqual(await s.call(changes), { ok: true, changed: 1 });
  assert.deepEqual(await s.call("etat-major.planning.get"), first, "the cached export is unchanged");
});
