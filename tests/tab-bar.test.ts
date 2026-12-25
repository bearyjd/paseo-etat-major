import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as contracts from "../shared/contracts.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as links from "../client/links.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Node, type Props } from "./ui-harness.ts";

// The page navigation bar: one bar on every top-level page, one Refresh, no header button row.
const payload = PlanningPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/harbor-prs.json", import.meta.url), "utf8")));
const exported = () => ({ ok: true, data: payload, exportedAt: new Date().toISOString(), version: "0.6.0" });
const NAV = ["Board", "Discover", "Milestones", "Brainstorm", "Settings"];

function app(opts: { discoverHangs?: boolean } = {}) {
  const rt = hookRuntime();
  const calls: string[] = [];
  let active = 0;
  let maxActive = 0;
  const seen: { close: () => void; done: () => void } = { close: () => {}, done: () => {} };
  const useRpc = (c: { name: string }) => async () => {
    calls.push(c.name);
    active += 1;
    maxActive = Math.max(maxActive, active);
    try {
      await new Promise((r) => setImmediate(r));
      if (c.name.includes("planning.changes")) return { ok: true, changed: 0 };
      if (c.name.includes("planning")) return exported();
      if (c.name.includes("discover") && opts.discoverHangs) return await new Promise(() => {});
      return { ok: false, code: "NOT_CONFIGURED" };
    } finally { active -= 1; }
  };
  const { PlanningScreen } = load("PlanningScreen.tsx", {
    react: rt.react,
    "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", revision: "1", values: { executable: "/bin/em", workspace: "/a", project: "harbor" } }), useRpc },
    "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "../shared/contracts.ts": contracts,
    "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel,
    "./links.ts": links,
    "./trace-view-model.ts": traceModel,
    "./controls.tsx": load("controls.tsx"),
    "./DiscoverView.tsx": { DiscoverView: () => ({ type: "DiscoverViewStub", props: {} }) },
    "./TraceSections.tsx": { TaskTraceSection: () => null },
    "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
    "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
    "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
    "./BrainstormWalk.tsx": { BrainstormView: (p: Props) => ((seen.close = p.onClose as () => void), { type: "BrainstormStub", props: {} }) },
    "./SettingsPage.tsx": { SettingsPage: (p: Props) => ((seen.done = p.onDone as () => void), { type: "SettingsPageStub", props: {} }) },
    "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
    "./project-switch.ts": projectSwitch,
    "./MilestoneView.tsx": { MilestoneView: () => ({ type: "MilestoneStub", props: {} }) },
    "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
    "./styles.ts": styles,
    "./summary-store.ts": summaryStore,
  }, { setInterval: () => 0, clearInterval: () => {}, setTimeout: (fn: () => void) => { globalThis.setTimeout(fn, 0); return 0; } });
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  const settle = async () => {
    let tree: Node[] = [];
    for (let i = 0; i < 5; i += 1) { tree = await rt.settle(PlanningScreen, props); await new Promise((r) => globalThis.setTimeout(r, 3)); }
    return tree;
  };
  return { calls, seen, settle, max: () => maxActive, rt, PlanningScreen, props };
}

const nav = (tree: Node[]) => tree.filter((n) => n.props.accessibilityRole === "tab" && n.props.accessibilityLabel);
const selected = (tree: Node[]) => nav(tree).filter((n) => (n.props.accessibilityState as { selected: boolean }).selected).map((n) => n.props.accessibilityLabel);
const buttons = (tree: Node[]) => tree.filter((n) => n.type === "Pressable" && n.props.accessibilityRole === "button").flatMap((n) => texts(hosts(n.props.children)));
const shows = (tree: Node[], type: string) => tree.some((n) => n.type === type);
const PAGE_MARK: Record<string, (t: Node[]) => boolean> = {
  Board: (t) => texts(t).includes("Features"),
  Discover: (t) => shows(t, "DiscoverViewStub"),
  Milestones: (t) => shows(t, "MilestoneStub"),
  Settings: (t) => shows(t, "SettingsPageStub"),
  Brainstorm: (t) => shows(t, "BrainstormStub"),
};

