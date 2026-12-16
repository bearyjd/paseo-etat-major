import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PlanningPayload, parsePlanningJson } from "../shared/planning-schema.ts";
import { RoadmapPayload } from "../shared/roadmap-schema.ts";
import { parseDiscoverJson } from "../shared/discover-schema.ts";
import { UnderstandRecording } from "../shared/understand-schema.ts";

// Real output of etat-major 0.7.0 (see fixtures/README.md), not edited by hand.
const load = (name: string): string => readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8");

test("0.7.0 planning exports parse, and the roadmap validates strictly", () => {
  for (const f of ["harbor-0.7.json", "harbor-0.7-proven.json"]) {
    const r = parsePlanningJson(load(f));
    assert.equal(r.ok, true, f);
    // PlanningPayload turns an invalid roadmap into null, so check it directly too.
    const roadmap = RoadmapPayload.safeParse(JSON.parse(load(f)).roadmap);
    assert.equal(roadmap.success, true, f);
    if (r.ok) assert.notEqual(r.data.roadmap, null, f);
  }
});

test("a checkpoint linked by a task is exported as proven with its recorded proofs", () => {
  const plain = PlanningPayload.parse(JSON.parse(load("harbor-0.7.json"))).roadmap!;
  assert.ok(plain.milestones[0].checkpoints.every((c) => c.state === "unverified" && c.proofs.length === 0));
  const proven = PlanningPayload.parse(JSON.parse(load("harbor-0.7-proven.json"))).roadmap!;
  assert.deepEqual(
    proven.milestones[0].checkpoints.map((c) => [c.id, c.state, c.proofs]),
    [
      ["c1", "proven", ["pr:14"]],
      ["c2", "proven", ["pr:15/check:1"]],
      ["c3", "proven", ["task:harbor/0008"]],
    ],
  );
});

test("0.7.0 discover and understand exports parse", () => {
  assert.equal(parseDiscoverJson(load("harbor-discover-0.7.json")).ok, true);
  const u = UnderstandRecording.safeParse(JSON.parse(load("harbor-0.7-understand.json")));
  assert.equal(u.success, true);
  if (u.success) assert.equal(u.data.project, "harbor");
});

test("0.7.0 recordings carry no absolute paths", () => {
  for (const f of ["harbor-0.7.json", "harbor-0.7-proven.json", "harbor-discover-0.7.json", "harbor-0.7-understand.json"])
    assert.doesNotMatch(load(f), /(?:^|[^\w])\/(?:home|tmp|Users|srv|opt)\//, f);
});
