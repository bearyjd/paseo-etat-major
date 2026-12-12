import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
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
    "./MilestoneMove.tsx": { MilestoneMove: () => null },
  });
  const props = { styles, roadmap: model(data).roadmap, onOpenTask: (id: string) => opened.push(id) };
  return { render: () => rt.render(MilestoneView, props), opened };
}

test("the real pilot export groups milestones and follows a task with merge evidence but unverified acceptance", () => {
  const view = screen(read("pilot-roadmap.json"));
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
  press(view.render(), "Later");
  assert.ok(texts(view.render()).includes("No milestones are available in this horizon."));
  press(view.render(), "Now");
  press(view.render(), "First public release and trace pilot");
  const lines = texts(view.render());
  assert.ok(lines.includes("Milestone data is incomplete."));
  assert.ok(lines.includes("This task is marked blocked."));
  assert.ok(lines.includes("Dependency paseo-etat-major/0015 · missing"));
});
