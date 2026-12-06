import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildPlanningVm } from "../client/view-model.ts";
import { makeStyles } from "../client/styles.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { UnderstandRecording, type ArchitectureEvidence } from "../shared/understand-schema.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts } from "./ui-harness.ts";

const recording = () => PlanningPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
const rows = (data = recording(), architectureEvidence?: ArchitectureEvidence) => buildPlanningVm({ data, architectureEvidence, version: "0.3.0", exportedAt: "2026-12-06T00:00:00Z" }).features[0]!.architecture;
const understand = () => UnderstandRecording.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/pilot-understand.json", import.meta.url), "utf8")));

test("the real export opens a component and shows its paths, provenance and revision limit", () => {
  const rt = hookRuntime();
  const { FeatureArchitecture } = load("FeatureArchitecture.tsx", { react: rt.react });
  const props = { styles: makeStyles(sentinelTheme, { compact: true }), rows: rows() };
  const initial = rt.render(FeatureArchitecture, props);
  assert.ok(!texts(initial).includes("client"));
  press(initial, "Inspect Planning and Discover UI");
  const content = texts(rt.render(FeatureArchitecture, props));
  assert.ok(content.includes("client"));
  assert.ok(content.includes("Summary: ai-generated · unreviewed"));
  assert.ok(content.includes("Source revision unavailable in the Planning export."));
  assert.ok(!texts(rt.render(FeatureArchitecture, { ...props, rows: [] })).includes("client"));
});

test("an unmatched, invalid, ambiguous or foreign component never resolves by label", () => {
  const data = recording();
  const first = data.components[0]!;
  const status = (sample: typeof data) => rows(sample)[0]!.inspection;
  assert.equal(status({ ...data, components: data.components.slice(1) })?.kind, "unavailable");
  assert.deepEqual(status({ ...data, components: [...data.components, first] }), {
    kind: "unavailable", message: "More than one declaration has this component ID.",
  });
  assert.equal(status({ ...data, project: "other" })?.kind, "unavailable");
  for (const state of ["missing", "invalid"]) {
    const sources = data.sources.map((s) => s.label === "Component declarations" ? { ...s, status: state } : s);
    assert.deepEqual(status({ ...data, sources }), {
      kind: "unavailable", message: `Component declarations are ${state}.`,
    });
  }
});

test("the pilot inspector labels recorded coverage and missing symbols, and handles stale or changed declarations", () => {
  const rt = hookRuntime();
  const { FeatureArchitecture } = load("FeatureArchitecture.tsx", { react: rt.react });
  const data = recording();
  const evidence = understand();
  const props = { styles: makeStyles(sentinelTheme, { compact: true }), rows: rows(data, { status: "recorded", data: evidence }) };
  press(rt.render(FeatureArchitecture, props), "Inspect Planning and Discover UI");
  const content = texts(rt.render(FeatureArchitecture, props));
  assert.ok(content.includes("Floorplan · recorded revisions match"));
  assert.ok(content.includes(`Recorded revision: ${evidence.artifacts[0].revision}`));
  assert.ok(content.includes("Trail · missing"));
  assert.ok(content.includes("Recorded inventory: 27 of 71 paths owned"));
  assert.ok(content.includes("Recorded component: 19 files · symbols unavailable"));

  evidence.artifacts[0].freshness = "stale";
  evidence.components[0]!.paths = ["different"];
  const updated = texts(rt.render(FeatureArchitecture, { ...props, rows: rows(data, { status: "recorded", data: evidence }) }));
  assert.ok(updated.includes("Floorplan · recorded revisions differ"));
  assert.ok(updated.includes("Component counts unavailable for this declaration."));
  assert.ok(!updated.includes("Recorded component: 19 files · symbols unavailable"));
  const missing = texts(rt.render(FeatureArchitecture, { ...props, rows: rows(data, { status: "project-mismatch" }) }));
  assert.ok(missing.includes("The Understand recording is for a different project."));
});
