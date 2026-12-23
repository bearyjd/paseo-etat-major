import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as contracts from "../shared/contracts.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as links from "../client/links.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Node, type Props } from "./ui-harness.ts";

const GET = "etat-major.discover.get";
const REFRESH = "etat-major.discover.refresh";
const recorded = () => DiscoverPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/harbor-discover.json", import.meta.url), "utf8")));
const ok = (data = recorded()) => ({ ok: true, data, exportedAt: new Date().toISOString(), version: "0.1.0" });
const failed = (code: string) => ({ ok: false, code });

// A hooks runtime plus a useRpc that records the contract name of every call.
function host(reply: (name: string) => unknown) {
  const rt = hookRuntime();
  const calls: string[] = [];
  const client = { useSettings: () => ({ status: "ready", revision: "1", values: {} }), useRpc: (c: { name: string }) => async () => (calls.push(c.name), reply(c.name)) };
  const modules = {
    react: rt.react,
    "@getpaseo/plugin/client": client,
    "../shared/contracts.ts": contracts,
    "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel,
    "./controls.tsx": load("controls.tsx"),
    "./links.ts": links,
    "./trace-view-model.ts": traceModel,
    "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
  };
  return { rt, calls, modules };
}

function discoverView(reply: (name: string) => unknown, exportLane?: <T>(job: () => Promise<T>) => Promise<T>, extra: Props = {}) {
  const h = host(reply);
  const { DiscoverView } = load("DiscoverView.tsx", {
    ...(exportLane ? { "./planning-features.ts": { useExportLane: () => exportLane } } : {}),
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: () => null },
    "./DecisionPropose.tsx": { DecisionPropose: (p: Props) => ({ type: "Text", props: { children: `decision form ${String(p.revision)}` } }) },
    "./ResearchReview.tsx": { ResearchReview: (p: Props) => ({ type: "Text", props: { children: `review form ${String((p.row as { id: string }).id)} ${String(p.revision)}` } }) },
    ...h.modules,
    "./discover-view-model.ts": discoverModel,
    "./DiscoverBoard.tsx": load("DiscoverBoard.tsx", { "./controls.tsx": h.modules["./controls.tsx"], "./trace-view-model.ts": traceModel }),
    "./TraceSections.tsx": { DeliverySection: () => null },
  });
  const opened: string[] = [];
  const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact: true }), nowMs: Date.now(), onOpenSettings: () => opened.push("settings"), ...extra };
  return { ...h, opened, render: () => h.rt.render(DiscoverView, props), settle: () => h.rt.settle(DiscoverView, props) };
}
const alerts = (tree: Node[]) => tree.filter((n) => n.props.accessibilityRole === "alert").map((n) => texts(hosts(n.props.children)));

test("DiscoverView says it is loading, calls get once, then draws the records", async () => {
  const v = discoverView(() => ok());
  assert.ok(texts(v.render()).includes("Loading the Discover export."));
  const tree = await v.settle();
  assert.deepEqual(v.calls, [GET]);
  assert.ok(texts(tree).includes("Status: Rejected"));
  assert.equal(texts(tree).includes("Loading the Discover export."), false);
  assert.deepEqual(alerts(tree), []);
});

test("Discover waits for the screen's exporter before fetching records", async () => {
  let finishPlanning!: () => void;
  const planning = new Promise<void>(resolve => { finishPlanning = resolve; });
  const view = discoverView(() => ok(), async job => { await planning; return job(); });
  assert.ok(texts(await view.settle()).includes("Loading the Discover export."));
  assert.deepEqual(view.calls, []);
  finishPlanning();
  assert.ok(texts(await view.settle()).includes("Status: Rejected"));
  assert.deepEqual(view.calls, [GET]);
});

test("DiscoverView Try again calls refresh, not get", async () => {
  const v = discoverView(() => ok());
  press(await v.settle(), "Refresh");
  await v.settle();
  assert.deepEqual(v.calls, [GET, REFRESH]);
});

test("DiscoverView shows failed and omitted records as an alert", async () => {
  const data = recorded();
  data.issue_count = 2;
  data.omitted_decisions = 1;
  data.omitted_research = 3;
  const v = discoverView(() => ok(data));
  assert.deepEqual(alerts(await v.settle()), [[
    "2 issues found in research or decision records. Run etat-major workspace validate on the host for details.",
    "1 decision is not included in this export.",
    "3 research records are not included in this export.",
  ]]);
});

