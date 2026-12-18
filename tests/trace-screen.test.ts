import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as contracts from "../shared/contracts.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as links from "../client/links.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, hosts, type Node, type Props } from "./ui-harness.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8"));
const envelope = <T>(data: T) => ({ ok: true, data, exportedAt: new Date().toISOString(), version: "0.1.0" });
const planningReply = () => envelope(PlanningPayload.parse(read("harbor-prs.json")));
const discoverReply = () => envelope(DiscoverPayload.parse(read("harbor-discover.json")));
const reply = (name: string): unknown => (name.startsWith("etat-major.planning") ? planningReply() : discoverReply());
const themed = styles.makeStyles(sentinelTheme, { compact: true });

const controls = load("controls.tsx");
const boards = load("TraceBoards.tsx", { "./controls.tsx": controls, "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null } });
const planning = viewModel.buildPlanningVm(planningReply() as never);
const discover = discoverModel.buildDiscoverVm(discoverReply() as never);
const taskRow = traceModel.allTasks(planning).find((t) => t.task.id === "harbor/0003")!.task;

// A hooks runtime plus a useRpc that records the contract name of every call.
function host(answer: (name: string) => unknown) {
  const rt = hookRuntime();
  const calls: string[] = [];
  const modules = {
    react: rt.react,
    "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", revision: "1", values: {} }), useRpc: (c: { name: string }) => async () => (calls.push(c.name), answer(c.name)) },
    "../shared/contracts.ts": contracts,
    "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel,
    "./discover-view-model.ts": discoverModel,
    "./trace-view-model.ts": traceModel,
    "./links.ts": links,
    "./controls.tsx": controls,
    "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
  };
  return { rt, calls, modules };
}

function section(name: "TaskTraceSection" | "DeliverySection", props: Props, answer = reply) {
  const h = host(answer);
  const component = load("TraceSections.tsx", { ...h.modules, "./TraceBoards.tsx": boards })[name];
  const all = { styles: themed, nowMs: Date.now(), ...props };
  return { ...h, render: () => h.rt.render(component, all), settle: (updates: Props = {}) => h.rt.settle(component, { ...all, ...updates }) };
}

test("the task trace loads Discover once and follows the citation to its finding", async () => {
  const opened: string[] = [];
  const s = section("TaskTraceSection", { planning, task: taskRow, onOpenDecision: (id: string) => opened.push(id) });
  const first = texts(s.render());
  assert.ok(first.includes("Loading the Discover export."));
  assert.ok(first.includes("Flag silent sensors"), "the feature comes from Planning and shows at once");
  const tree = await s.settle();
  assert.deepEqual(s.calls, ["etat-major.discover.get"]);
  const all = texts(tree);
  for (const line of ["research:0001#f1", "Teams look first for sensors that stopped reporting.", "https://example.org/harbor/notes/1", "Status: Approved"]) {
    assert.ok(all.includes(line), line);
  }
  assert.ok(all.some((t) => t.startsWith("Discover exported ")));
  assert.ok(all.some((t) => t.startsWith("Not taken: Show raw timestamps only.")));
  press(tree, "Open decision 0001");
  assert.deepEqual(opened, ["0001"]);
});

test("a trace waits for its parent export and reports when its own request settles", async () => {
  let finish!: (result: unknown) => void;
  const response = new Promise((resolve) => { finish = resolve; });
  const activity: boolean[] = [];
  const props: Props = {
    planning,
    task: taskRow,
    onOpenDecision: () => {},
    onRunningChange: (running: boolean) => activity.push(running),
    paused: true,
  };
  const s = section("TaskTraceSection", props, () => response);
  await s.settle();
  assert.deepEqual(s.calls, []);
  await s.settle({ paused: false });
  assert.deepEqual(s.calls, ["etat-major.discover.get"]);
  assert.deepEqual(activity, [true]);
  await s.settle({ paused: true });
  await s.settle({ paused: false });
  assert.deepEqual(s.calls, ["etat-major.discover.get"]);
  finish(discoverReply());
  const tree = await s.settle({ paused: true });
  assert.deepEqual(activity, [true, false]);
  const retry = tree.find((node) => node.type === "Pressable" &&
    texts(hosts(node.props.children)).includes("Try Discover again"));
  assert.equal(retry?.props.disabled, true);
});

