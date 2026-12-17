import { test } from "node:test";
import assert from "node:assert/strict";
import * as contracts from "../shared/contracts.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as links from "../client/links.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import { TYPE_LABELS } from "../client/decision-queue.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Node, type Props } from "./ui-harness.ts";

const P = "netlens";
const RUNGS = ["generated", "committed", "tested", "reviewed", "merged", "shipped", "accepted"];
const SETTINGS_SOURCES = (missing: number) => ["a", "b", "c", "d", "e", "f"].map((label, i) => ({ label, status: i < missing ? "missing" : "recorded" }));

interface TaskIn { n: string; state: string; title?: string; refs?: Record<string, string[]> }
const task = ({ n, state, title, refs = {} }: TaskIn) => ({
  id: n.includes("/") ? n : `${P}/${n}`, title: title ?? `Task ${n}`, state,
  evidence: Object.fromEntries(RUNGS.map((k) => [k, refs[k] ?? "unverified"])),
});
function exportOf(tasks: object[], missing = 0, extra: object = {}) {
  const data = PlanningPayload.parse({
    schema: "etat-major/planning@1", version: 1, project: P, features: [], components: [], tasks, sources: SETTINGS_SOURCES(missing), issues: [], ...extra,
  });
  return { ok: true, data, exportedAt: new Date().toISOString(), version: "0.7.0" };
}
const review = (count: number): TaskIn[] => Array.from({ length: count }, (_, i) => ({ n: String(i + 1).padStart(4, "0"), state: "review" }));

function screen(answer: () => unknown, extra: Record<string, unknown> = {}) {
  const rt = hookRuntime();
  const seen: { trace: Props | null } = { trace: null };
  const modules = {
    react: rt.react,
    "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", revision: "1" }), useRpc: () => async () => answer() },
    "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "../shared/contracts.ts": contracts,
    "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel,
    "./links.ts": links,
    "./trace-view-model.ts": traceModel,
    "./controls.tsx": load("controls.tsx"),
    "./DiscoverView.tsx": { DiscoverView: () => ({ type: "DiscoverViewStub", props: {} }) },
    "./TraceSections.tsx": { TaskTraceSection: (p: Props) => ((seen.trace = p), { type: "TraceStub", props: {} }) },
    "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
    "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
    "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
    "./BrainstormWalk.tsx": { BrainstormView: () => null },
    "./SettingsPage.tsx": { SettingsPage: () => ({ type: "SettingsPageStub", props: {} }) },
    "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
    "./project-switch.ts": projectSwitch,
    "./MilestoneView.tsx": { MilestoneView: () => null },
    "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
    "./styles.ts": styles,
    "./summary-store.ts": summaryStore,
    ...extra,
  };
  const { PlanningScreen } = load("PlanningScreen.tsx", modules, { setInterval: () => 0, clearInterval: () => {} });
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  return { seen, settle: () => rt.settle(PlanningScreen, props) };
}

const LABELS = Object.values(TYPE_LABELS);
// A card row is a pressable that carries a type chip; lane rows never do.
const cardRows = (tree: Node[]) => tree.filter((n) => n.type === "Pressable" && texts(hosts(n.props.children)).some((t) => LABELS.includes(t)));
const rowTitle = (row: Node) => { const t = texts(hosts(row.props.children)); return t[t.length - 2]!; };
const titles = (tree: Node[]) => cardRows(tree).map(rowTitle);
const tabs = (tree: Node[]) => tree.filter((n) => n.props.accessibilityRole === "tab");
const selectedTab = (tree: Node[]) => texts(hosts(tabs(tree).find((t) => (t.props.accessibilityState as { selected: boolean }).selected)!.props.children))[0]!;
const pressRow = (tree: Node[], title: string) => (cardRows(tree).find((r) => rowTitle(r) === title)!.props.onPress as () => void)();

test("the card renders above the lanes with its count and the export age", async () => {
  const tree = await screen(() => exportOf(review(2).map(task))).settle();
  const all = texts(tree);
  assert.ok(all.includes("Needs you (2)"));
  assert.ok(all.some((t) => t === "checked just now"));
  assert.ok(tree.findIndex((n) => n.type === "Text" && texts([n])[0] === "Needs you (2)") < tree.findIndex((n) => n.props.accessibilityRole === "tablist"));
  assert.ok(tree.findIndex((n) => n.type === "Text" && texts([n])[0] === "Needs you (2)") > tree.findIndex((n) => n.type === "Text" && texts([n])[0]!.startsWith("Exported ")));
  const row = cardRows(tree)[0]!;
  const lines = texts(hosts(row.props.children));
  assert.match(lines[0]!, /^In review\. 7 of 7 evidence items unverified/);
  assert.equal(lines[1], "Task 0001");
  assert.equal(lines[2], "In review", "reason first, title second, type chip last");
  assert.equal(row.props.accessibilityRole, "button");
  assert.ok((row.props.style as { minHeight: number }).minHeight >= 48);
});