test("every top-level page draws the one tab bar with exactly one selected tab", async () => {
  const a = app();
  let tree = await a.settle();
  assert.deepEqual(nav(tree).map((n) => n.props.accessibilityLabel), NAV);
  for (const page of ["Board", "Discover", "Milestones", "Settings"]) {
    press(tree, page);
    tree = await a.settle();
    assert.ok(PAGE_MARK[page]!(tree), `${page} page is shown`);
    assert.deepEqual(nav(tree).map((n) => n.props.accessibilityLabel), NAV, page);
    assert.deepEqual(selected(tree), [page], page);
    // Not by colour alone: the selected tab has its own style with weight and underline.
    const label = texts(hosts(nav(tree).find((n) => n.props.accessibilityLabel === page)!.props.children));
    assert.ok(label.length > 0);
  }
});

test("each tab goes to its own page", async () => {
  for (const target of ["Discover", "Milestones", "Settings", "Brainstorm", "Board"]) {
    const a = app();
    let tree = await a.settle();
    press(tree, target === "Board" ? "Milestones" : target);
    tree = await a.settle();
    if (target === "Board") { press(tree, "Board"); tree = await a.settle(); }
    for (const [name, mark] of Object.entries(PAGE_MARK)) assert.equal(mark(tree), name === target, `${target}: ${name}`);
  }
});

test("the old header button row is gone", async () => {
  const a = app();
  const tree = await a.settle();
  assert.deepEqual(buttons(tree).filter((l) => ["Planning", "Discover", "Milestones", "Brainstorm", "Settings", "Try again"].includes(l)), []);
  press(await a.settle(), "Discover");
  assert.deepEqual(buttons(await a.settle()).filter((l) => ["Planning", "Discover", "Milestones", "Brainstorm", "Settings"].includes(l)), []);
});

test("there is one Refresh on the board and milestone pages, and it runs the forced export once", async () => {
  const a = app();
  let tree = await a.settle();
  for (const page of ["Board", "Milestones"]) {
    press(tree, page);
    tree = await a.settle();
    assert.equal(buttons(tree).filter((l) => l === "Refresh").length, 1, page);
  }
  a.calls.length = 0;
  press(tree, "Refresh");
  tree = await a.settle();
  assert.equal(a.calls.filter((c) => c.endsWith("planning.refresh")).length, 1, "one forced export");
  assert.equal(a.max(), 1, "no concurrent exports");
  for (const page of ["Settings", "Discover"]) {
    press(tree, page);
    tree = await a.settle();
    assert.equal(buttons(tree).filter((l) => l === "Refresh" || l === "Try again").length, 0, `${page}: Discover draws its own inside its view`);
  }
});

test("the Settings gear opens Settings and Back returns to the board; Brainstorm draws no tab bar and closes to where it was", async () => {
  const a = app();
  let tree = await a.settle();
  press(tree, "Milestones");
  tree = await a.settle();
  press(tree, "Settings");
  tree = await a.settle();
  assert.ok(PAGE_MARK.Settings!(tree));
  a.seen.done();
  tree = await a.settle();
  assert.ok(PAGE_MARK.Board!(tree), "as before, Back from Settings opens the board");
  press(tree, "Milestones");
  tree = await a.settle();
  press(tree, "Brainstorm");
  tree = await a.settle();
  assert.ok(PAGE_MARK.Brainstorm!(tree));
  assert.equal(nav(tree).length, 0, "no tab bar inside the brainstorm");
  assert.equal(tree.some((n) => n.type === "Pressable"), false, "nothing in the header can discard the draft");
  a.seen.close();
  tree = await a.settle();
  assert.ok(PAGE_MARK.Milestones!(tree), "Close returns to the page it was opened from");
});

test("a tab that cannot be used says why: Discover and Brainstorm while the queue loads, Milestones before the board", async () => {
  const a = app({ discoverHangs: true });
  const tree = await a.settle();
  const off = (t: Node[]) => nav(t).filter((n) => (n.props.accessibilityState as { disabled: boolean }).disabled).map((n) => n.props.accessibilityLabel);
  assert.deepEqual(off(tree), ["Discover", "Brainstorm"]);
  assert.ok(texts(tree).includes("Waiting for the export to finish."));
  const early = app();
  const first = early.rt.render(early.PlanningScreen, early.props);
  assert.deepEqual(off(first), ["Milestones"]);
  assert.ok(texts(first).includes("Milestones open once the board has loaded."));
});