test("a failed Discover export leaves the links unknown, with the reason and a retry", async () => {
  const s = section("TaskTraceSection", { planning, task: taskRow, onOpenDecision: () => {} }, () => ({ ok: false, code: "DISCOVER_UNSUPPORTED" }));
  const tree = await s.settle();
  const all = texts(tree);
  assert.ok(all.includes(discoverModel.discoverErrorView("DISCOVER_UNSUPPORTED").sentence));
  assert.ok(all.some((t) => t.endsWith("The links that need this export are unknown, not absent.")));
  assert.equal(all.some((t) => t.startsWith("No decision")), false);
  press(tree, "Try Discover again");
  await s.settle();
  assert.deepEqual(s.calls, ["etat-major.discover.get", "etat-major.discover.refresh"]);
});

test("a stale export is announced", async () => {
  const s = section("TaskTraceSection", { planning, task: taskRow, onOpenDecision: () => {} }, () => ({ ...discoverReply(), exportedAt: "2020-01-01T00:00:00Z" }));
  assert.ok(texts(await s.settle()).some((t) => t.startsWith("Possibly stale:")));
});

test("the delivery section loads Planning and opens a task by its id", async () => {
  const opened: string[] = [];
  const s = section("DeliverySection", { decision: discover.decisions[0], onOpenTask: (id: string) => opened.push(id) });
  const tree = await s.settle();
  assert.deepEqual(s.calls, ["etat-major.planning.get"]);
  assert.ok(texts(tree).includes("Human acceptance: unverified"));
  assert.ok(texts(tree).includes("Human acceptance: recorded"));
  press(tree, "Open task harbor/0003");
  assert.deepEqual(opened, ["harbor/0003"]);
});

