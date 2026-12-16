import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import { SEGMENTS, buildLanes, buildTimeline } from "../client/roadmap-chart-model.ts";
import { makeStyles } from "../client/styles.ts";
import { buildPlanningVm } from "../client/view-model.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts } from "./ui-harness.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8"));
const model = (data: unknown) => buildPlanningVm({ data: PlanningPayload.parse(data), exportedAt: new Date().toISOString(), version: "0.3.0" });
const styles = makeStyles(sentinelTheme, { compact: true });

function screen(data: unknown) {
  const rt = hookRuntime();
  const opened: string[] = [];
  const { MilestoneView } = load("MilestoneView.tsx", {
    react: rt.react,
    "../shared/roadmap-schema.ts": { HORIZONS },
    "./controls.tsx": load("controls.tsx"),
    "./MilestoneChange.tsx": { MilestoneChange: () => null },
    "./RecordEdit.tsx": { RecordEdit: () => null },
    "./roadmap-chart-model.ts": { buildLanes, buildTimeline },
    "./RoadmapLanes.tsx": load("RoadmapLanes.tsx", { "./roadmap-chart-model.ts": { SEGMENTS } }),
    "./RoadmapTimeline.tsx": load("RoadmapTimeline.tsx"),
  });
  const props = { styles, roadmap: model(data).roadmap, onOpenTask: (id: string) => opened.push(id) };
  return { render: (roadmap = props.roadmap) => rt.render(MilestoneView, { ...props, roadmap }), opened };
}

test("the real pilot export groups milestones and follows a task with merge evidence but unverified acceptance", () => {
  const view = screen(read("pilot-roadmap.json"));
  press(view.render(), "List");
  let tree = view.render();
  press(tree, "Next");
  assert.ok(texts(view.render()).includes("No milestones in this horizon."));
  press(view.render(), "Now");
  press(view.render(), "First public release and trace pilot");
  tree = view.render();
  assert.ok(texts(tree).some((line) => line.startsWith("Unverified acceptance item:")));
  assert.ok(texts(tree).some((line) => line.includes("Recorded evidence:") && line.includes("Merged")));
  assert.ok(texts(tree).includes("Human acceptance: unverified"));
  assert.equal(texts(tree).filter((line) => line === "Open task paseo-etat-major/0012").length, 1);
  press(tree, "Open task paseo-etat-major/0012");
  assert.deepEqual(view.opened, ["paseo-etat-major/0012"]);
});

test("legacy and malformed milestone data leave Planning tasks usable", () => {
  const legacy = read("harbor.json");
  assert.ok(texts(screen(legacy).render()).some((line) => line.startsWith("Milestone data unavailable.")));
  const malformed = { ...legacy, roadmap: { milestones: "broken" } };
  assert.equal(model(malformed).taskCount, model(legacy).taskCount);
  assert.ok(texts(screen(malformed).render()).includes("The milestone export has an unexpected shape."));
});

test("partial data shows missing blockers and never claims an empty horizon is complete", () => {
  const payload = read("pilot-roadmap.json");
  const detail = payload.roadmap.task_details[0];
  payload.roadmap.complete = false;
  detail.explicitly_blocked = true;
  detail.blockers = [{ id: "paseo-etat-major/0015", status: "missing" }];
  const view = screen(payload);
  press(view.render(), "List");
  press(view.render(), "Later");
  assert.ok(texts(view.render()).includes("No milestones are available in this horizon."));
  press(view.render(), "Now");
  press(view.render(), "First public release and trace pilot");
  const lines = texts(view.render());
  assert.ok(lines.includes("Milestone data is incomplete."));
  assert.ok(lines.includes("This task is marked blocked."));
  assert.ok(lines.includes("Dependency paseo-etat-major/0015 · missing"));
});

test("checkpoints show the proof that would close them and are never claimed done", () => {
  const payload = read("pilot-roadmap.json");
  payload.roadmap.milestones[0].checkpoints = [
    { id: "cp1", title: "Install passes on a clean host", proof: "check", state: "unverified" },
    { id: "cp2", title: "Maintainer accepts the pilot", proof: "acceptance", state: "unverified" },
  ];
  const view = screen(payload);
  press(view.render(), "First public release and trace pilot");
  const lines = texts(view.render());
  assert.ok(lines.includes("Checkpoint, unverified: Install passes on a clean host. Needs a passing check."));
  assert.ok(lines.includes("Checkpoint, unverified: Maintainer accepts the pilot. Needs human acceptance."));
});