test("DiscoverView shows the Discover wording of an error", async () => {
  const v = discoverView(() => failed("EXPORT_FAILED"));
  const all = texts(await v.settle());
  const { sentence, hint } = discoverModel.discoverErrorView("EXPORT_FAILED");
  assert.ok(all.includes(sentence), sentence);
  assert.ok(all.includes(hint), hint);
  assert.equal(all.includes("Open Settings"), false);
});

test("DiscoverView shows the sentence for the reason an executable was refused", async () => {
  const v = discoverView(() => ({ ok: false, code: "EXE_INVALID", reason: "WRONG_OWNER" }));
  const all = texts(await v.settle());
  const { sentence, hint } = discoverModel.discoverErrorView("EXE_INVALID", "WRONG_OWNER");
  assert.notEqual(sentence, discoverModel.discoverErrorView("EXE_INVALID").sentence);
  assert.ok(all.includes(sentence), sentence);
  assert.ok(all.includes(hint), hint);
});

test("DiscoverView offers Settings when not configured", async () => {
  const v = discoverView(() => failed("NOT_CONFIGURED"));
  press(await v.settle(), "Open Settings");
  assert.deepEqual(v.opened, ["settings"]);
});

test("DiscoverView keeps the records and says why when a refresh fails", async () => {
  const v = discoverView((name) => (name === GET ? ok() : failed("BUSY")));
  press(await v.settle(), "Refresh");
  const tree = await v.settle();
  assert.ok(texts(tree).includes("Status: Rejected"));
  assert.equal(alerts(tree)[0]![0], discoverModel.discoverErrorView("BUSY").sentence);
});

test("the Planning screen switches to the Discover view and back, and from there to settings", async () => {
  const h = host(() => failed("NOT_CONFIGURED"));
  let discoverProps: Props = {};
  const { PlanningScreen } = load(
    "PlanningScreen.tsx",
    {
      ...h.modules,
      "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
      "./DiscoverView.tsx": { DiscoverView: (p: Props) => ((discoverProps = p), { type: "DiscoverViewStub", props: {} }) },
      "./TraceSections.tsx": { TaskTraceSection: () => null },
      "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
      "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
      "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
      "./BrainstormWalk.tsx": { BrainstormView: () => ({ type: "BrainstormStub", props: {} }) },
      "./SettingsPage.tsx": { SettingsPage: () => ({ type: "SettingsPageStub", props: {} }) },
      "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
      "./project-switch.ts": projectSwitch,
      "./MilestoneView.tsx": { MilestoneView: () => null },
      "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
      "./styles.ts": styles,
      "./summary-store.ts": summaryStore,
    },
    { setInterval: () => 0, clearInterval: () => {} },
  );
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  const shows = (tree: Node[], type: string) => tree.some((n) => n.type === type);

  let tree = await h.rt.settle(PlanningScreen, props);
  assert.equal(shows(tree, "DiscoverViewStub"), false);
  press(tree, "Discover");
  tree = await h.rt.settle(PlanningScreen, props);
  assert.ok(shows(tree, "DiscoverViewStub"));
  assert.equal(typeof discoverProps.nowMs, "number");
  assert.equal(texts(tree).includes("Try again"), false, "the planning refresh button is not shown on Discover");

  press(tree, "Board");
  tree = await h.rt.settle(PlanningScreen, props);
  assert.equal(shows(tree, "DiscoverViewStub"), false);

  press(tree, "Discover");
  await h.rt.settle(PlanningScreen, props);
  (discoverProps.onOpenSettings as () => void)();
  assert.ok(shows(await h.rt.settle(PlanningScreen, props), "SettingsPageStub"));
});

