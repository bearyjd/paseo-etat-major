import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import { SEGMENTS, buildLanes, buildTimeline } from "../client/roadmap-chart-model.ts";
import { makeStyles } from "../client/styles.ts";
import { buildPlanningVm } from "../client/view-model.ts";
import { INDEPENDENT_FORBIDDEN } from "./forbidden.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, texts, type Node } from "./ui-harness.ts";

const read = (name = "netlens-m4.handcrafted.json") => JSON.parse(readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8"));
const roadmapOf = (data: unknown) => {
  const { roadmap } = buildPlanningVm({ data: PlanningPayload.parse(data), exportedAt: new Date().toISOString(), version: "0.7.0" });
  assert.ok(roadmap);
  return roadmap;
};
const compact = makeStyles(sentinelTheme, { compact: true });
const wide = makeStyles(sentinelTheme, { compact: false });

const HEADING = "Acceptance items and checkpoints, for a person to compare";
const MAY_BE_INCOMPLETE = "The export left some data out, so this list may be incomplete.";

function detail(data: unknown, styles = compact): Node[] {
  const rt = hookRuntime();
  const roadmap = roadmapOf(data);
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
  return rt.render(MilestoneView, { styles, roadmap, onOpenTask: () => {}, focus: roadmap.milestones[0]!.id });
}
// The two columns, each as its own tree.
const columns = (tree: Node[], styles = compact) => {
  const row = tree.filter((n) => n.type === "View" && n.props.style === styles.lanes);
  assert.equal(row.length, 1);
  return [row[0]!.props.children].flat().map(hosts);
};

test("the view model carries each item id with its feature, and each checkpoint id with proof type and state", () => {
  const row = roadmapOf(read()).milestones[0]!;
  assert.deepEqual(row.features.map((f) => [f.id, f.items?.map((i) => i.id)]), [["netlens/0092", ["a1", "a2", "a3"]]]);
  assert.deepEqual(row.checkpointCards.map(({ id, proof, state }) => ({ id, proof, state })), [
    { id: "c1", proof: "check", state: "unverified" },
    { id: "c2", proof: "acceptance", state: "unverified" },
  ]);
  assert.equal(row.comparisonIncomplete, false);
});

test("NetLens m4 shows items a1 to a3 of feature 0092 in one column and checkpoints c1 and c2 in the other", () => {
  const tree = detail(read());
  assert.ok(texts(tree).includes(HEADING));
  const [items, checkpoints, ...rest] = columns(tree).map(texts);
  assert.equal(rest.length, 0);
  assert.deepEqual(items!.filter((l) => /^a\d/.test(l)), ["a1", "a2", "a3"].map((id) => `${id} · Feature netlens/0092 · Wi-Fi Analyzer scan freshness`));
  assert.ok(items!.includes("Unverified acceptance item: On a successful refresh, show the new results and their capture time."));
  assert.deepEqual(checkpoints!.filter((l) => /^c\d/.test(l)), ["c1", "c2"]);
  assert.deepEqual(checkpoints!.filter((l) => l.startsWith("Proof type")), ["Proof type: check · State: unverified", "Proof type: acceptance · State: unverified"]);
  assert.ok(!texts(tree).includes(MAY_BE_INCOMPLETE));
});

test("each item and checkpoint text is on screen once", () => {
  const lines = texts(detail(read()));
  assert.equal(lines.filter((l) => l.startsWith("Unverified acceptance item:")).length, 3);
  assert.equal(lines.filter((l) => l.startsWith("Checkpoint, unverified:")).length, 2);
});

test("nothing claims coverage, a match or completion, and no count or percentage is shown", () => {
  // Authored record text may use any word ("Checks cover fresh results"), so it is replaced first.
  const data = read();
  data.roadmap.milestones[0].checkpoints.forEach((c: { title: string }) => { c.title = "T"; });
  data.roadmap.feature_details[0].acceptance.forEach((a: { text: string }) => { a.text = "T"; });
  const proven = structuredClone(data);
  Object.assign(proven.roadmap.milestones[0].checkpoints[0], { state: "proven", proofs: ["pr:7/check:0"] });
  for (const input of [data, proven]) {
    const tree = detail(input);
    const spoken = tree.map((n) => n.props.accessibilityLabel).filter((l) => typeof l === "string") as string[];
    for (const line of [...texts(tree), ...spoken]) {
      assert.doesNotMatch(line, /\b(un)?cover(s|ed|age)?\b|\b(un)?match(es|ed)?\b|\bcompleted?\b|\bproven\b/i);
      assert.doesNotMatch(line, /%|\d+\s*(of|\/)\s*\d+\s|\b\d+ (items?|checkpoints?|acceptance|unverified)\b|\(\d+\)/i);
    }
  }
});

test("a checkpoint with recorded proof keeps its refs and says so in its state", () => {
  const data = read();
  Object.assign(data.roadmap.milestones[0].checkpoints[0], { state: "proven", proofs: ["pr:7/check:0"] });
  const lines = texts(columns(detail(data))[1]!);
  assert.ok(lines.includes("Proof type: check · State: proof recorded"));
  assert.ok(lines.some((l) => l.endsWith("Proof: pr:7/check:0.")));
});

test("omitted, incomplete or unavailable data says the list may be incomplete", () => {
  const changes: Array<(roadmap: ReturnType<typeof read>["roadmap"]) => void> = [
    (r) => { r.complete = false; },
    (r) => { r.complete = false; r.omitted = { acceptance_items: 2 }; },
    (r) => { r.omitted = { references: 1 }; },
    (r) => { r.feature_details = []; },
    (r) => { r.feature_details.push(r.feature_details[0]); },
  ];
  for (const change of changes) {
    const data = read();
    change(data.roadmap);
    assert.ok(texts(detail(data)).includes(MAY_BE_INCOMPLETE), change.toString());
  }
});

test("a feature whose details are missing is named as unavailable, not as having no items", () => {
  const data = read();
  data.roadmap.feature_details = [];
  const lines = texts(columns(detail(data))[0]!);
  assert.ok(lines.includes("The acceptance items of feature netlens/0092 are not available in this export."));
  assert.ok(!lines.some((l) => l.startsWith("No acceptance items")));
});

test("no checkpoints, no acceptance items and no features each get a plain message", () => {
  const data = read();
  data.roadmap.milestones[0].checkpoints = [];
  data.roadmap.feature_details[0].acceptance = [];
  let [items, checkpoints] = columns(detail(data)).map(texts);
  assert.ok(checkpoints!.includes("This export lists no checkpoints for this milestone."));
  assert.ok(items!.includes("This export lists no acceptance items for feature netlens/0092."));
  data.roadmap.milestones[0].feature_ids = [];
  [items] = columns(detail(data)).map(texts);
  assert.ok(items!.includes("This export lists no features for this milestone."));
});

test("the columns stack on a narrow screen and sit side by side on a wide one", () => {
  assert.equal(compact.lanes.flexDirection, "column");
  assert.equal(wide.lanes.flexDirection, "row");
  for (const styles of [compact, wide]) {
    const row = detail(read(), styles).find((n) => n.type === "View" && n.props.style === styles.lanes)!;
    for (const column of [row.props.children].flat() as Node[]) assert.equal(column.props.style, styles.lane);
  }
  // Nothing in the stacked columns has a fixed width that could overflow 360.
  for (const node of columns(detail(read())).flat()) {
    const style = (node.props.style ?? {}) as Record<string, unknown>;
    assert.ok(!("width" in style) && !("minWidth" in style) && !("flex" in style));
  }
});

test("screen readers get headers and one full label per card", () => {
  const tree = detail(read());
  const headers = tree.filter((n) => n.type === "Text" && n.props.accessibilityRole === "header");
  assert.deepEqual(texts(headers), [HEADING, "Acceptance items", "Milestone checkpoints"]);
  const labels = columns(tree).flat().filter((n) => n.props.accessible).map((n) => n.props.accessibilityLabel);
  assert.equal(labels.length, 5);
  assert.equal(labels[0], "Acceptance item a1 of feature netlens/0092, Wi-Fi Analyzer scan freshness. Unverified. On a successful refresh, show the new results and their capture time.");
  assert.equal(labels[4], "Checkpoint c2. Proof type: acceptance. State: unverified. Maintainer verifies refresh feedback and TalkBack announcements on a phone. Needs human acceptance.");
});

test("hostile or empty ids are cleaned, and repeated ids are all shown", () => {
  const data = read();
  const items = data.roadmap.feature_details[0].acceptance;
  items[0].id = "a\u202e1";
  items[1].id = "\u200b";
  items[2].id = "a1";
  data.roadmap.milestones[0].checkpoints[0].id = "<b>c\u20661</b>";
  const tree = detail(data);
  const lines = texts(tree);
  assert.equal(lines.filter((l) => l === "a1 · Feature netlens/0092 · Wi-Fi Analyzer scan freshness").length, 2);
  assert.ok(lines.includes("(no id) · Feature netlens/0092 · Wi-Fi Analyzer scan freshness"));
  assert.ok(lines.includes("<b>c1</b>"));
  for (const line of [...lines, ...tree.map((n) => String(n.props.accessibilityLabel ?? ""))]) assert.doesNotMatch(line, INDEPENDENT_FORBIDDEN);
});

test("exports from older and newer exporters still open the comparison", () => {
  for (const name of ["pilot-roadmap.json", "harbor-0.6.json", "harbor-0.7.json", "harbor-0.7-proven.json"]) {
    assert.ok(texts(detail(read(name))).includes(HEADING), name);
  }
  // v0.3.0 sends no checkpoints at all.
  assert.ok(texts(detail(read("pilot-roadmap.json"))).includes("This export lists no checkpoints for this milestone."));
});

// Two features on one milestone; the second one's Planning title is whatever the caller sets.
const twoFeatures = (secondTitle: string | null) => {
  const data = read();
  data.roadmap.milestones[0].feature_ids.push("netlens/0093");
  data.roadmap.feature_details.push({ id: "netlens/0093", acceptance: [{ id: "b1", text: "Second item.", state: "unverified" }] });
  if (secondTitle !== null) data.features.push({ ...structuredClone(data.features[0]), id: "netlens/0093", title: secondTitle, tasks: [] });
  return data;
};
const FIRST = "netlens/0092 · Wi-Fi Analyzer scan freshness";
// The visible lines and spoken labels of the item rows and feature cards.
const featureText = (tree: Node[]) => ({
  rows: texts(columns(tree)[0]!).filter((l) => /^[ab]\d · /.test(l)),
  cards: texts(tree.filter((n) => n.type === "Text" && n.props.style === compact.text.strong)).filter((l) => l.startsWith("netlens/")),
  spoken: columns(tree)[0]!.filter((n) => n.props.accessible).map((n) => String(n.props.accessibilityLabel)),
});

test("item rows and feature cards both show the feature id and title", () => {
  const { rows, cards } = featureText(detail(twoFeatures("Channel graph")));
  assert.deepEqual(rows, [...["a1", "a2", "a3"].map((id) => `${id} · Feature ${FIRST}`), "b1 · Feature netlens/0093 · Channel graph"]);
  assert.deepEqual(cards, [FIRST, "netlens/0093 · Channel graph"]);
});

test("a missing, empty or id-only title falls back to the id, shown and spoken once", () => {
  for (const secondTitle of [null, "", "\u200b", "netlens/0093"]) {
    const { rows, cards, spoken } = featureText(detail(twoFeatures(secondTitle)));
    assert.equal(rows.at(-1), "b1 · Feature netlens/0093", JSON.stringify(secondTitle));
    assert.deepEqual(cards, [FIRST, "netlens/0093"], JSON.stringify(secondTitle));
    assert.equal(spoken.at(-1), "Acceptance item b1 of feature netlens/0093. Unverified. Second item.", JSON.stringify(secondTitle));
  }
});

test("a spoken item label names the feature id and title once each", () => {
  const { spoken } = featureText(detail(twoFeatures("Channel graph")));
  assert.equal(spoken.at(-1), "Acceptance item b1 of feature netlens/0093, Channel graph. Unverified. Second item.");
});
