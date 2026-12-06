import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildPlanningVm } from "../client/view-model.ts";
import { makeStyles } from "../client/styles.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts } from "./ui-harness.ts";

const recording = () => PlanningPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
const rows = (data = recording()) => buildPlanningVm({ data, version: "0.3.0", exportedAt: "2026-12-06T00:00:00Z" }).features[0]!.architecture;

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