test("Planning warns when État-major has changed records since the export, and stays quiet otherwise", async () => {
  const planningPayload = PlanningPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/harbor-prs.json", import.meta.url), "utf8")));
  let changed: unknown = { ok: true, changed: 2 };
  const h = host((name) => (name === "etat-major.planning.changes" ? changed : { ok: true, data: planningPayload, exportedAt: new Date().toISOString(), version: "0.6.0" }));
  const { PlanningScreen } = load(
    "PlanningScreen.tsx",
    {
      ...h.modules,
      "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
      "./DiscoverView.tsx": { DiscoverView: () => null },
      "./TraceSections.tsx": { TaskTraceSection: () => null },
      "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
      "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
      "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
      "./BrainstormWalk.tsx": { BrainstormView: () => ({ type: "BrainstormStub", props: {} }) },
      "./SettingsPage.tsx": { SettingsPage: () => null },
      "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
      "./project-switch.ts": projectSwitch,
      "./MilestoneView.tsx": { MilestoneView: () => null },
      "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
      "./styles.ts": styles,
      "./summary-store.ts": summaryStore,
    },
    { setInterval: () => 0, clearInterval: () => {} },
  );
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  await h.rt.settle(PlanningScreen, props);
  let tree = await h.rt.settle(PlanningScreen, props);
  assert.ok(h.calls.includes("etat-major.planning.changes"));
  assert.ok(texts(tree).includes("État-major has 2 changed records since this export."));
  assert.ok(texts(tree).includes("Tap Refresh to load them."));
  changed = { ok: false };
  press(tree, "Refresh");
  await h.rt.settle(PlanningScreen, props);
  tree = await h.rt.settle(PlanningScreen, props);
  assert.equal(texts(tree).some((t) => t.includes("changed record")), false);
});

test("Brainstorm opens from Planning or Discover, hides the other navigation and closes back to where it was", async () => {
  const h = host(() => failed("NOT_CONFIGURED"));
  let close = () => {};
  const { PlanningScreen } = load(
    "PlanningScreen.tsx",
    {
      ...h.modules,
      "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
      "./BrainstormWalk.tsx": { BrainstormView: (p: Props) => ((close = p.onClose as () => void), { type: "BrainstormStub", props: {} }) },
      "./DiscoverView.tsx": { DiscoverView: () => ({ type: "DiscoverViewStub", props: {} }) },
      "./TraceSections.tsx": { TaskTraceSection: () => null },
      "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
      "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
      "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
      "./SettingsPage.tsx": { SettingsPage: () => null },
      "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
      "./project-switch.ts": projectSwitch,
      "./MilestoneView.tsx": { MilestoneView: () => null },
      "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
      "./styles.ts": styles,
      "./summary-store.ts": summaryStore,
    },
    { setInterval: () => 0, clearInterval: () => {} },
  );
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  for (const from of ["planning", "discover"]) {
    let tree = await h.rt.settle(PlanningScreen, props);
    if (from === "discover") {
      press(tree, "Discover");
      tree = await h.rt.settle(PlanningScreen, props);
    }
    press(tree, "Brainstorm");
    tree = await h.rt.settle(PlanningScreen, props);
    assert.ok(tree.some((n) => n.type === "BrainstormStub"));
    assert.equal(tree.some((n) => n.type === "Pressable"), false);
    close();
    tree = await h.rt.settle(PlanningScreen, props);
    assert.equal(tree.some((n) => n.type === "BrainstormStub"), false);
    assert.equal(tree.some((n) => n.type === "DiscoverViewStub"), from === "discover");
  }
});