function planningScreen(params: Record<string, string> = {}, answer = reply) {
  const h = host(answer);
  const seen: { discover: Props | null; trace: Props | null } = { discover: null, trace: null };
  const { PlanningScreen } = load(
    "PlanningScreen.tsx",
    {
      ...h.modules,
      "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
      "./DiscoverView.tsx": { DiscoverView: (p: Props) => ((seen.discover = p), { type: "DiscoverViewStub", props: {} }) },
      "./TraceSections.tsx": { TaskTraceSection: (p: Props) => ((seen.trace = p), { type: "TraceStub", props: {} }) },
      "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
      "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: ({ canReview }: Props) => canReview ? { type: "ReviewStub", props: {} } : null },
      "./TaskAcceptance.tsx": { TaskAcceptance: () => ({ type: "AcceptanceStub", props: {} }) },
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
  const props: Props = { params, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  // This fixture has a task in Review, so the board now opens on Review. These tests were written for the
  // draft lane the board used to open on, so the first settle picks it as a user would.
  let landed = false;
  const settle = async () => {
    const tree = await h.rt.settle(PlanningScreen, props);
    if (landed || params.task) return tree;
    landed = true;
    const draft = tree.find((n) => n.props.accessibilityRole === "tab" && texts(hosts(n.props.children)).some((t) => t.startsWith("Draft ")));
    if (!draft) return tree;
    (draft.props.onPress as () => void)();
    return h.rt.settle(PlanningScreen, props);
  };
  return { seen, settle };
}

test("the sidebar return parameter restores the exact task and reports a missing task", async () => {
  const restored = planningScreen({ task: "harbor/0003" });
  assert.ok(texts(await restored.settle()).includes("Back to list"));
  assert.equal((restored.seen.trace?.task as { id: string }).id, "harbor/0003");
  const missing = await planningScreen({ task: "harbor/9999" }).settle();
  assert.ok(texts(missing).includes("Task harbor/9999 is not in this planning export."));
});

test("only a task in Review has review actions", async () => {
  const review = traceModel.allTasks(planning).find((row) => row.lane.state === "review")!;
  const reviewTree = await planningScreen({ task: review.task.id }).settle();
  assert.ok(reviewTree.some((node) => node.type === "ReviewStub"));
  assert.ok(reviewTree.some((node) => node.type === "AcceptanceStub"));
  const doneTree = await planningScreen({ task: "harbor/0001" }).settle();
  assert.ok(!doneTree.some((node) => node.type === "ReviewStub"));
  assert.ok(doneTree.some((node) => node.type === "AcceptanceStub"));
});
const openTaskRow = (tree: Node[], title: string) => press(tree, title);

test("the screen goes from a task to a decision and back to a task by id", async () => {
  const s = planningScreen();
  let tree = await s.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await s.settle();
  assert.ok(texts(tree).includes("Human acceptance: unverified"));
  assert.equal((s.seen.trace!.task as { id: string }).id, "harbor/0003");

  (s.seen.trace!.onOpenDecision as (id: string) => void)("0001");
  tree = await s.settle();
  assert.equal(s.seen.discover!.focusDecision, "0001");

  (s.seen.discover!.onOpenTask as (id: string) => void)("harbor/0001");
  tree = await s.settle();
  assert.ok(texts(tree).includes("Human acceptance: recorded"));
  assert.ok(texts(tree).includes("harbor/0001 · Done"));

  press(tree, "Back to list");
  tree = await s.settle();
  assert.ok(texts(tree).includes("Store each reading with its sensor id"), "back lands on the task's own lane");

  press(tree, "Discover");
  await s.settle();
  assert.equal(s.seen.discover!.focusDecision, null, "the Discover button opens the list, not an old decision");
});

test("refresh keeps a task opened from a lane focused by its project-qualified ID", async () => {
  const original = planningReply();
  const changed = planningReply();
  changed.data.tasks.reverse();
  const moved = changed.data.tasks.find(({ id }) => id === "harbor/0003")!;
  moved.state = "review";
  const screen = planningScreen({}, (name) => name === "etat-major.planning.refresh" ? changed : original);
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Back to list"));

  press(tree, "Try again");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("harbor/0003 · Review"));
  assert.ok(tree.some((node) => node.type === "ReviewStub"));
  assert.equal((screen.seen.trace!.task as { id: string }).id, "harbor/0003");
});

test("a duplicate task can be inspected by row only until the next export", async () => {
  const original = planningReply();
  const duplicate = original.data.tasks.find(({ id }) => id === "harbor/0003")!;
  original.data.tasks.push({ ...duplicate, title: "Duplicate sensor task" });
  const screen = planningScreen({}, (name) =>
    name === "etat-major.planning.refresh" ? { ...original, exportedAt: "2026-12-11T00:00:00Z" } : original);
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Back to list"));

  press(tree, "Try again");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Choose the task again after refreshing Planning."));
  assert.ok(!texts(tree).includes("Back to list"));
});

// A task whose ID is shared by two rows can only be opened by row, which pins the export it came from.
function duplicateReply(title = "Duplicate sensor task") {
  const reply = planningReply();
  const first = reply.data.tasks.find(({ id }) => id === "harbor/0003")!;
  reply.data.tasks.push({ ...first, title });
  return reply;
}

test("a task opened by row stays open after leaving Planning and coming back", async () => {
  const stable = duplicateReply();
  const screen = planningScreen({}, () => stable);
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Back to list"));

  press(tree, "Discover");
  tree = await screen.settle();
  press(tree, "Planning");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Back to list"), "navigation alone does not expire the task");
  assert.ok(!texts(tree).includes("Choose the task again after refreshing Planning."));
});

test("a task opened by row stays open when the time away crosses minutes of age text", async () => {
  const stable = { ...duplicateReply(), exportedAt: new Date(Date.now() - 30_000).toISOString() };
  const screen = planningScreen({}, () => stable);
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  press(tree, "Discover");
  tree = await screen.settle();
  const realNow = Date.now;
  Date.now = () => realNow() + 5 * 60_000;
  try {
    press(tree, "Planning");
    tree = await screen.settle();
  } finally {
    Date.now = realNow;
  }
  assert.ok(texts(tree).includes("Back to list"), "time passing alone does not expire the task");
  assert.ok(!texts(tree).includes("Choose the task again after refreshing Planning."));
});

test("a task opened by row still expires after navigation when a refresh changes the export", async () => {
  const original = duplicateReply();
  const changed = duplicateReply("Duplicate sensor task, revised");
  const screen = planningScreen({}, (name) => name === "etat-major.planning.refresh" ? changed : original);
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  press(tree, "Discover");
  tree = await screen.settle();
  press(tree, "Planning");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Back to list"));

  press(tree, "Try again");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Choose the task again after refreshing Planning."));
  assert.ok(!texts(tree).includes("Back to list"));
});

test("a task opened by row expires when a plain reload on navigation returns a changed export", async () => {
  const original = duplicateReply();
  const changed = duplicateReply("Duplicate sensor task, revised");
  let served = original;
  const screen = planningScreen({}, () => served);
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Back to list"));

  press(tree, "Discover");
  tree = await screen.settle();
  served = changed;
  press(tree, "Planning");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Choose the task again after refreshing Planning."), "a changed export replaces the vm");
  assert.ok(!texts(tree).includes("Back to list"));
});

test("an identical reload on navigation clears the banner from a failed refresh but keeps the open task", async () => {
  const stable = duplicateReply();
  let refreshFails = false;
  const screen = planningScreen({}, (name) => (refreshFails && name === "etat-major.planning.refresh" ? { ok: false, code: "BUSY" } : stable));
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  refreshFails = true;
  press(tree, "Try again");
  tree = await screen.settle();
  assert.ok(texts(tree).some((t) => t.includes("The board below is the last export that loaded.")), "failed refresh shows the banner");
  assert.ok(texts(tree).includes("Back to list"));

  press(tree, "Discover");
  tree = await screen.settle();
  press(tree, "Planning");
  tree = await screen.settle();
  assert.ok(!texts(tree).some((t) => t.includes("The board below is the last export that loaded.")), "a successful reload clears the banner");
  assert.ok(texts(tree).includes("Back to list"), "the open task stays open");
});

test("a forced refresh that returns an identical export still replaces the vm and expires a task opened by row", async () => {
  const stable = duplicateReply();
  const screen = planningScreen({}, () => stable);
  let tree = await screen.settle();
  openTaskRow(tree, "Sketch the silent sensor rule");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Back to list"));

  press(tree, "Try again");
  tree = await screen.settle();
  assert.ok(texts(tree).includes("Choose the task again after refreshing Planning."), "Try again replaces the vm even when the export is identical");
  assert.ok(!texts(tree).includes("Back to list"));
});

test("a planning load refused for its executable shows that reason's own sentence and hint", async () => {
  for (const reason of ["FILE_WRITABLE", "OWNER_UNKNOWN"] as const) {
    const screen = planningScreen({}, () => ({ ok: false, code: "EXE_INVALID", reason }));
    const all = texts(await screen.settle());
    const { sentence, hint } = viewModel.errorView("EXE_INVALID", reason);
    assert.ok(all.includes(sentence), reason);
    assert.ok(all.includes(hint), reason);
    assert.notEqual(sentence, viewModel.errorView("EXE_INVALID").sentence);
  }
  const general = viewModel.errorView("EXE_INVALID");
  assert.ok(texts(await planningScreen({}, () => ({ ok: false, code: "EXE_INVALID" })).settle()).includes(general.sentence));
});

test("Planning waits for the open task's Discover export before offering refresh", async () => {
  const screen = planningScreen({ task: "harbor/0003" });
  await screen.settle();
  const report = screen.seen.trace?.onRunningChange as (running: boolean) => void;
  report(true);
  const waiting = (await screen.settle()).find((node) => node.type === "Pressable" &&
    texts(hosts(node.props.children)).includes("Waiting for Discover"));
  assert.equal(waiting?.props.disabled, true);
  report(false);
  const refresh = (await screen.settle()).find((node) => node.type === "Pressable" &&
    texts(hosts(node.props.children)).includes("Try again"));
  assert.equal(refresh?.props.disabled, false);
});

test("the screen says when a followed task is not in the planning export", async () => {
  const s = planningScreen();
  let tree = await s.settle();
  press(tree, "Discover");
  await s.settle();
  (s.seen.discover!.onOpenTask as (id: string) => void)("harbor/0099");
  tree = await s.settle();
  assert.ok(texts(tree).includes("Task harbor/0099 is not in this planning export."));
});

function discoverViewWith(focusDecision: string | null, answer = reply) {
  let delivery: Props | undefined;
  const h = host(answer);
  const { DiscoverView } = load("DiscoverView.tsx", {
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: () => null },
    "./DecisionPropose.tsx": { DecisionPropose: () => null },
    "./ResearchReview.tsx": { ResearchReview: () => null },
    ...h.modules,
    "./DiscoverBoard.tsx": load("DiscoverBoard.tsx", { "./controls.tsx": controls, "./trace-view-model.ts": traceModel }),
    "./TraceSections.tsx": { DeliverySection: (props: Props) => ((delivery = props), { type: "DeliveryStub", props: {} }) },
  });
  const props: Props = { styles: themed, nowMs: Date.now(), onOpenSettings: () => {}, focusDecision, onOpenTask: () => {} };
  return { settle: () => h.rt.settle(DiscoverView, props), delivery: () => delivery };
}

test("Discover opens the decision it was asked for, with its delivery section", async () => {
  const v = discoverViewWith("0002");
  let tree = await v.settle();
  assert.ok(texts(tree).includes(discover.decisions[1]!.question));
  assert.ok(tree.some((n) => n.type === "DeliveryStub"));
  press(tree, "Back to list");
  tree = await v.settle();
  assert.equal(tree.some((n) => n.type === "DeliveryStub"), false, "the request is used once");
});

test("Discover waits for the selected decision's Planning export before offering refresh", async () => {
  const screen = discoverViewWith("0002");
  await screen.settle();
  const report = screen.delivery()?.onRunningChange as (running: boolean) => void;
  report(true);
  const waiting = (await screen.settle()).find((node) => node.type === "Pressable" &&
    texts(hosts(node.props.children)).includes("Waiting for Planning"));
  assert.equal(waiting?.props.disabled, true);
  report(false);
  const refresh = (await screen.settle()).find((node) => node.type === "Pressable" &&
    texts(hosts(node.props.children)).includes("Try again"));
  assert.equal(refresh?.props.disabled, false);
});

test("Discover refresh keeps a reordered decision or research record open", async () => {
  const previous = discoverReply();
  const next = discoverReply();
  next.data.decisions.reverse();
  next.data.research.reverse();
  const answer = (name: string) => name === "etat-major.discover.refresh" ? next : previous;
  const decisionScreen = discoverViewWith("0002", answer);
  let tree = await decisionScreen.settle();
  press(tree, "Try again");
  tree = await decisionScreen.settle();
  assert.ok(texts(tree).includes("Back to list"));
  assert.ok(texts(tree).includes(discover.decisions[1]!.question));

  const researchScreen = discoverViewWith(null, answer);
  tree = await researchScreen.settle();
  press(tree, "Research 3");
  press(await researchScreen.settle(), "How do small teams monitor sensor fleets?");
  press(await researchScreen.settle(), "Try again");
  tree = await researchScreen.settle();
  assert.ok(texts(tree).includes("Back to list"));
  assert.ok(texts(tree).includes("How do small teams monitor sensor fleets?"));
});

test("Discover refresh clears a selection whose ID becomes ambiguous", async () => {
  const previous = discoverReply();
  const next = discoverReply();
  const duplicate = next.data.decisions.find((row) => row.id === "0002")!;
  next.data.decisions.unshift({ ...duplicate, question: "A different question with the same ID" });
  const screen = discoverViewWith("0002", (name) => name === "etat-major.discover.refresh" ? next : previous);
  press(await screen.settle(), "Try again");
  const tree = await screen.settle();
  assert.ok(!texts(tree).includes("Back to list"));
  assert.ok(texts(tree).includes("More than one decision has the id 0002."));
});

test("Discover says when the asked-for decision is not in the export", async () => {
  const tree = await discoverViewWith("0099").settle();
  assert.ok(texts(tree).includes("Decision 0099 is not in this export."));
});

test("research detail links back to a citing decision", async () => {
  const v = discoverViewWith("0001");
  let tree = await v.settle();
  press(tree, "Back to list");
  tree = await v.settle();
  press(tree, "Research 3");
  tree = await v.settle();
  press(tree, "How do small teams monitor sensor fleets?");
  tree = await v.settle();
  assert.ok(texts(tree).includes("Cited by"));
  press(tree, "Cites f1");
  tree = await v.settle();
  assert.ok(tree.some((n) => n.type === "DeliveryStub"));
});