test("a proven checkpoint shows its recorded proof refs as plain text, never a percentage or count", () => {
  const payload = read("pilot-roadmap.json");
  payload.roadmap.milestones[0].checkpoints = [
    { id: "cp1", title: "Install passes on a clean host", proof: "check", state: "proven", proofs: ["pr:7/check:0", "<b>pr:8</b>"] },
    { id: "cp2", title: "Maintainer accepts the pilot", proof: "acceptance", state: "unverified", proofs: [] },
    { id: "cp3", title: "Old exporter row", proof: "commit", state: "unverified" },
  ];
  const view = screen(payload);
  const cards = texts(view.render());
  assert.ok(cards.includes("2 unverified checkpoints"));
  press(view.render(), "First public release and trace pilot");
  const lines = texts(view.render());
  assert.ok(lines.includes("Checkpoint, proof recorded: Install passes on a clean host. Proof: pr:7/check:0, <b>pr:8</b>."));
  assert.ok(lines.includes("Checkpoint, unverified: Maintainer accepts the pilot. Needs human acceptance."));
  assert.ok(lines.includes("Checkpoint, unverified: Old exporter row. Needs a commit."));
  assert.ok(!lines.some((line) => /\d+\s*%|proven|\d+ of \d+ checkpoints/.test(line)));
});

test("malformed checkpoint state or proofs are refused", () => {
  const bad = (checkpoint: Record<string, unknown>) => {
    const payload = read("pilot-roadmap.json");
    payload.roadmap.milestones[0].checkpoints = [{ id: "x", title: "t", proof: "check", ...checkpoint }];
    return texts(screen(payload).render()).includes("The milestone export has an unexpected shape.");
  };
  assert.ok(bad({ state: "done" }));
  assert.ok(bad({ state: "proven", proofs: "pr:1" }));
  assert.ok(bad({ state: "proven", proofs: [1] }));
  assert.ok(bad({ state: "proven", proofs: [] }));
  assert.ok(bad({ state: "proven" }));
  assert.ok(bad({ state: "unverified", proofs: ["pr:1"] }));
  assert.ok(bad({ state: "proven", proofs: ["x".repeat(129)] }));
  assert.ok(bad({ state: "proven", proofs: Array.from({ length: 21 }, (_, i) => `pr:${i}`) }));
  assert.ok(bad({ state: "proven", proofs: [""] }));
  assert.ok(bad({ state: "proven", proofs: ["   "] }));
  assert.ok(bad({ state: "proven", proofs: ["\u200b"] }));
  assert.ok(bad({ state: "proven", proofs: ["\u202e"] }));
  assert.ok(bad({ state: "proven", proofs: ["pr:1", "\u200b\u202e"] }));
  assert.ok(!bad({ state: "proven", proofs: ["x".repeat(128)] }));
});

test("an exporter without checkpoints still loads and shows none", () => {
  const view = screen(read("pilot-roadmap.json"));
  press(view.render(), "First public release and trace pilot");
  assert.ok(!texts(view.render()).some((line) => line.startsWith("Checkpoint")));
  const bad = read("pilot-roadmap.json");
  bad.roadmap.milestones[0].checkpoints = [{ id: "x", title: "t", proof: "vibes", state: "unverified" }];
  assert.ok(texts(screen(bad).render()).includes("The milestone export has an unexpected shape."));
});

test("a refresh after a merged move keeps the reviewer on the milestone in its new horizon", () => {
  const before = read("pilot-roadmap.json");
  const after = structuredClone(before);
  after.roadmap.milestones[0].horizon = "next";
  const view = screen(before);
  press(view.render(), "First public release and trace pilot");
  assert.ok(texts(view.render()).includes("Back to milestones"));
  const tree = view.render(model(after).roadmap);
  assert.ok(texts(tree).includes("Back to milestones"), "still on the milestone detail");
  assert.ok(texts(tree).includes("First public release and trace pilot"));
  press(tree, "Back to milestones");
  press(view.render(model(after).roadmap), "List");
  assert.ok(texts(view.render(model(after).roadmap)).includes("First public release and trace pilot"), "the list opens on the new horizon");
});