test("switching project reloads the planning export and drops an answer for the one left", async () => {
  const planningPayload = PlanningPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/harbor-prs.json", import.meta.url), "utf8")));
  const exported = () => ({ ok: true, data: planningPayload, exportedAt: new Date().toISOString(), version: "0.6.0" });
  let values = { executable: "/bin/em", workspace: "/a", project: "harbor" };
  const waiting: Array<(r: unknown) => void> = [];
  const h = host((name) => (name === "etat-major.planning.get" ? new Promise((resolve) => waiting.push(resolve)) : { ok: false }));
  const { PlanningScreen } = load(
    "PlanningScreen.tsx",
    {
      ...h.modules,
      "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", values }), useRpc: (h.modules["@getpaseo/plugin/client"] as { useRpc: unknown }).useRpc },
      "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
      "./DiscoverView.tsx": { DiscoverView: () => null },
      "./TraceSections.tsx": { TaskTraceSection: () => null },
      "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
      "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
      "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
      "./BrainstormWalk.tsx": { BrainstormView: () => null },
      "./SettingsPage.tsx": { SettingsPage: () => null },
      "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
      "./project-switch.ts": projectSwitch,
      "./MilestoneView.tsx": { MilestoneView: () => null },
      "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
      "./styles.ts": styles,
      "./summary-store.ts": summaryStore,
    },
    { setInterval: () => 0, clearInterval: () => {} },
  );
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  await h.rt.settle(PlanningScreen, props);
  assert.equal(waiting.length, 1);
  values = { executable: "/bin/em", workspace: "/b", project: "quay" };
  await h.rt.settle(PlanningScreen, props);
  // Exporters run one at a time: the other project is asked for once the export still running has answered.
  assert.equal(waiting.length, 1, "the other project waits for the running export");
  waiting[0]!(exported());
  let tree = await h.rt.settle(PlanningScreen, props);
  assert.equal(waiting.length, 2, "the other project is asked for");
  assert.ok(texts(tree).includes("Loading the planning export."), "the late answer for the old project is not shown");
  waiting[1]!({ ok: false, code: "NOT_CONFIGURED" });
  tree = await h.rt.settle(PlanningScreen, props);
  assert.equal(texts(tree).includes("Loading the planning export."), false);
});

test("a first pick, with no project configured before, reloads the board", async () => {
  let values: Record<string, string> = { executable: "/bin/em" };
  const h = host(() => failed("NOT_CONFIGURED"));
  const { PlanningScreen } = load(
    "PlanningScreen.tsx",
    {
      ...h.modules,
      "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", values }), useRpc: (h.modules["@getpaseo/plugin/client"] as { useRpc: unknown }).useRpc },
      "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
      "./DiscoverView.tsx": { DiscoverView: () => null },
      "./TraceSections.tsx": { TaskTraceSection: () => null },
      "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
      "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
      "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
      "./BrainstormWalk.tsx": { BrainstormView: () => null },
      "./SettingsPage.tsx": { SettingsPage: () => null },
      "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
      "./project-switch.ts": projectSwitch,
      "./MilestoneView.tsx": { MilestoneView: () => null },
      "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
      "./styles.ts": styles,
      "./summary-store.ts": summaryStore,
    },
    { setInterval: () => 0, clearInterval: () => {} },
  );
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  await h.rt.settle(PlanningScreen, props);
  values = { executable: "/bin/em", workspace: "/b", project: "quay" };
  await h.rt.settle(PlanningScreen, props);
  assert.equal(h.calls.filter((c) => c === "etat-major.planning.get").length, 2);
});

test("DiscoverView offers the decision form with the settings revision, and the review form under an open research record", async () => {
  const v = discoverView(() => ok());
  const list = await v.settle();
  assert.ok(texts(list).includes("decision form 1"));
  assert.ok(!texts(list).some((t) => t.startsWith("review form")));
  const data = recorded();
  press(list, `Research ${data.research.length}`);
  press(await v.settle(), data.research[0]!.title);
  assert.ok(texts(await v.settle()).includes(`review form ${data.research[0]!.id} 1`));
});

test("DiscoverView hands the brief the configured project and this host's navigation to send to, and nothing without navigation", async () => {
  for (const withSend of [true, false]) {
    const h = host(() => ok());
    const seen: Props[] = [];
    const openAgent = () => {};
    const { DiscoverView } = load("DiscoverView.tsx", {
      "./ProjectResearchBrief.tsx": { ProjectResearchBrief: (p: Props) => (seen.push(p), null) },
      "./DecisionPropose.tsx": { DecisionPropose: () => null },
      "./ResearchReview.tsx": { ResearchReview: () => null },
      ...h.modules,
      "@getpaseo/plugin/client": { ...(h.modules["@getpaseo/plugin/client"] as object), useSettings: () => ({ status: "ready", revision: "1", values: { project: "harbor" } }) },
      "./discover-view-model.ts": discoverModel,
      "./DiscoverBoard.tsx": load("DiscoverBoard.tsx", { "./controls.tsx": h.modules["./controls.tsx"], "./trace-view-model.ts": traceModel }),
      "./TraceSections.tsx": { DeliverySection: () => null },
    });
    const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact: true }), nowMs: Date.now(), onOpenSettings: () => {}, send: withSend ? { hostId: "host-1", openAgent } : null };
    await h.rt.settle(DiscoverView, props);
    const last = seen[seen.length - 1]!;
    assert.equal(last.version, ok().version, "the exporter version decides which brief kinds are offered");
    assert.deepEqual(withSend ? { ...(last.send as object) } : last.send, withSend ? { hostId: "host-1", openAgent, project: "harbor" } : null);
  }
});

