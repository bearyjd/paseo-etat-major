import { test } from "node:test";
import assert from "node:assert/strict";
import * as contracts from "../shared/contracts.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as links from "../client/links.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as styles from "../client/styles.ts";
import * as sanitizeModule from "../shared/sanitize.ts";
import * as summaryStore from "../client/summary-store.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import { KIND_LABELS, TYPE_LABELS } from "../client/decision-queue.ts";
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

const discoverExport = (i: { decisions?: object[]; research?: object[]; omitted_research?: number } = {}) => ({
  ok: true, exportedAt: new Date().toISOString(), version: "0.7.0",
  data: DiscoverPayload.parse({ schema: "etat-major/discover@1", version: 1, research: i.research ?? [], decisions: i.decisions ?? [],
    omitted_research: i.omitted_research ?? 0, omitted_decisions: 0, issue_count: 0, query: "" }),
});
const CHANGES = { ok: true, changed: 0 };
const NOT_CONFIGURED = { kind: "not-configured" };

interface Wiring {
  // What each export call answers; a promise lets a test hold the call open.
  discover?: () => unknown;
  changes?: () => unknown;
  // What the proposal PR call answers; GitHub is not configured by default.
  proposals?: () => unknown;
  // Every call, in order, as "start name" and "end name".
  log?: string[];
  // Delays asked of setTimeout, run at once.
  delays?: number[];
  values?: () => Record<string, string>;
  // Every address given to the host to open, and whether opening it fails.
  opened?: string[];
  openFails?: () => boolean;
}
// Planning answers `answer`; the other calls answer from `wiring`, by contract name. Discover answers an empty, valid export by default.
function screen(answer: () => unknown, extra: Record<string, unknown> = {}, wiring: Wiring = {}) {
  const rt = hookRuntime();
  const seen: { trace: Props | null; discover: Props | null } = { trace: null, discover: null };
  const state = { active: 0, maxActive: 0 };
  const useRpc = (c: { name: string }) => async () => {
    const name = c.name.replace("etat-major.", "");
    wiring.log?.push(`start ${name}`);
    state.active += 1;
    state.maxActive = Math.max(state.maxActive, state.active);
    try {
      return await (name.startsWith("proposals") ? (wiring.proposals ?? (() => NOT_CONFIGURED))()
        : name.startsWith("planning.changes") ? (wiring.changes ?? (() => CHANGES))()
        : name.startsWith("discover") ? (wiring.discover ?? (() => discoverExport()))() : answer());
    } finally {
      state.active -= 1;
      wiring.log?.push(`end ${name}`);
    }
  };
  const modules = {
    react: rt.react,
    "@getpaseo/plugin/client": { openExternalUrl: async (url: string) => { wiring.opened?.push(url); if (wiring.openFails?.()) throw new Error("no browser"); }, useSettings: () => (wiring.values ? { status: "ready", values: wiring.values() } : { status: "ready", revision: "1", values: {} }), useRpc },
    "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "../shared/contracts.ts": contracts,
    "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel,
    "./links.ts": links,
    "./trace-view-model.ts": traceModel,
    "./controls.tsx": load("controls.tsx"),
    "./DiscoverView.tsx": { DiscoverView: (p: Props) => ((seen.discover = p), { type: "DiscoverViewStub", props: {} }) },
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
  const setTimeout = (fn: () => void, ms: number) => { wiring.delays?.push(ms); globalThis.setTimeout(fn, 0); return 0; };
  const { PlanningScreen } = load("PlanningScreen.tsx", modules, { setInterval: () => 0, clearInterval: () => {}, setTimeout });
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  return { seen, state, rt, step: () => rt.render(PlanningScreen, props), flush: () => new Promise((r) => setImmediate(r)), // Each round renders, lets the calls finish and renders again; Discover starts only after Planning has
    // settled, so it takes a few rounds.
    settle: async (params: Record<string, string> = {}) => {
      let tree: Node[] = [];
      for (let i = 0; i < 5; i += 1) {
        tree = await rt.settle(PlanningScreen, { ...props, params });
        await new Promise((r) => globalThis.setTimeout(r, 3)); // a BUSY retry waits on a timer
      }
      return tree;
    } };
}

const LABELS = Object.values(KIND_LABELS);
// A card row is a pressable that carries a type chip; lane rows never do.
const cardRows = (tree: Node[]) => tree.filter((n) => n.type === "Pressable" && texts(hosts(n.props.children)).some((t) => LABELS.includes(t)));
// The title is the one two-line Text in a row; the identity line under it may take three, so large text does not cut it.
const rowText = (row: Node, lines: number) => texts(hosts(row.props.children).filter((n) => n.props.numberOfLines === lines))[0]!;
const rowTitle = (row: Node) => rowText(row, 2);
const titles = (tree: Node[]) => cardRows(tree).map(rowTitle);
// The lane tabs; the page navigation bar's tabs carry an accessibility label and are not lanes.
const tabs = (tree: Node[]) => tree.filter((n) => n.props.accessibilityRole === "tab" && !n.props.accessibilityLabel);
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
  assert.equal(lines[2], "netlens/0001", "the record id sits under the title");
  assert.equal(lines[3], "Task", "reason first, title second, id third, kind chip last");
  assert.equal(row.props.accessibilityRole, "button");
  assert.ok((row.props.style as { minHeight: number }).minHeight >= 48);
});