test("the first five rows show and Show all expands in place, in the module's order", async () => {
  const s = screen(() => exportOf(review(7).map(task)));
  let tree = await s.settle();
  assert.deepEqual(titles(tree), ["Task 0001", "Task 0002", "Task 0003", "Task 0004", "Task 0005"]);
  assert.ok(texts(tree).includes("Needs you (7)"));
  press(tree, "Show all 7");
  tree = await s.settle();
  assert.deepEqual(titles(tree), ["Task 0001", "Task 0002", "Task 0003", "Task 0004", "Task 0005", "Task 0006", "Task 0007"]);
  assert.ok(!texts(tree).includes("Show all 7"));
  const few = await screen(() => exportOf(review(3).map(task))).settle();
  assert.ok(!texts(few).some((t) => t.startsWith("Show all")));
});

test("tapping a task row opens that task, by link and by key when the id is not unique", async () => {
  const a = screen(() => exportOf(review(3).map(task)));
  let tree = await a.settle();
  pressRow(tree, "Task 0002");
  tree = await a.settle();
  assert.ok(texts(tree).includes("Back to list"));
  assert.equal((a.seen.trace!.task as { id: string }).id, `${P}/0002`);

  const dup = [{ n: "0001", state: "review", title: "First twin" }, { n: "0001", state: "review", title: "Second twin" }, { n: "0002", state: "review" }].map(task);
  const b = screen(() => exportOf(dup));
  tree = await b.settle();
  pressRow(tree, "Second twin");
  tree = await b.settle();
  assert.ok(texts(tree).includes("Back to list"));
  assert.equal((b.seen.trace!.task as { title: string }).title, "Second twin");
});

test("a merged task that is not accepted opens like any task, and says so", async () => {
  const merged = task({ n: "0009", state: "done", refs: { merged: ["PR #9"] } });
  const s = screen(() => exportOf([merged]));
  let tree = await s.settle();
  assert.ok(texts(hosts(cardRows(tree)[0]!.props.children)).includes("Merged, not accepted"));
  pressRow(tree, "Task 0009");
  tree = await s.settle();
  assert.equal((s.seen.trace!.task as { id: string }).id, `${P}/0009`);
});

test("a records-error row opens nothing; a tap only shows its message in full", async () => {
  const bad = { path: "tasks/0001.md", severity: "error", message: "x".repeat(30) + " is broken", blocking: true, field: null };
  const s = screen(() => exportOf([task({ n: "0001", state: "draft" })], 0, { issues: [bad] }));
  let tree = await s.settle();
  const row = cardRows(tree)[0]!;
  assert.ok(texts(hosts(row.props.children))[0]!.startsWith("Records need fixing: "));
  (row.props.onPress as () => void)();
  tree = await s.settle();
  assert.ok(!texts(tree).includes("Back to list"));
  assert.equal(s.seen.trace, null);
});

test("empty with sources missing is a warning card with Open Settings, never the calm text", async () => {
  const s = screen(() => exportOf([task({ n: "0001", state: "draft" })], 6));
  let tree = await s.settle();
  const all = texts(tree);
  assert.ok(all.includes("6 evidence sources are not connected, so missing proof is not checked."));
  assert.ok(!all.includes("Nothing needs a decision right now."));
  const warning = tree.find((n) => JSON.stringify(n.props.style) === JSON.stringify(styles.makeStyles(sentinelTheme, { compact: true }).cardWarning) && texts(hosts(n.props.children)).includes("Needs you (0)"));
  assert.ok(warning, "drawn as the warning card");
  press(tree, "Open Settings");
  tree = await s.settle();
  assert.ok(tree.some((n) => n.type === "SettingsPageStub"));
});

test("empty with every source connected says nothing needs a decision, with the age", async () => {
  const tree = await screen(() => exportOf([task({ n: "0001", state: "draft" })], 0)).settle();
  const all = texts(tree);
  assert.ok(all.includes("Nothing needs a decision right now."));
  assert.ok(all.includes("checked just now"));
  assert.ok(!all.some((t) => t.includes("not connected")));
  assert.ok(!all.some((t) => t.includes("could not be checked")), "Discover is not loaded in this slice and says nothing about decisions");
});

test("the blocked line shows its count and moves to the Blocked lane", async () => {
  const s = screen(() => exportOf([...review(1), { n: "0010", state: "blocked" }, { n: "0011", state: "blocked" }].map(task)));
  let tree = await s.settle();
  assert.ok(texts(tree).includes("2 tasks are blocked"));
  assert.ok(selectedTab(tree).startsWith("Review"));
  press(tree, "2 tasks are blocked");
  tree = await s.settle();
  assert.ok(selectedTab(tree).startsWith("Blocked"));
  const none = await screen(() => exportOf(review(1).map(task))).settle();
  assert.ok(!texts(none).some((t) => t.includes("blocked")));
});