test("DiscoverView draws one reload button: Refresh, and Try again while its load shows an error", async () => {
  const label = (tree: Node[]) => tree.filter((n) => n.type === "Pressable" && n.props.accessibilityRole === "button")
    .flatMap((n) => texts(hosts(n.props.children))).filter((l) => ["Refresh", "Try again", "Refreshing", "Trying again"].includes(l));
  assert.deepEqual(label(await discoverView(() => ok()).settle()), ["Refresh"]);
  assert.deepEqual(label(await discoverView(() => failed("TIMEOUT")).settle()), ["Try again"]);
});

// A record of a merged proposal: it is asked for before the workspace has it.
const without = (id: string) => { const data = recorded(); return ok({ ...data, decisions: data.decisions.filter((d) => d.id !== id), research: data.research.filter((r) => r.id !== id) }); };
for (const [what, prop, id] of [["decision", "focusDecision", "0002"], ["research record", "focusResearch", "0002"]] as const) {
  test(`a merged ${what} that is not in the export says what to do, and opens by itself after the refresh that brings it`, async () => {
    let pulled = false;
    let refreshed = 0;
    const v = discoverView(() => (pulled ? ok() : without(id)), undefined, { [prop]: id, awaited: true, onRefreshed: () => { refreshed += 1; } });
    const note = `${what === "decision" ? "Decision" : "Research record"} ${id} is not in this export yet. Pull the workspace on the host, then tap Refresh. It opens here once the export has it.`;
    let tree = await v.settle();
    assert.ok(texts(tree).includes(note));
    press(tree, "Refresh");
    tree = await v.settle();
    assert.ok(texts(tree).includes(note), "refreshed before the pull: still waiting");
    pulled = true;
    press(tree, "Refresh");
    tree = await v.settle();
    assert.ok(!texts(tree).includes(note));
    assert.ok(texts(tree).includes("Back to list"));
    if (what === "decision") assert.ok(texts(tree).some((line) => line.startsWith("Should Harbor send a text message")));
    else assert.ok(texts(tree).includes("review form 0002 1"));
    assert.equal(refreshed, 2);
  });
}

test("choosing another section stops waiting for a merged record", async () => {
  let pulled = false;
  const v = discoverView(() => (pulled ? ok() : without("0002")), undefined, { focusDecision: "0002", awaited: true });
  const tab = (await v.settle()).find((n) => n.props.accessibilityRole === "tab" && texts(hosts(n.props.children)).some((t) => t.startsWith("Research")))!;
  (tab.props.onPress as () => void)();
  pulled = true;
  press(await v.settle(), "Refresh");
  assert.ok(!texts(await v.settle()).includes("Back to list"));
});

const openResearch = async (v: ReturnType<typeof discoverView>, at: number) => {
  const data = recorded();
  press(await v.settle(), `Research ${data.research.length}`);
  press(await v.settle(), data.research[at]!.title);
  return v.settle();
};

test("a reviewed finding offers a draft; an unreviewed or superseded record says why not", async () => {
  const drafts: { ref: string }[] = [];
  const v = discoverView(() => ok(), undefined, { onDraft: (cite: { ref: string }) => drafts.push(cite) });
  const tree = await openResearch(v, 0);
  press(tree, "Draft from this finding");
  assert.deepEqual(drafts.map((d) => d.ref), ["research:0001#f1"]);
  const offer = tree.find((n) => n.type === "Pressable" && n.props.accessibilityLabel === "Draft a feature or milestone from finding f1")!;
  assert.ok((offer.props.style as { minHeight: number }).minHeight >= 48);
  for (const [at, word] of [[1, "unreviewed"], [2, "superseded"]] as const) {
    const blocked = texts(await openResearch(discoverView(() => ok(), undefined, { onDraft: () => {} }), at));
    assert.ok(blocked.some((t) => t.startsWith(`This record is ${word}, so its findings cannot start a draft.`)), word);
    assert.ok(!blocked.includes("Draft from this finding"));
  }
});