test("the first five rows show and Show all expands in place, in the module's order", async () => {
  const s = screen(() => exportOf(review(7).map(task)));
  let tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Task 0001", "Task 0002", "Task 0003", "Task 0004", "Task 0005"]);
  assert.ok(texts(tree).includes("Needs you (7)"));
  press(tree, "Show all 7");
  tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Task 0001", "Task 0002", "Task 0003", "Task 0004", "Task 0005", "Task 0006", "Task 0007"]);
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
  assert.ok(texts(hosts(cardRows(tree)[0]!.props.children)).some((t) => t.startsWith("Merged, but no human acceptance")));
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

test("rows listed with a source missing still warn, with Open Settings, above the rows", async () => {
  const s = screen(() => exportOf(review(1).map(task), 1));
  let tree = await s.settle();
  const all = texts(tree);
  assert.ok(all.includes("Needs you (1)"));
  assert.ok(all.includes("1 evidence source is not connected, so missing proof is not checked."));
  assert.ok(!all.includes("Nothing needs a decision right now."));
  const warning = tree.find((n) => JSON.stringify(n.props.style) === JSON.stringify(styles.makeStyles(sentinelTheme, { compact: true }).cardWarning) && texts(hosts(n.props.children)).includes("Needs you (1)"));
  assert.ok(warning, "drawn as the warning card");
  assert.equal(cardRows(tree).length, 1, "the listed row stays");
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
  assert.ok(!all.some((t) => t.includes("could not be checked")), "Discover loaded, so nothing is unchecked");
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
  assert.deepEqual(extras, ["Open Settings", "Show all 7", "1 task is blocked"], "Open Settings comes with the missing-source warning");
  for (const label of extras) assert.doesNotMatch(label, dismissy);
  // Rows are named by their kind, id, title and reason, never by an action.
  for (const row of rows) {
    assert.equal(row.props.accessibilityRole, "button");
    assert.match(String(row.props.accessibilityLabel), /^Task\. netlens\/\d{4}\. Task \d{4}\. In review\. /);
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
  press(tree, "Board");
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

// ---- Slice 3: the Discover export feeds rows 5 to 9 ----

const feature = (n: string, status = "proposed", state = "proposed") => ({ id: `${P}/${n}`, title: `Feature ${n}`, status, state, outcome: null, tasks: [], architecture: [] });
const finding = (id: string, sourced: boolean) => ({ id, text: `Finding ${id}`, source: sourced ? "https://example.com/a" : null, source_date: sourced ? "2026-12-01" : null, unsourced: !sourced });
const research = (id: string, status: string, o: object = {}) => ({ id, title: `Research ${id}`, status, provenance: "ai-generated", project: null, findings: [], omitted_findings: 0, features: [], ...o });
const decision = (id: string, status: string, features: string[] = []) => ({
  id, question: `Question ${id}?`, status, decided_on: status === "approved" ? "2026-12-10" : null, chosen: null, rationale: null,
  alternatives: [], omitted_alternatives: 0, cites: [], omitted_cites: 0, features,
});
// The live NetLens shape (spec section 3), as in tests/decision-queue.test.ts.
const LIVE_TASKS = [task({ n: "0001", state: "draft" }), ...["0002", "0003", "0004", "0005"].map((n) => task({ n, state: "blocked" }))];
const LIVE_FEATURES = [feature("0091", "proposed", "approved"), feature("0092"), feature("0093"), feature("0094")];
const livePlanning = () => exportOf(LIVE_TASKS, 6, { features: LIVE_FEATURES });
const liveDiscover = () => discoverExport({
  decisions: [decision("0091", "approved", [`${P}/0091`])],
  research: [research("0091", "unreviewed"), research("0092", "reviewed", { findings: [finding("f1", true), finding("f2", false)] }), research("0093", "unreviewed")],
});
const hold = () => { let release!: (v: unknown) => void; const promise = new Promise((r) => { release = r; }); return { promise, release }; };
const chips = (tree: Node[]) => cardRows(tree).map((r) => texts(hosts(r.props.children)).at(-1)!);
const CALM = "Nothing needs a decision right now.";
const LOADING = "Checking decisions and research.";
const FAILED = "Decisions and research could not be checked. Try again.";

test("the live-shaped export lists features, the approved-but-proposed row, research and the unsourced finding, in order", async () => {
  const s = screen(livePlanning, {}, { discover: liveDiscover });
  let tree = await s.settle();
  assert.ok(texts(tree).includes("Needs you (7)"));
  press(tree, "Show all 7");
  tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Feature 0092", "Feature 0093", "Feature 0094", "Feature 0091", "Research 0091", "Research 0093", "Research 0092"]);
  assert.deepEqual([...chips(tree)], ["Feature", "Feature", "Feature", "Feature", "Research", "Research", "Research"]);
  const lines = (title: string) => texts(hosts(cardRows(tree).find((r) => rowTitle(r) === title)!.props.children)).slice(0, -3);
  assert.deepEqual([...lines("Feature 0091")], ["Decision approved; the feature record still says proposed"]);
  assert.deepEqual([...lines("Research 0092")], ["Reviewed, but finding f2 has no source"]);
  assert.deepEqual([...lines("Research 0091")], ["Research not source-reviewed (AI-generated)"]);
  assert.ok(texts(tree).includes("4 tasks are blocked"));
  assert.ok(!texts(tree).includes(CALM) && !texts(tree).includes(LOADING));
});

test("with the live-shaped records and nothing listed, the card is the sources-missing warning in every state", async () => {
  const empty = () => exportOf(LIVE_TASKS, 6);
  const warning = "6 evidence sources are not connected, so missing proof is not checked.";
  const held = hold();
  for (const [name, discover] of [["loading", () => held.promise], ["failed", () => ({ ok: false, code: "EXPORT_FAILED" })], ["ok", () => discoverExport()]] as const) {
    const all = texts(await screen(empty, {}, { discover }).settle());
    assert.ok(all.includes(warning), name);
    assert.ok(!all.includes(CALM), name);
  }
});

test("while Discover loads, the planning rows show with a muted line and no calm text; the rows follow without moving the lane", async () => {
  const held = hold();
  const s = screen(() => exportOf([...review(2), { n: "0010", state: "ready" }].map(task)), {}, { discover: () => held.promise });
  let tree = await s.settle();
  assert.ok(texts(tree).includes("Needs you (2)"));
  assert.ok(texts(tree).includes(LOADING));
  assert.ok(!texts(tree).includes(CALM) && !texts(tree).includes(FAILED));
  (tabs(tree).find((t) => texts(hosts(t.props.children))[0]!.startsWith("Ready"))!.props.onPress as () => void)();
  tree = await s.settle();
  held.release(discoverExport({ decisions: [decision("0050", "proposed")], research: [research("0091", "unreviewed")] }));
  tree = await s.settle();
  assert.ok(texts(tree).includes("Needs you (4)"), "two decisions and research rows joined the two reviews");
  assert.deepEqual([...titles(tree)], ["Task 0001", "Task 0002", "Decision 0050", "Research 0091"]);
  assert.ok(!texts(tree).includes(LOADING));
  assert.ok(selectedTab(tree).startsWith("Ready"), "the lane the user picked stays");
});

test("a failed Discover keeps the planning rows, says so, and never shows the calm text", async () => {
  for (const discover of [() => ({ ok: false, code: "EXPORT_FAILED" }), () => { throw new Error("boom"); }, () => ({ ok: true, data: { not: "discover" }, exportedAt: "x", version: "0.7.0" })]) {
    const withRows = await screen(() => exportOf(review(2).map(task)), {}, { discover }).settle();
    assert.deepEqual(titles(withRows), ["Task 0001", "Task 0002"]);
    assert.ok(texts(withRows).includes(FAILED));
    assert.ok(!texts(withRows).includes(CALM));
    const none = texts(await screen(() => exportOf([task({ n: "0001", state: "draft" })], 0), {}, { discover }).settle());
    assert.ok(none.includes(FAILED));
    assert.ok(none.includes("Needs you (0)"));
    assert.ok(!none.includes(CALM), "failed is not all clear");
  }
});

test("the calm text appears only when Discover loaded, nothing is listed and no source is missing", async () => {
  const held = hold();
  const states: Array<[string, () => unknown, boolean]> = [["loading", () => held.promise, false], ["failed", () => ({ ok: false, code: "TIMEOUT" }), false], ["ok", () => discoverExport(), true]];
  for (const [name, discover, calm] of states) {
    const all = texts(await screen(() => exportOf([task({ n: "0001", state: "draft" })], 0), {}, { discover }).settle());
    assert.equal(all.includes(CALM), calm, name);
  }
  const rows = texts(await screen(() => exportOf([task({ n: "0001", state: "draft" })], 0), {}, { discover: () => discoverExport({ decisions: [decision("0050", "proposed")] }) }).settle());
  assert.ok(!rows.includes(CALM));
});

test("BUSY from Discover is retried once after a short wait, then rows show; a second BUSY is a failure", async () => {
  const log: string[] = [];
  const delays: number[] = [];
  let n = 0;
  const once = screen(() => exportOf([task({ n: "0001", state: "draft" })], 0), {}, { log, delays, discover: () => (++n === 1 ? { ok: false, code: "BUSY" } : discoverExport({ decisions: [decision("0050", "proposed")] })) });
  let tree = await once.settle();
  assert.equal(log.filter((l) => l === "start discover.get").length, 2);
  assert.equal(delays.length, 1);
  assert.ok(delays[0]! > 0 && delays[0]! <= 5000);
  assert.deepEqual([...titles(tree)], ["Decision 0050"]);
  assert.ok(!texts(tree).includes(FAILED));

  const log2: string[] = [];
  const twice = screen(() => exportOf(review(1).map(task)), {}, { log: log2, delays: [], discover: () => ({ ok: false, code: "BUSY" }) });
  tree = await twice.settle();
  assert.equal(log2.filter((l) => l === "start discover.get").length, 2, "one retry, not more");
  assert.ok(texts(tree).includes(FAILED));
  assert.deepEqual([...titles(tree)], ["Task 0001"]);
});

test("exporters run one at a time: Discover starts after Planning has settled and the changes check has answered", async () => {
  const log: string[] = [];
  const planning = hold();
  const changes = hold();
  const s = screen(() => planning.promise, {}, { log, changes: () => changes.promise });
  await s.settle();
  assert.deepEqual(log, ["start planning.get"], "nothing else while Planning runs");
  planning.release(exportOf(review(1).map(task)));
  await s.settle();
  assert.deepEqual(log, ["start planning.get", "end planning.get", "start planning.changes"], "not while the changes check runs");
  changes.release(CHANGES);
  await s.settle();
  assert.deepEqual(log.slice(3), ["end planning.changes", "start discover.get", "end discover.get", "start proposals.pending", "end proposals.pending"]);
  assert.equal(s.state.maxActive, 1);
});

test("a forced Try again runs Planning first and then loads Discover again, never together", async () => {
  const log: string[] = [];
  const s = screen(() => exportOf(review(1).map(task)), {}, { log });
  let tree = await s.settle();
  const before = log.length;
  press(tree, "Refresh");
  tree = await s.settle();
  const after = log.slice(before);
  assert.equal(after[0], "start planning.refresh");
  assert.ok(after.indexOf("end planning.refresh") < after.indexOf("start discover.get"), after.join(","));
  assert.ok(!after.includes("start discover.refresh"), "Discover is asked for from the server cache, not forced");
  assert.equal(s.state.maxActive, 1);
  assert.ok(!texts(tree).includes(LOADING));
});

test("an answer for the project left is dropped and never shown for the new one", async () => {
  let values: Record<string, string> = { executable: "/bin/em", workspace: "/a", project: P };
  let project = "a";
  const old = hold();
  const fresh = hold();
  let asked = 0;
  const s = screen(() => (project === "a" ? exportOf(review(1).map(task)) : exportOf(review(2).map(task))), {}, {
    values: () => values, discover: () => (++asked === 1 ? old.promise : fresh.promise),
  });
  let tree = await s.settle();
  assert.equal(asked, 1);
  project = "b";
  values = { executable: "/bin/em", workspace: "/b", project: "quay" };
  tree = await s.settle();
  old.release(discoverExport({ decisions: [decision("0050", "proposed")], research: [research("0077", "unreviewed")] }));
  tree = await s.settle();
  assert.equal(asked, 2, "the new project loads its own Discover after its own Planning");
  assert.ok(texts(tree).includes("Needs you (2)"));
  assert.ok(texts(tree).includes(LOADING));
  assert.deepEqual([...titles(tree)], ["Task 0001", "Task 0002"]);
  assert.ok(!texts(tree).includes(CALM));
  fresh.release(discoverExport());
  tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Task 0001", "Task 0002"]);
});

test("a decision row opens Discover on that decision; Back returns to Planning on the same lane", async () => {
  const s = screen(() => exportOf([task({ n: "0010", state: "ready" })]), {}, { discover: () => discoverExport({ decisions: [decision("0050", "proposed"), decision("0051", "postponed")] }) });
  let tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Decision 0050", "Decision 0051"]);
  assert.ok(texts(hosts(cardRows(tree)[1]!.props.children)).some((t) => t.startsWith("Decision open: Question 0051?")));
  pressRow(tree, "Decision 0051");
  tree = await s.settle();
  assert.ok(tree.some((n) => n.type === "DiscoverViewStub"));
  assert.equal(s.seen.discover!.focusDecision, "0051");
  press(tree, "Board");
  tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Decision 0050", "Decision 0051"]);
  assert.ok(selectedTab(tree).startsWith("Ready"));
});

test("research and feature rows open Discover without a focus; the plain Discover button never carries one", async () => {
  const s = screen(() => exportOf([], 0, { features: [feature("0092")] }), {}, { discover: () => discoverExport({ research: [research("0091", "unreviewed")] }) });
  let tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Feature 0092", "Research 0091"]);
  for (const title of ["Feature 0092", "Research 0091"]) {
    pressRow(tree, title);
    tree = await s.settle();
    assert.ok(tree.some((n) => n.type === "DiscoverViewStub"), title);
    assert.equal(s.seen.discover!.focusDecision, null, title);
    press(tree, "Board");
    tree = await s.settle();
  }
  press(tree, "Discover");
  tree = await s.settle();
  assert.equal(s.seen.discover!.focusDecision, null);
});

test("a decision opened from a task trace and left with Planning still shows that task", async () => {
  const s = screen(() => exportOf(review(2).map(task)), {}, { discover: () => discoverExport({ decisions: [decision("0050", "proposed")] }) });
  let tree = await s.settle();
  pressRow(tree, "Task 0002");
  tree = await s.settle();
  (s.seen.trace!.onOpenDecision as (id: string) => void)("0050");
  tree = await s.settle();
  assert.equal(s.seen.discover!.focusDecision, "0050");
  press(tree, "Board");
  tree = await s.settle();
  assert.ok(texts(tree).includes("Back to list"));
  assert.equal((s.seen.trace!.task as { id: string }).id, `${P}/0002`);
});

test("the Discover tab is opened exactly as before: same props plus the optional send target, no queue data, and it is never opened while the queue loads", async () => {
  const held = hold();
  const s = screen(() => exportOf([task({ n: "0010", state: "ready" })]), {}, { discover: () => held.promise });
  let tree = await s.settle();
  const tab = tree.find((n) => n.type === "Pressable" && texts(hosts(n.props.children)).includes("Discover"))!;
  assert.equal(tab.props.disabled, true, "one exporter at a time: not while the queue's Discover load runs");
  held.release(discoverExport());
  tree = await s.settle();
  press(tree, "Discover");
  tree = await s.settle();
  assert.deepEqual(Object.keys(s.seen.discover!).sort(), ["awaited", "focusDecision", "focusFinding", "focusResearch", "nowMs", "onDraft", "onFindingShown", "onOpenSettings", "onOpenTask", "onRefreshed", "send", "styles"]);
  assert.equal(s.seen.discover!.focusDecision, null);
  assert.ok(!texts(tree).some((t) => t.startsWith("Needs you")), "the card belongs to Planning");
});

test("the card has no control but opening, Show all, the blocked link and Open Settings with Discover rows too", async () => {
  const dismissy = /dismiss|snooze|approve|reject|accept|mark|seen|reviewed|ignore|hide|done/i;
  const s = screen(livePlanning, {}, { discover: liveDiscover });
  const tree = await s.settle();
  const start = tree.findIndex((n) => n.type === "Text" && texts([n])[0] === "Needs you (7)");
  const end = tree.findIndex((n) => n.props.accessibilityRole === "tablist");
  const rows = cardRows(tree);
  const extras = tree.slice(start, end).filter((n) => n.type === "Pressable" && !rows.includes(n)).map((n) => texts(hosts(n.props.children)).join(" "));
  assert.deepEqual(extras, ["Open Settings", "Show all 7", "4 tasks are blocked"], "Open Settings comes with the missing-source warning");
  for (const label of extras) assert.doesNotMatch(label, dismissy);
  for (const n of tree.slice(start, end)) for (const key of Object.keys(n.props)) assert.doesNotMatch(key, /swipe|drag|pan|longPress|onPressIn|onPressOut/i);
});

test("the card says the list may be incomplete when Discover or Planning left records out", async () => {
  const some = await screen(() => exportOf(review(1).map(task)), {}, { discover: () => discoverExport({ omitted_research: 3 }) }).settle();
  assert.ok(texts(some).includes("List may be incomplete."));
  const none = await screen(() => exportOf(review(1).map(task))).settle();
  assert.ok(!texts(none).includes("List may be incomplete."));
});

test("an empty list that may be incomplete never reads as all clear", async () => {
  const t = texts(await screen(() => exportOf([{ n: "0001", state: "ready" }].map(task)), {}, { discover: () => discoverExport({ omitted_research: 3 }) }).settle());
  assert.ok(t.includes("Needs you (0)"));
  assert.ok(t.includes("List may be incomplete."));
  assert.ok(!t.includes("Nothing needs a decision right now."));
});

test("tapping the blocked line clears the task that was asked for but is not in the export", async () => {
  const s = screen(() => exportOf([...review(1), { n: "0010", state: "blocked" }].map(task)));
  let tree = await s.settle({ task: `${P}/0099` });
  assert.ok(texts(tree).includes(`Task ${P}/0099 is not in this planning export.`));
  press(tree, "1 task is blocked");
  tree = await s.settle({ task: `${P}/0099` });
  assert.ok(!texts(tree).some((t) => t.includes("is not in this planning export")));
  assert.ok(selectedTab(tree).startsWith("Blocked"));
});

test("the card's secondary controls are at least 48 high, like its rows", async () => {
  const minHeight = (n: Node) => (n.props.style as { minHeight: number }).minHeight;
  const a = await screen(() => exportOf([...review(7), { n: "0020", state: "blocked" }].map(task))).settle();
  for (const label of ["Show all 7", "1 task is blocked"]) {
    const hit = a.find((n) => n.type === "Pressable" && texts(hosts(n.props.children)).includes(label))!;
    assert.ok(minHeight(hit) >= 48, label);
  }
  const b = await screen(() => exportOf([task({ n: "1", state: "draft" })], 6)).settle();
  assert.ok(minHeight(b.find((n) => n.type === "Pressable" && texts(hosts(n.props.children)).includes("Open Settings"))!) >= 48);
});

// Slice 4: proposal PR rows (type 4), the proposals check state, and the sidebar label.
const PROPOSAL_FAILED = "Proposal PR status could not be checked.";
const pending = (...proposals: object[]) => ({ kind: "ok", complete: true, proposals });
const reviewPr = (n: number, task: string, state = "open") => ({ kind: "review", subject: `${P}/${task}`, number: n, state });
const milestonePr = (n: number, id: string, state = "open") => ({ kind: "milestone", subject: `${P}/${id}`, number: n, state });
const ready = (n: string) => task({ n, state: "ready" });

test("a pending review proposal PR is a row that opens its task, and only after Discover has loaded", async () => {
  const log: string[] = [];
  const s = screen(() => exportOf([ready("0003")]), {}, { log, proposals: () => pending(reviewPr(17, "0003")) });
  let tree = await s.settle();
  assert.ok(log.indexOf("start proposals.pending") > log.indexOf("end discover.get"), log.join(","));
  assert.equal(log.filter((l) => l === "start proposals.pending").length, 1);
  assert.deepEqual([...titles(tree)], ["Task 0003"]);
  const lines = texts(hosts(cardRows(tree)[0]!.props.children));
  assert.deepEqual([...lines], ["Your proposal PR #17 is open. Merge it on GitHub, then pull the workspace on the host", "Task 0003", "#17", "Proposal"]);
  pressRow(tree, "Task 0003");
  tree = await s.settle();
  assert.ok(texts(tree).includes("Back to list"));
  assert.equal((s.seen.trace!.task as { id: string }).id, `${P}/0003`);
  assert.equal(s.state.maxActive, 1);
});

test("a pending milestone proposal PR is a row that opens that milestone", async () => {
  const seen: { milestone: Props | null } = { milestone: null };
  const s = screen(() => exportOf([ready("0003")]), { "./MilestoneView.tsx": { MilestoneView: (p: Props) => ((seen.milestone = p), { type: "MilestoneStub", props: {} }) } },
    { proposals: () => pending(milestonePr(21, "m1", "draft")) });
  let tree = await s.settle();
  assert.deepEqual([...chips(tree)], ["Proposal"]);
  assert.match(texts(hosts(cardRows(tree)[0]!.props.children))[0]!, /^Your proposal PR #21 is a draft\./);
  pressRow(tree, `${P}/m1`);
  tree = await s.settle();
  assert.ok(tree.some((n) => n.type === "MilestoneStub"));
  assert.equal(seen.milestone!.focus, `${P}/m1`);
  // The plain Milestones button carries no focus.
  press(tree, "Board");
  tree = await s.settle();
  press(tree, "Milestones");
  tree = await s.settle();
  assert.equal(seen.milestone!.focus, null);
});

test("merged, closed and unavailable proposal PRs make no row", async () => {
  for (const state of ["merged", "closed"]) {
    const tree = await screen(() => exportOf([ready("0003")]), {}, { proposals: () => pending(reviewPr(17, "0003", state), milestonePr(21, "m1", state)) }).settle();
    assert.deepEqual([...titles(tree)], [], state);
    assert.ok(texts(tree).includes(CALM), state);
  }
});

test("GitHub not configured: no type 4 rows, no error line, and the calm text can show", async () => {
  const tree = await screen(() => exportOf([ready("0003")]), {}, { proposals: () => ({ kind: "not-configured" }) }).settle();
  const all = texts(tree);
  assert.ok(all.includes(CALM));
  assert.ok(!all.includes(PROPOSAL_FAILED));
  assert.deepEqual([...titles(tree)], []);
});

test("a failed proposal check shows the muted line, keeps the other rows and never shows the calm text; no retry", async () => {
  for (const [name, answer] of [["unavailable", () => ({ kind: "unavailable" })], ["throws", () => { throw new Error("rpc down"); }], ["garbage", () => ({ nope: 1 })], ["a hostile subject", () => pending({ kind: "review", subject: "<script>alert(1)</script>", number: 1, state: "open" })], ["a PR that could not be read", () => pending(reviewPr(17, "0003", "unavailable"))]] as const) {
    const log: string[] = [];
    const delays: number[] = [];
    const s = screen(() => exportOf([ready("0003")]), {}, { log, delays, proposals: answer });
    const tree = await s.settle();
    assert.ok(texts(tree).includes(PROPOSAL_FAILED), name);
    assert.ok(!texts(tree).includes(CALM), name);
    assert.equal(log.filter((l) => l === "start proposals.pending").length, 1, `${name}: asked once, no retry (the server keeps an unreadable PR for 30 seconds)`);
    assert.deepEqual(delays, [], `${name}: no wait for a retry`);
  }
  const review2 = await screen(() => exportOf(review(2).map(task)), {}, { proposals: () => ({ kind: "unavailable" }) }).settle();
  assert.deepEqual([...titles(review2)], ["Task 0001", "Task 0002"]);
  assert.ok(texts(review2).includes(PROPOSAL_FAILED));
  // The muted line is not the warning style.
  const line = review2.find((n) => n.type === "Text" && texts([n])[0] === PROPOSAL_FAILED)!;
  assert.deepEqual(line.props.style, styles.makeStyles(sentinelTheme, { compact: true }).text.muted);
});

test("a failed proposal check stays failed until Try again, which asks once more", async () => {
  const log: string[] = [];
  let n = 0;
  const s = screen(() => exportOf([ready("0003")]), {}, { log, proposals: () => (++n === 1 ? { kind: "unavailable" } : pending(reviewPr(17, "0003"))) });
  let tree = await s.settle();
  assert.ok(texts(tree).includes(PROPOSAL_FAILED));
  assert.deepEqual([...titles(tree)], []);
  press(tree, "Refresh");
  tree = await s.settle();
  assert.equal(log.filter((l) => l === "start proposals.pending").length, 2);
  assert.deepEqual([...titles(tree)], ["Task 0003"]);
  assert.ok(!texts(tree).includes(PROPOSAL_FAILED));
});

const count = (log: string[], name: string) => log.filter((l) => l === `start ${name}`).length;

test("the proposals are asked once per Planning export: not again for another tab, a task or the list coming back into view", async () => {
  const log: string[] = [];
  const same = exportOf([ready("0003")]); // one export, as the server's cache gives it, so coming back to Planning keeps the same vm
  const s = screen(() => same, {}, { log, proposals: () => pending(reviewPr(17, "0003")) });
  let tree = await s.settle();
  assert.equal(count(log, "proposals.pending"), 1);
  pressRow(tree, "Task 0003");
  tree = await s.settle();
  press(tree, "Back to list");
  tree = await s.settle();
  assert.equal(count(log, "proposals.pending"), 1, "a task opened and closed");
  press(tree, "Discover");
  tree = await s.settle();
  press(tree, "Board");
  tree = await s.settle();
  press(tree, "Milestones");
  tree = await s.settle();
  press(tree, "Board");
  tree = await s.settle();
  assert.equal(count(log, "proposals.pending"), 1, "another tab and back");
  assert.equal(count(log, "discover.get"), 1);
  assert.deepEqual([...titles(tree)], ["Task 0003"], "the row is still there");
  // A forced Try again replaces the export on screen and asks once more.
  press(tree, "Refresh");
  tree = await s.settle();
  assert.equal(count(log, "proposals.pending"), 2);
});

test("a forced Try again that fails keeps the board, and Discover and the proposals are loaded again", async () => {
  const log: string[] = [];
  let fail = false;
  const s = screen(() => (fail ? { ok: false, code: "EXPORT_FAILED" } : exportOf([ready("0003")])), {}, { log, proposals: () => pending(reviewPr(17, "0003")) });
  let tree = await s.settle();
  assert.equal(count(log, "discover.get"), 1);
  assert.equal(count(log, "proposals.pending"), 1);
  fail = true;
  press(tree, "Refresh");
  tree = await s.settle();
  assert.ok(log.includes("end planning.refresh"));
  assert.deepEqual([...titles(tree)], ["Task 0003"], "the last export that loaded is still on screen");
  assert.equal(count(log, "discover.get"), 2, "the export did not change, so Discover is asked for here");
  assert.equal(count(log, "proposals.pending"), 2);
  assert.equal(s.state.maxActive, 1);
});

test("the task trace is paused from the first render of the export until the queue's Discover load has settled", async () => {
  const wait = hold();
  const history: unknown[] = [];
  const stub = { "./TraceSections.tsx": { TaskTraceSection: (p: Props) => (history.push(p.paused), { type: "TraceStub", props: {} }) } };
  const s = screen(() => exportOf([ready("0003")]), stub, { discover: () => wait.promise });
  let tree = await s.settle({ task: `${P}/0003` });
  assert.ok(texts(tree).includes("Back to list"));
  assert.ok(history.length > 0);
  assert.ok(history.every((paused) => paused === true), `every render while Discover loads: ${history.join(",")}`);
  wait.release(discoverExport());
  history.length = 0;
  tree = await s.settle({ task: `${P}/0003` });
  assert.equal(history.at(-1), false);
});

test("while the proposal check has not answered there is no calm text; an incomplete answer says the list may be incomplete", async () => {
  const wait = hold();
  const s = screen(() => exportOf([ready("0003")]), {}, { proposals: () => wait.promise });
  let tree = await s.settle();
  assert.ok(!texts(tree).includes(CALM));
  assert.ok(texts(tree).includes("Checking proposal pull requests."));
  wait.release({ kind: "ok", complete: false, proposals: [] });
  tree = await s.settle();
  assert.ok(!texts(tree).includes(CALM));
  assert.ok(texts(tree).includes("List may be incomplete."));
});

test("a proposal answer that arrives after a project switch is dropped", async () => {
  let values: Record<string, string> = { executable: "/bin/em", workspace: "/a", project: P };
  const old = hold();
  let asked = 0;
  const fresh = hold();
  const s = screen(() => exportOf([ready("0003")]), {}, { values: () => values, proposals: () => (++asked === 1 ? old.promise : fresh.promise) });
  let tree = await s.settle();
  assert.equal(asked, 1);
  values = { executable: "/bin/em", workspace: "/b", project: "quay" };
  await s.settle();
  old.release(pending(reviewPr(17, "0003")));
  tree = await s.settle();
  assert.equal(asked, 2, "the new project asks for its own");
  assert.deepEqual([...titles(tree)], [], "the old project's proposal never shows, even while the new project's answer is pending");
  assert.ok(!texts(tree).some((t) => t.includes("#17")));
  assert.ok(!texts(tree).includes(CALM), "and the new project is not checked yet");
  fresh.release(pending());
  tree = await s.settle();
  assert.ok(texts(tree).includes(CALM));
});

test("the card keeps its order with a proposal row between the planning rows and the Discover rows, and offers no new control", async () => {
  const s = screen(() => exportOf([...review(1).map(task), ready("0003")]), {}, {
    discover: () => discoverExport({ decisions: [decision("0050", "proposed")] }), proposals: () => pending(reviewPr(17, "0003")),
  });
  const tree = await s.settle();
  assert.deepEqual([...chips(tree)], ["Task", "Proposal", "Decision"]);
  assert.deepEqual(cardRows(tree).map((r) => texts(hosts(r.props.children))[0]!.split(/[.:]/)[0]), ["In review", "Your proposal PR #17 is open", "Decision open"], "the order of the reasons is unchanged");
  const buttons = tree.filter((n) => n.type === "Pressable").flatMap((n) => texts(hosts(n.props.children)));
  for (const word of ["Approve", "Accept", "Dismiss", "Snooze", "Seen", "Reject", "Mark"]) assert.ok(!buttons.some((b) => b.includes(word)), word);
});

test("the sidebar label counts only planning-derived rows, matches the card's types 1 to 3, and clears on project switch", async () => {
  summaryStore.publishSummary("test-host", null, null);
  let values: Record<string, string> = { executable: "/bin/em", workspace: "/a", project: P };
  const later = hold();
  const s = screen(() => (values.project === P ? exportOf([...review(2).map(task), task({ n: "0009", state: "done", refs: { merged: ["PR #9"] } }), ready("0003")]) : later.promise), {}, {
    values: () => values, discover: () => discoverExport({ decisions: [decision("0050", "proposed"), decision("0051", "proposed")] }), proposals: () => pending(reviewPr(17, "0003")),
  });
  const tree = await s.settle();
  const cardCount = cardRows(tree).filter((r) => ["Task", "Records error"].includes(texts(hosts(r.props.children)).at(-1)!)).length;
  assert.equal(cardCount, 3);
  assert.ok(texts(tree).includes("Needs you (6)"), "Discover and the PR rows are in the card");
  const summary = summaryStore.getSummary("test-host", P)!;
  assert.equal(summary.short, `${cardCount} need you`);
  assert.match(summary.label, new RegExp(`^État-major: ${cardCount} need you, `));
  values = { executable: "/bin/em", workspace: "/b", project: "quay" };
  await s.settle();
  assert.equal(summaryStore.getSummary("test-host", P), null);
});

test("with no planning-derived rows the sidebar keeps the task count, even when Discover and PR rows exist", async () => {
  summaryStore.publishSummary("test-host", null, null);
  await screen(() => exportOf([ready("0003")]), {}, { discover: () => discoverExport({ decisions: [decision("0050", "proposed")] }), proposals: () => pending(reviewPr(17, "0003")) }).settle();
  const summary = summaryStore.getSummary("test-host", P)!;
  assert.equal(summary.short, "1 task");
  assert.ok(!summary.label.includes("need you"));
});

// Each guard on a late answer of the queue's two loads, pinned on the screen itself: a load that is no longer
// current must not start its call, must not wait for a retry, and must not store its answer.
async function until(s: ReturnType<typeof screen>, log: string[], line: string) {
  for (let i = 0; i < 10 && !log.includes(line); i += 1) { s.step(); await s.flush(); }
  assert.ok(log.includes(line), `${line} in ${log.join(",")}`);
}

test("a Discover load still queued when the screen goes away never starts its call", async () => {
  const log: string[] = [];
  const s = screen(() => exportOf(review(1).map(task)), {}, { log });
  await until(s, log, "end planning.get");
  s.step(); // starts the Discover load: queued behind the changes check
  s.rt.unmount();
  await s.flush();
  assert.equal(count(log, "discover.get"), 0, log.join(","));
});

test("a Discover load told BUSY after the screen went away waits for nothing and does not ask again", async () => {
  const log: string[] = [];
  const delays: number[] = [];
  const busy = hold();
  const s = screen(() => exportOf(review(1).map(task)), {}, { log, delays, discover: () => busy.promise });
  await until(s, log, "start discover.get");
  s.rt.unmount();
  busy.release({ ok: false, code: "BUSY" });
  await s.flush();
  await s.flush();
  assert.equal(count(log, "discover.get"), 1, "no retry");
  assert.deepEqual(delays, [], "and no wait before one");
});

test("a Discover answer that arrives after the screen went away is not stored", async () => {
  const log: string[] = [];
  const held = hold();
  const s = screen(() => exportOf(review(1).map(task)), {}, { log, discover: () => held.promise, proposals: () => pending() });
  await until(s, log, "start discover.get");
  s.rt.unmount();
  held.release(discoverExport({ decisions: [decision("0050", "proposed")] }));
  await s.flush();
  const tree = await s.settle();
  assert.deepEqual([...titles(tree)], ["Task 0001"], "no Discover row");
  assert.ok(texts(tree).includes(LOADING));
  assert.equal(count(log, "proposals.pending"), 0, "nothing was settled, so nothing follows");
});

test("a Discover answer that arrives while Planning is not on screen is dropped; coming back loads it again", async () => {
  const log: string[] = [];
  const held = hold();
  let asked = 0;
  const same = exportOf(review(1).map(task)); // one export, so coming back keeps the same vm
  const s = screen(() => same, {}, { log, discover: () => (++asked === 1 ? held.promise : discoverExport({ decisions: [decision("0050", "proposed")] })) });
  await until(s, log, "start discover.get");
  let tree = await s.settle();
  press(tree, "Milestones");
  held.release(discoverExport());
  tree = await s.settle();
  press(tree, "Board");
  tree = await s.settle();
  assert.equal(count(log, "discover.get"), 2, "the answer given while away was not kept");
  assert.deepEqual([...titles(tree)], ["Task 0001", "Decision 0050"]);
});

test("a proposals load still queued when the screen goes away never starts its call", async () => {
  const log: string[] = [];
  const s = screen(() => exportOf([ready("0003")]), {}, { log, proposals: () => pending(reviewPr(17, "0003")) });
  await until(s, log, "end discover.get");
  s.step(); // the Discover answer is stored; the proposals load is queued
  s.rt.unmount();
  await s.flush();
  assert.equal(count(log, "proposals.pending"), 0, log.join(","));
});

test("a proposals answer that arrives after the screen went away is not stored", async () => {
  const log: string[] = [];
  const held = hold();
  const s = screen(() => exportOf([ready("0003")]), {}, { log, proposals: () => held.promise });
  await until(s, log, "start proposals.pending");
  s.rt.unmount();
  held.release(pending(reviewPr(17, "0003")));
  await s.flush();
  const tree = await s.settle();
  assert.deepEqual([...titles(tree)], [], "no proposal row");
  assert.ok(!texts(tree).includes(CALM), "and the check does not read as done");
});

test("a proposals answer that arrives while Planning is not on screen is dropped; coming back asks again", async () => {
  const log: string[] = [];
  const held = hold();
  let asked = 0;
  const same = exportOf([ready("0003")]);
  const s = screen(() => same, {}, { log, proposals: () => (++asked === 1 ? held.promise : pending(reviewPr(17, "0003"))) });
  await until(s, log, "start proposals.pending");
  let tree = await s.settle();
  press(tree, "Milestones");
  held.release(pending());
  tree = await s.settle();
  press(tree, "Board");
  tree = await s.settle();
  assert.equal(count(log, "proposals.pending"), 2, "the answer given while away was not kept");
  assert.deepEqual([...titles(tree)], ["Task 0003"]);
});

// --- Row identity (simplified-UX slice 1): kind, id and date or count beside each title ---

const SAME = "ChatGPT research";
const sameTitleDiscover = () => discoverExport({
  research: [
    research("0091", "unreviewed", { title: SAME }),
    research("0092", "reviewed", { title: SAME, findings: [finding("f1", true), finding("f2", false)] }),
    research("0093", "unreviewed", { title: SAME }),
  ],
});
const rowLines = (row: Node) => texts(hosts(row.props.children));

test("three research rows with the same title show three different ids, each with kind, and the chip is the kind, not the reason", async () => {
  const tree = await screen(() => exportOf([], 0), {}, { discover: sameTitleDiscover }).settle();
  const rows = cardRows(tree);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => rowText(r, 2)), [SAME, SAME, SAME], "the titles really are identical");
  // Order and set are the module's: type 8 by id, then type 9.
  assert.deepEqual(rows.map((r) => rowText(r, 3).split(" · ")[0]), ["0091", "0093", "0092"]);
  assert.equal(new Set(rows.map((r) => rowText(r, 3))).size, 3);
  // Research rows add the finding count the Discover view model already holds.
  assert.equal(rowText(rows[2]!, 3), "0092 · 2 findings, 1 unsourced");
  for (const row of rows) {
    const lines = rowLines(row);
    assert.equal(lines.at(-1), "Research");
    for (const reason of lines.slice(0, -3)) assert.notEqual(lines.at(-1), reason);
    assert.ok(!Object.values(TYPE_LABELS).includes(lines.at(-1)!), "the chip no longer prints a reason-type name");
  }
});

test("a decision row shows its id and date, a feature and a task row show the scoped id, a proposal row shows its PR number", async () => {
  const s = screen(() => exportOf([ready("0003"), ...review(1).map(task)], 0, { features: [feature("0094")] }), {}, {
    discover: () => discoverExport({ decisions: [decision("0050", "proposed")] }), proposals: () => pending(reviewPr(17, "0003")),
  });
  const rows = cardRows(await s.settle());
  const byKind = Object.fromEntries(rows.map((r) => [rowLines(r).at(-1)!, rowText(r, 3)]));
  assert.equal(byKind["Task"], "netlens/0001");
  assert.equal(byKind["Proposal"], "#17");
  assert.equal(byKind["Decision"], "0050 · No decision date");
  assert.equal(byKind["Feature"], "netlens/0094");
});

test("the accessibility label of every row names the kind, id, title and reason", async () => {
  const tree = await screen(() => exportOf([], 0), {}, { discover: sameTitleDiscover }).settle();
  const labels = cardRows(tree).map((r) => String(r.props.accessibilityLabel));
  assert.deepEqual(labels, [
    "Research. 0091. ChatGPT research. Research not source-reviewed (AI-generated)",
    "Research. 0093. ChatGPT research. Research not source-reviewed (AI-generated)",
    "Research. 0092. ChatGPT research. Reviewed, but finding f2 has no source",
  ]);
  assert.equal(new Set(labels).size, 3);
});

test("a hostile or very long id and title is sanitized and truncated before it is shown, in the label too", async () => {
  const hostile = "00\u202e91\u200b\u0007" + "9".repeat(400);
  const title = "Evil\u202e\u0000 title " + "x".repeat(500);
  const tree = await screen(() => exportOf([], 0), {}, { discover: () => discoverExport({ research: [research(hostile, "unreviewed", { title })] }) }).settle();
  const row = cardRows(tree)[0]!;
  const shown = rowLines(row).join("\n") + String(row.props.accessibilityLabel);
  assert.doesNotMatch(shown, /[\u202e\u200b\u0000\u0007]/u);
  assert.ok(rowText(row, 2).length <= 200, "title is capped");
  assert.ok(rowText(row, 3).split(" · ")[0]!.length <= 256, "id is capped");
  assert.equal(rowText(row, 3).startsWith("0091"), true);
});

test("the card itself sanitizes a hand-built row, so raw id, title and detail never reach the screen", () => {
  const rt = hookRuntime();
  const { NeedsYouCard } = load("NeedsYouCard.tsx", { react: rt.react, "../shared/sanitize.ts": sanitizeModule, "./controls.tsx": load("controls.tsx") }) as { NeedsYouCard: unknown };
  const row = {
    key: "k", kind: "research", type: 8, typeLabel: "Research not reviewed", kindLabel: "Research", types: [8], id: "0001\u202e" + "7".repeat(400), linkId: null, proposal: null,
    title: "T\u202e" + "t".repeat(500), detail: "d\u0007".repeat(400), reasons: ["Research not source-reviewed (AI-generated)"],
  };
  const tree = rt.render(NeedsYouCard, { styles: styles.makeStyles(sentinelTheme, { compact: true }), queue: { rows: [row], blockedCount: 0, partial: false, sourcesMissing: 0, incomplete: false }, discoverState: "ok", proposalsState: "ok", exportedAtText: "just now", onOpenRow: () => {}, onShowBlocked: () => {}, onOpenSettings: () => {}} as unknown as Props);
  const r = tree.find((n) => n.type === "Pressable")!;
  const out = rowLines(r).join("\n") + String(r.props.accessibilityLabel);
  assert.doesNotMatch(out, /[\u202e\u0007]/u);
  assert.ok(rowText(r, 2).length <= 200);
  assert.ok(rowText(r, 3).length <= 256 * 2 + 3);
});

// Proposals that no detail screen follows (decision, source review, Brainstorm, acceptance and dependency edits).
const followed = (...proposals: object[]) => ({ ...pending(...proposals), repository: "example/project" });
const NUMBERED = { decision: "Decision 0050", "source-review": "Research 0050", brainstorm: "Research 0050 and proposed roadmap" };
const pullUrl = (n: number) => `https://github.com/example/project/pull/${n}`;

test("each followed proposal is a row that opens its pull request, one check per Planning refresh and nothing opened by itself", async () => {
  const log: string[] = [];
  const opened: string[] = [];
  const delays: number[] = [];
  const plan = exportOf([ready("0003")], 0, { features: [{ id: `${P}/0092`, title: "Feature 92", outcome: null, status: "planned", state: "ready", tasks: [], architecture: [] }] });
  const s = screen(() => plan, {}, { log, opened, delays, proposals: () => followed(
    ...Object.keys(NUMBERED).map((kind, i) => ({ kind, subject: "0050", number: 31 + i, state: "draft" })),
    { kind: "task", subject: `${P}/0003`, fields: ["acceptance"], number: 34, state: "open" }, { kind: "feature", subject: `${P}/0092`, fields: ["acceptance"], number: 35, state: "open" },
    { kind: "task", subject: `${P}/0404`, fields: ["depends_on"], number: 36, state: "open" }) });
  let tree = await s.settle();
  press(tree, "Show all 6");
  tree = await s.settle();
  assert.deepEqual([...titles(tree)], [...Object.values(NUMBERED), "Task 0003", "Feature 92", `${P}/0404`]);
  assert.deepEqual(opened, []);
  const rows = cardRows(tree);
  for (const [i, row] of rows.entries()) {
    assert.match(String(row.props.accessibilityLabel), /Opens the pull request on GitHub$/);
    assert.ok((row.props.style as { minHeight: number }).minHeight >= 48);
    (row.props.onPress as () => void)();
    await s.flush();
    assert.equal(opened.at(-1), pullUrl(31 + i));
  }
  assert.equal(rowText(rows[3]!, 3), `#34 · ${P}/0003`);
  assert.equal(opened.length, 6);
  assert.equal(count(log, "proposals.pending"), 1);
  assert.deepEqual(delays, []);
  press(await s.settle(), "Refresh");
  await s.settle();
  assert.equal(count(log, "proposals.pending"), 2);
});

test("an unreadable followed proposal is a row that says so, never merged or closed; a refresh that reads it replaces it", async () => {
  let state = "unavailable";
  const s = screen(() => exportOf([ready("0003")]), {}, { proposals: () => followed({ kind: "decision", subject: "0050", number: 31, state }) });
  const tree = await s.settle();
  const [reason] = texts(hosts(cardRows(tree)[0]!.props.children));
  assert.equal(reason, "The status of your decision proposal PR #31 could not be read. Open it on GitHub to check");
  assert.ok(texts(tree).includes(PROPOSAL_FAILED));
  state = "open";
  press(tree, "Refresh");
  assert.match(texts(hosts(cardRows(await s.settle())[0]!.props.children))[0]!, /^Your decision proposal PR #31 is open\./);
});

test("when GitHub cannot be opened the row shows the address to copy, until a tap that works", async () => {
  let fails = true;
  const s = screen(() => exportOf([ready("0003")]), {}, { opened: [], openFails: () => fails, proposals: () => followed({ kind: "decision", subject: "0050", number: 31, state: "open" }) });
  pressRow(await s.settle(), "Decision 0050");
  let tree = await s.settle();
  assert.ok(texts(tree).includes("Could not open GitHub. Use this link."));
  assert.equal(tree.find((n) => n.type === "Text" && texts([n])[0] === pullUrl(31))!.props.selectable, true);
  fails = false;
  pressRow(tree, "Decision 0050");
  tree = await s.settle();
  assert.ok(!texts(tree).includes(pullUrl(31)));
});

// Merged proposals whose change is not known to be in the workspace.
const BEHIND = "This merged change is not in the workspace yet. Pull the workspace on the host, then tap Refresh.";
const UNKNOWN = "It could not be told whether the workspace has this merged change.";
const MERGED_KINDS: [string, object, string][] = [
  ["proposal PR", { kind: "review", subject: `${P}/0003` }, "Task 0003"],
  ["proposal PR", { kind: "milestone", subject: `${P}/m1` }, "First"],
  ["decision proposal PR", { kind: "decision", subject: "0050" }, "Decision 0050"],
  ["source review PR", { kind: "source-review", subject: "0007" }, "Research 0007"],
  ["Brainstorm proposal PR", { kind: "brainstorm", subject: "0008" }, "Research 0008 and proposed roadmap"],
  ["acceptance list edit PR", { kind: "task", subject: `${P}/0003`, fields: ["acceptance"] }, "Task 0003"],
  ["dependency edit PR", { kind: "task", subject: `${P}/0003`, fields: ["depends_on"] }, "Task 0003"],
  ["acceptance list edit PR", { kind: "feature", subject: `${P}/0001`, fields: ["acceptance"] }, "Feature one"],
];
const withMilestone = () => exportOf([ready("0003")], 0, {
  features: [{ id: `${P}/0001`, title: "Feature one", status: "planned", state: "planned", outcome: "", tasks: [], architecture: [] }],
  roadmap: { complete: true, omitted: { milestones: 0, task_details: 0, feature_details: 0 }, task_details: [], feature_details: [],
    milestones: [{ id: `${P}/m1`, title: "First", outcome: "O", horizon: "now", target_date: null, task_ids: [`${P}/0003`], feature_ids: [`${P}/0001`], checkpoints: [] }] },
});

test("every kind of merged proposal says that its change is not in the workspace and what to do; one that cannot be told says so", async () => {
  for (const [name, entry, title] of MERGED_KINDS) for (const [workspace, note] of [["behind", BEHIND], ["unknown", UNKNOWN]] as const) {
    const s = screen(withMilestone, {}, { proposals: () => pending({ ...entry, number: 41, state: "merged", workspace }) });
    const tree = await s.settle();
    const row = cardRows(tree)[0]!;
    assert.equal(rowTitle(row), title);
    const [reason] = texts(hosts(row.props.children));
    assert.ok(reason!.startsWith(`Your ${name} #41 is merged on GitHub. ${note}`), reason);
    assert.ok(reason!.includes("Pull the workspace on the host, then tap Refresh."), reason);
    assert.ok(reason!.endsWith("A merged PR is not human acceptance"));
    // Large text: the row grows, because neither it nor its reason has a fixed height or a line limit.
    assert.equal(hosts(row.props.children)[0]!.props.numberOfLines, undefined);
    assert.equal((row.props.style as { height?: number }).height, undefined);
    assert.ok((row.props.style as { minHeight: number }).minHeight >= 48);
    assert.ok(!texts(tree).includes(CALM));
  }
});

test("a merged proposal opens its record, never GitHub, and a refresh after the pull removes the row and keeps the place", async () => {
  for (const [, entry, title] of MERGED_KINDS) {
    const { kind, subject } = entry as { kind: string; subject: string };
    const seen: { milestone: Props | null } = { milestone: null };
    const opened: string[] = [];
    let pulled = false;
    const s = screen(withMilestone, { "./MilestoneView.tsx": { MilestoneView: (p: Props) => ((seen.milestone = p), { type: "MilestoneStub", props: {} }) } },
      { opened, proposals: () => (pulled ? pending() : pending({ ...entry, number: 41, state: "merged", workspace: "behind" })) });
    pressRow(await s.settle(), title);
    let tree = await s.settle();
    const place = () => kind === "review" ? (texts(tree).includes("Back to list") ? (s.seen.trace!.task as { id: string }).id : null)
      : tree.some((n) => n.type === "MilestoneStub") ? seen.milestone!.focus
      : tree.some((n) => n.type === "DiscoverViewStub") ? JSON.stringify([s.seen.discover!.focusDecision, s.seen.discover!.focusResearch, s.seen.discover!.awaited]) : null;
    const wanted = kind === "review" ? subject : kind === "decision" ? JSON.stringify([subject, null, true]) : kind === "source-review" || kind === "brainstorm" ? JSON.stringify([null, subject, true]) : `${P}/m1`;
    assert.equal(place(), wanted, kind);
    pulled = true;
    if (tree.some((n) => n.type === "DiscoverViewStub")) (s.seen.discover!.onRefreshed as () => void)();
    else press(tree, "Refresh");
    tree = await s.settle();
    assert.equal(place(), wanted, `${kind} after the refresh`);
    press(tree, kind === "review" ? "Back to list" : "Board");
    tree = await s.settle();
    assert.deepEqual([...titles(tree)], [], kind);
    assert.deepEqual(opened, []);
  }
});

test("a merged record does not follow the person to another tab", async () => {
  const s = screen(withMilestone, {}, { proposals: () => pending({ kind: "decision", subject: "0050", number: 41, state: "merged", workspace: "behind" }) });
  pressRow(await s.settle(), "Decision 0050");
  press(await s.settle(), "Board");
  press(await s.settle(), "Discover");
  await s.settle();
  assert.deepEqual([s.seen.discover!.focusDecision, s.seen.discover!.focusResearch, s.seen.discover!.awaited], [null, null, false]);
});

test("a merged task edit whose task is in no milestone opens the task", async () => {
  const s = screen(() => exportOf([ready("0003")]), {}, { proposals: () => pending({ kind: "task", subject: `${P}/0003`, fields: ["acceptance"], number: 41, state: "merged", workspace: "behind" }) });
  pressRow(await s.settle(), "Task 0003");
  assert.ok(texts(await s.settle()).includes("Back to list"));
});