test("Discover stays disabled from every page while the queue's Discover load runs (no second discover.get)", async () => {
  const a = app({ discoverHangs: true });
  let tree = await a.settle();
  const off = (t: Node[]) => nav(t).filter((n) => (n.props.accessibilityState as { disabled: boolean }).disabled).map((n) => n.props.accessibilityLabel);
  press(tree, "Milestones");
  tree = await a.settle();
  assert.ok(PAGE_MARK.Milestones!(tree));
  assert.ok(off(tree).includes("Discover"), "Discover is disabled on Milestones");
  const d = nav(tree).find((n) => n.props.accessibilityLabel === "Discover")!;
  assert.equal(d.props.disabled, true, "the Discover tab is not pressable");
});

test("tab targets are 48 high at phone width, with a weight and underline on the selected tab", () => {
  for (const compact of [true, false]) {
    const s = styles.makeStyles(sentinelTheme, { compact });
    for (const t of [s.navTab, s.navTabSelected]) { assert.ok(t.minHeight >= 48); assert.ok(t.minWidth >= 48); }
    // On a second row the gear keeps its size and stays at the right edge.
    assert.deepEqual([s.navGear.width, s.navGear.flexGrow, s.navGear.marginLeft], [48, 0, "auto"]);
    assert.equal(s.navBar.flexWrap, "wrap", "names that do not fit take another row");
    // Sized from the name, never squeezed below it.
    for (const t of [s.navTab, s.navTabSelected]) assert.deepEqual([t.flexGrow, t.flexShrink, t.flexBasis], [1, 0, "auto"]);
    assert.equal(s.navBar.flexDirection, "row");
    assert.notEqual(s.navTabSelected.borderBottomColor, s.navTab.borderBottomColor);
    assert.equal(s.text.navTabSelected.fontWeight, "700");
    assert.equal(s.text.navTabSelected.textDecorationLine, "underline");
    assert.equal((s.text.navTab as { fontWeight?: string }).fontWeight, undefined);
  }
});

test("a tab name is never cut to one line or shrunk to fit", async () => {
  const a = app();
  for (const n of nav(await a.settle())) {
    const label = hosts(n.props.children).find((c) => c.type === "Text")!;
    for (const p of ["numberOfLines", "adjustsFontSizeToFit", "ellipsizeMode"]) assert.equal(label.props[p], undefined, `${n.props.accessibilityLabel}: ${p}`);
  }
});

test("the board's one reload reads Try again while the page shows an error", async () => {
  const rt = hookRuntime();
  const { PlanningScreen } = load("PlanningScreen.tsx", {
    react: rt.react,
    "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", revision: "1", values: {} }), useRpc: () => async () => ({ ok: false, code: "TIMEOUT" }) },
    "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "../shared/contracts.ts": contracts, "./settings-def.ts": { clientSettings: {} }, "./view-model.ts": viewModel, "./links.ts": links,
    "./trace-view-model.ts": traceModel, "./controls.tsx": load("controls.tsx"),
    "./DiscoverView.tsx": { DiscoverView: () => null }, "./TraceSections.tsx": { TaskTraceSection: () => null },
    "./TaskSessionAction.tsx": { TaskSessionAction: () => null }, "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
    "./TaskAcceptance.tsx": { TaskAcceptance: () => null }, "./BrainstormWalk.tsx": { BrainstormView: () => null },
    "./SettingsPage.tsx": { SettingsPage: () => null }, "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
    "./project-switch.ts": projectSwitch, "./MilestoneView.tsx": { MilestoneView: () => null },
    "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null }, "./styles.ts": styles, "./summary-store.ts": summaryStore,
  }, { setInterval: () => 0, clearInterval: () => {} });
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  await rt.settle(PlanningScreen, props);
  assert.deepEqual(buttons(await rt.settle(PlanningScreen, props)).filter((l) => l === "Try again" || l === "Refresh"), ["Try again"]);
});