test("returning opens the same record with the finding marked, and says when it is gone", async () => {
  const shown: unknown[] = [];
  const back = { focusResearch: "0001", focusFinding: "f1", onDraft: () => {}, onFindingShown: (node: unknown) => shown.push(node) };
  const tree = await discoverView(() => ok(), undefined, back).settle();
  assert.ok(texts(tree).includes(recorded().research[0]!.title));
  const marked = tree.filter((n) => typeof n.props.onLayout === "function");
  assert.equal(marked.length, 1);
  assert.equal(texts(hosts(marked[0]!.props.children))[0], "You came from this finding.");
  const node = {};
  (marked[0]!.props.ref as (n: unknown) => void)(node);
  (marked[0]!.props.onLayout as () => void)();
  assert.deepEqual(shown, [node]);

  const data = recorded();
  const without = { ...data, research: data.research.map((r) => ({ ...r, findings: [] })) };
  assert.ok(texts(await discoverView(() => ok(without), undefined, back).settle()).includes("Finding f1 is no longer in research 0001."));
  assert.ok(texts(await discoverView(() => ok({ ...data, research: [] }), undefined, back).settle()).includes("Research record 0001 is not in this export."));
});

test("a draft from a finding opens Brainstorm with its citation at the top, and closing scrolls back to that finding once", async () => {
  const h = host(() => failed("NOT_CONFIGURED"));
  let walkProps: Props = {};
  let discoverProps: Props = {};
  const { PlanningScreen } = load("PlanningScreen.tsx", {
    ...h.modules,
    "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "./BrainstormWalk.tsx": { BrainstormView: (p: Props) => ((walkProps = p), { type: "BrainstormStub", props: {} }) },
    "./DiscoverView.tsx": { DiscoverView: (p: Props) => ((discoverProps = p), { type: "DiscoverViewStub", props: {} }) },
    "./TraceSections.tsx": { TaskTraceSection: () => null },
    "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
    "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
    "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
    "./SettingsPage.tsx": { SettingsPage: () => null },
    "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
    "./project-switch.ts": projectSwitch,
    "./MilestoneView.tsx": { MilestoneView: () => null },
    "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
    "./styles.ts": styles,
    "./summary-store.ts": summaryStore,
  }, { setInterval: () => 0, clearInterval: () => {} });
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  const settle = () => h.rt.settle(PlanningScreen, props);
  const scrolls: number[] = [];
  press(await settle(), "Discover");
  let tree = await settle();
  const scroller = tree.find((n) => n.type === "ScrollView")!;
  (scroller.props.ref as { current: unknown }).current = { scrollTo: (o: { y: number }) => scrolls.push(o.y) };
  (hosts(scroller.props.children)[0]!.props.ref as { current: unknown }).current = {};
  assert.equal(discoverProps.focusResearch, null);

  const cite = { ref: "research:0001#f1", researchId: "0001", findingId: "f1" };
  (discoverProps.onDraft as (c: unknown) => void)(cite);
  tree = await settle();
  assert.ok(tree.some((n) => n.type === "BrainstormStub"));
  assert.equal(walkProps.cite, cite);
  assert.deepEqual(scrolls, [0]);
  (walkProps.onClose as () => void)();
  tree = await settle();
  assert.ok(tree.some((n) => n.type === "DiscoverViewStub"));
  assert.deepEqual([discoverProps.focusResearch, discoverProps.focusFinding, discoverProps.focusDecision, discoverProps.awaited], ["0001", "f1", null, false]);
  const node = { measureLayout: (_to: unknown, done: (x: number, y: number) => void) => done(0, 640) };
  (discoverProps.onFindingShown as (n: unknown) => void)(node);
  (discoverProps.onFindingShown as (n: unknown) => void)(node);
  assert.deepEqual(scrolls, [0, 640], "later layout changes do not move the page");

  // Any other way into Brainstorm or Discover carries no citation.
  press(tree, "Brainstorm");
  await settle();
  assert.equal(walkProps.cite, null);
  (walkProps.onClose as () => void)();
  await settle();
  assert.equal(discoverProps.focusResearch, null);
});