test("the board opens on Review when a task is in review, else on the first non-empty lane, and keeps a picked lane", async () => {
  const withReview = screen(() => exportOf([{ n: "0001", state: "draft" }, { n: "0002", state: "ready" }, { n: "0003", state: "review" }].map(task)));
  let tree = await withReview.settle();
  assert.ok(selectedTab(tree).startsWith("Review"));
  const tab = tabs(tree).find((t) => texts(hosts(t.props.children))[0]!.startsWith("Ready"))!;
  (tab.props.onPress as () => void)();
  tree = await withReview.settle();
  assert.ok(selectedTab(tree).startsWith("Ready"), "a lane the user picked is not overridden");

  const without = await screen(() => exportOf([{ n: "0001", state: "ready" }, { n: "0002", state: "blocked" }].map(task))).settle();
  assert.ok(selectedTab(without).startsWith("Ready"));
  // A merged-not-accepted task alone (type 3) does not move the board to Review.
  const merged = await screen(() => exportOf([task({ n: "0004", state: "done", refs: { merged: ["PR #4"] } }), task({ n: "0005", state: "ready" })])).settle();
  assert.ok(selectedTab(merged).startsWith("Ready"));
});

test("the card has no control but opening, Show all, the blocked link and Open Settings", async () => {
  const dismissy = /dismiss|snooze|approve|reject|accept|mark|seen|reviewed|ignore|hide|done/i;
  const s = screen(() => exportOf([...review(7), { n: "0020", state: "blocked" }].map(task), 6));
  const tree = await s.settle();
  const rows = cardRows(tree);
  const start = tree.findIndex((n) => n.type === "Text" && texts([n])[0] === "Needs you (7)");
  const end = tree.findIndex((n) => n.props.accessibilityRole === "tablist");
  const inCard = tree.slice(start, end).filter((n) => n.type === "Pressable");
  const extras = inCard.filter((n) => !rows.includes(n)).map((n) => texts(hosts(n.props.children)).join(" "));
  assert.deepEqual(extras, ["Show all 7", "1 task is blocked"]);
  for (const label of extras) assert.doesNotMatch(label, dismissy);
  // Rows are named by their type and title, never by an action.
  for (const row of rows) {
    assert.equal(row.props.accessibilityRole, "button");
    assert.equal(row.props.accessibilityLabel, undefined);
  }
  // Nothing in the card sets swipe or drag handlers.
  for (const n of tree.slice(start, end)) for (const key of Object.keys(n.props)) assert.doesNotMatch(key, /swipe|drag|pan|longPress|onPressIn|onPressOut/i);
  const empty = await screen(() => exportOf([task({ n: "1", state: "draft" })], 6)).settle();
  const emptyStart = empty.findIndex((n) => n.type === "Text" && texts([n])[0] === "Needs you (0)");
  const buttons = empty.slice(emptyStart, empty.findIndex((n) => n.props.accessibilityRole === "tablist")).filter((n) => n.type === "Pressable").map((n) => texts(hosts(n.props.children)).join(" "));
  assert.deepEqual(buttons, ["Open Settings"]);
});

test("going to Discover and back keeps a task opened from the card", async () => {
  const s = screen(() => exportOf(review(2).map(task)));
  let tree = await s.settle();
  pressRow(tree, "Task 0002");
  tree = await s.settle();
  press(tree, "Discover");
  tree = await s.settle();
  assert.ok(tree.some((n) => n.type === "DiscoverViewStub"));
  press(tree, "Planning");
  tree = await s.settle();
  assert.ok(texts(tree).includes("Back to list"));
  assert.ok(!texts(tree).includes("Choose the task again after refreshing Planning."));
  assert.equal((s.seen.trace!.task as { id: string }).id, `${P}/0002`);
});

test("switching project clears the card with the board", async () => {
  let values: Record<string, string> = { executable: "/bin/em", workspace: "/a", project: P };
  let calls = 0;
  const { useRpc } = { useRpc: () => async () => (++calls === 1 ? exportOf(review(2).map(task)) : new Promise(() => {})) };
  const s = screen(() => null, { "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", values }), useRpc } });
  let tree = await s.settle();
  assert.ok(texts(tree).includes("Needs you (2)"));
  values = { executable: "/bin/em", workspace: "/b", project: "quay" };
  tree = await s.settle();
  assert.ok(texts(tree).includes("Loading the planning export."));
  assert.ok(!texts(tree).some((t) => t.startsWith("Needs you")));
});
