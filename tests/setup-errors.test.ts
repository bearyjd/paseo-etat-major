import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as contracts from "../shared/contracts.ts";
import { ERROR_CODES, EXE_REASONS } from "../shared/errors.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as links from "../client/links.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as projectBrief from "../shared/project-brief.ts";
import * as viewModel from "../client/view-model.ts";
import * as handoff from "../client/session-handoff.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as brainstormModel from "../client/brainstorm-model.ts";
import { hookRuntime, hosts, load, press, texts, type Props } from "./ui-harness.ts";

// Every error card says who fixes the problem. Open Settings appears exactly when Settings can fix it.

const SETTINGS_FIXABLE_CODES = ["NOT_CONFIGURED", "EXE_INVALID", "WORKSPACE_INVALID", "INPUT_INVALID", "BAD_JSON"];
const HOST_ONLY_CODES = ["VERSION_UNSUPPORTED", "DISCOVER_UNSUPPORTED", "TIMEOUT", "OUTPUT_TOO_LARGE", "EXPORT_FAILED", "SCHEMA_MISMATCH"];
const SETTINGS_FIXABLE_REASONS = ["BAD_PATH", "WRONG_NAME", "NOT_FILE_OR_MISSING"];
const HOST_ONLY_REASONS = ["WRONG_OWNER", "OWNER_UNKNOWN", "FILE_WRITABLE", "UNTRUSTED_DIRECTORY", "INSIDE_WORKSPACE", "WILL_NOT_START"];
const HOST_SENTENCE = "This is fixed on the host.";
// The copyable command lines appear, with a copy control, exactly when the view has them.
function assertTemplate(all: string[], template: readonly string[] | undefined, label: string) {
  for (const line of template ?? []) assert.ok(all.includes(line), `${label}: ${line}`);
  assert.equal(all.includes("Copy commands"), (template?.length ?? 0) > 0, `${label}: copy control`);
  if (!template) assert.equal(all.some((t) => /chmod|-perm/.test(t)), false, `${label}: command text without a template`);
}
// Anything that looks like a host path, a user id or a filesystem error.
const LEAK = /\/(?:home|opt|srv|usr|tmp|var|etc|root|bin)\b|\balice\b|\buid\b|uid=|EACCES|ENOENT|errno/i;
// A hostile reply: extra fields a leaky host might add. None of them may reach the screen.
const hostile = { path: "/home/alice/venv/bin/etat-major", error: "EACCES uid=1234 /srv/secret", message: "ENOENT /opt/x" };

test("the code and reason lists are classified completely", () => {
  assert.deepEqual([...SETTINGS_FIXABLE_CODES, ...HOST_ONLY_CODES, "BUSY"].sort(), [...ERROR_CODES].sort());
  assert.deepEqual([...SETTINGS_FIXABLE_REASONS, ...HOST_ONLY_REASONS].sort(), [...EXE_REASONS].sort());
});

test("the view model: Settings-fixable views say so, host-only views open with the host sentence", () => {
  for (const code of SETTINGS_FIXABLE_CODES) {
    const v = viewModel.errorView(code as never);
    assert.equal(v.fix, "settings", code);
    assert.equal(v.hint.includes(HOST_SENTENCE), false, code);
    assert.match(v.hint, /Settings/, code);
  }
  for (const code of HOST_ONLY_CODES) {
    for (const v of [viewModel.errorView(code as never), discoverModel.discoverErrorView(code as never)]) {
      assert.equal(v.fix, "host", code);
      assert.ok(v.hint.startsWith(HOST_SENTENCE), code);
      assert.equal(/Settings/.test(v.hint), false, `${code} sends the person to Settings`);
    }
  }
  assert.equal(viewModel.errorView("BUSY").fix, "none");
  for (const reason of SETTINGS_FIXABLE_REASONS) {
    const v = viewModel.errorView("EXE_INVALID", reason);
    assert.equal(v.fix, "settings", reason);
    assert.match(v.hint, /Settings/, reason);
  }
  for (const reason of HOST_ONLY_REASONS) {
    const v = viewModel.errorView("EXE_INVALID", reason);
    assert.equal(v.fix, "host", reason);
    assert.ok(v.hint.startsWith(HOST_SENTENCE), reason);
    assert.equal(/Settings/.test(v.hint), false, `${reason} sends the person to Settings`);
  }
  assert.equal(viewModel.LOAD_ERROR_VIEW.fix, "host");
  assert.ok(viewModel.LOAD_ERROR_VIEW.hint.startsWith(HOST_SENTENCE));
});

test("host-only hints name only commands the README documents", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.ok(readme.includes("etat-major --version") && readme.includes("git pull"));
  for (const reason of ["WILL_NOT_START"]) assert.match(viewModel.errorView("EXE_INVALID", reason).hint, /etat-major --version/);
  assert.match(viewModel.errorView("VERSION_UNSUPPORTED").hint, /etat-major --version/);
  assert.match(viewModel.errorView("WORKSPACE_INVALID").hint, /git pull/);
});

test("no view names a path, user id or filesystem error", () => {
  const all = [
    ...ERROR_CODES.flatMap((c) => [viewModel.errorView(c), discoverModel.discoverErrorView(c)]),
    ...EXE_REASONS.flatMap((r) => [viewModel.errorView("EXE_INVALID", r), discoverModel.discoverErrorView("EXE_INVALID", r)]),
    viewModel.LOAD_ERROR_VIEW,
  ];
  for (const v of all) assert.doesNotMatch(`${v.sentence} ${v.hint}`, LEAK);
});

// Screens, with the real Planning and Discover sources.
function modulesFor(reply: (name: string) => unknown, rt = hookRuntime()) {
  const client = { useSettings: () => ({ status: "ready", revision: "1", values: {} }), useRpc: (c: { name: string }) => async () => reply(c.name) };
  return {
    rt,
    modules: {
      react: rt.react,
      "@getpaseo/plugin/client": client,
      "../shared/contracts.ts": contracts,
      "./settings-def.ts": { clientSettings: {} },
      "./view-model.ts": viewModel,
      "./controls.tsx": load("controls.tsx"),
      "./links.ts": links,
      "./trace-view-model.ts": traceModel,
      "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
    },
  };
}

function discoverScreen(reply: (name: string) => unknown, brief: unknown = () => null) {
  const h = modulesFor(reply);
  const { DiscoverView } = load("DiscoverView.tsx", {
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: brief },
    "./DecisionPropose.tsx": { DecisionPropose: () => null },
    "./ResearchReview.tsx": { ResearchReview: () => null },
    ...h.modules,
    "./discover-view-model.ts": discoverModel,
    "./DiscoverBoard.tsx": { DiscoverBoard: () => null },
    "./TraceSections.tsx": { DeliverySection: () => null },
  });
  const opened: string[] = [];
  const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact: true }), nowMs: Date.now(), onOpenSettings: () => opened.push("settings") };
  return { opened, settle: () => h.rt.settle(DiscoverView, props) };
}

function planningScreen(reply: (name: string) => unknown) {
  const h = modulesFor(reply);
  const { PlanningScreen } = load("PlanningScreen.tsx", {
    ...h.modules,
    "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "./DiscoverView.tsx": { DiscoverView: () => null },
    "./TraceSections.tsx": { TaskTraceSection: () => null },
    "./TaskSessionAction.tsx": { TaskSessionAction: () => null },
    "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: () => null },
    "./TaskAcceptance.tsx": { TaskAcceptance: () => null },
    "./BrainstormWalk.tsx": { BrainstormView: () => null },
    "./SettingsPage.tsx": { SettingsPage: () => ({ type: "Text", props: { children: "Settings page" } }) },
    "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null },
    "./project-switch.ts": projectSwitch,
    "./MilestoneView.tsx": { MilestoneView: () => null },
    "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
    "./styles.ts": styles,
    "./summary-store.ts": summaryStore,
  }, { setInterval: () => 0, clearInterval: () => {} });
  const props: Props = { params: {}, host: { id: "test-host" }, theme: sentinelTheme, layout: { compact: true } };
  return { settle: () => h.rt.settle(PlanningScreen, props) };
}

const reasonCases: [string, string | undefined, boolean][] = [
  ...SETTINGS_FIXABLE_CODES.filter((c) => c !== "EXE_INVALID").map((c): [string, string | undefined, boolean] => [c, undefined, true]),
  ["EXE_INVALID", undefined, true],
  ...HOST_ONLY_CODES.map((c): [string, string | undefined, boolean] => [c, undefined, false]),
  ...SETTINGS_FIXABLE_REASONS.map((r): [string, string | undefined, boolean] => ["EXE_INVALID", r, true]),
  ...HOST_ONLY_REASONS.map((r): [string, string | undefined, boolean] => ["EXE_INVALID", r, false]),
];

for (const [name, make, errorFor] of [
  ["Planning", planningScreen, viewModel.errorView],
  ["Discover", discoverScreen, discoverModel.discoverErrorView],
] as const) {
  test(`${name}: Open Settings shows exactly when Settings can fix the error, and leaks nothing`, async () => {
    for (const [code, reason, settingsFixable] of reasonCases) {
      const screen = make(() => ({ ok: false, code, ...(reason ? { reason } : {}), ...hostile }));
      const tree = await screen.settle();
      const all = texts(tree);
      const view = errorFor(code as never, reason);
      const label = `${code} ${reason ?? ""}`;
      assert.ok(all.includes(view.sentence), label);
      assert.ok(all.includes(view.hint), label);
      assertTemplate(all, view.template, label);
      assert.equal(all.join("\n").match(LEAK), null, label);
      if (settingsFixable) {
        assert.ok(all.includes("Open Settings"), label);
      } else {
        assert.equal(all.includes("Open Settings"), false, label);
        assert.ok(all.some((t) => t.includes(HOST_SENTENCE)), label);
      }
    }
  });
}

test("Planning: Open Settings on a Settings-fixable error navigates to Settings", async () => {
  const screen = planningScreen(() => ({ ok: false, code: "WORKSPACE_INVALID" }));
  press(await screen.settle(), "Open Settings");
  assert.ok(texts(await screen.settle()).includes("Settings page"));
});

test("Discover: Open Settings on a Settings-fixable error asks to open Settings", async () => {
  const screen = discoverScreen(() => ({ ok: false, code: "INPUT_INVALID" }));
  press(await screen.settle(), "Open Settings");
  assert.deepEqual(screen.opened, ["settings"]);
});

test("a failed call to the plugin host says it is fixed on the host and offers no Settings", async () => {
  for (const make of [planningScreen, discoverScreen]) {
    const all = texts(await make(() => { throw new Error("EACCES /home/alice"); }).settle());
    assert.ok(all.some((t) => t.includes(HOST_SENTENCE)));
    assert.equal(all.includes("Open Settings"), false);
    assert.equal(all.join("\n").match(LEAK), null);
  }
});

test("a linked-session miss gives the README labelling instruction and says the screen stays", async () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.ok(readme.includes("paseo agent update <agent-id> --label etat-major-task="));
  const task = "harbor/0003";
  const missing = handoff.sessionMissMessage("missing", task);
  assert.ok(missing.includes("paseo agent update <agent-id> --label etat-major-task=harbor/0003"));
  assert.ok(missing.includes("same Paseo host"));
  assert.ok(missing.includes("This screen stays on the task."));
  const many = handoff.sessionMissMessage("ambiguous", task);
  assert.ok(many.includes("etat-major-task=harbor/0003") && many.includes("one session only") && many.includes("stays on the task"));
  // An id in an unexpected format is never printed.
  assert.ok(handoff.sessionMissMessage("missing", "/home/alice/<b>").includes("etat-major-task=<task id>"));
  assert.equal(handoff.sessionMissMessage("missing", "/home/alice/<b>").includes("alice"), false);
});

// The same views on the cards that show after a board is already loaded, on the trace sections and in the brainstorm.
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8"));
const envelope = <T>(data: T) => ({ ok: true, data, exportedAt: new Date().toISOString(), version: "0.1.0" });
const planningOk = () => envelope(PlanningPayload.parse(fixture("harbor-prs.json")));
const discoverOk = () => envelope(DiscoverPayload.parse(fixture("harbor-discover.json")));

// before: how many Open Settings buttons the screen already showed for other reasons (the Needs you card shows one while an
// evidence source is not connected), so only the failure card's own button is counted.
function assertCard(all: string[], view: { sentence: string; hint: string; template?: readonly string[] | undefined }, settingsFixable: boolean, label: string, before = 0) {
  const settingsButtons = all.filter((t) => t === "Open Settings").length - before;
  assert.ok(all.includes(view.sentence), label);
  assert.ok(all.some((t) => t.includes(view.hint)), label);
  assertTemplate(all, view.template, label);
  assert.equal(all.join("\n").match(LEAK), null, label);
  if (settingsFixable) assert.ok(settingsButtons > 0, label);
  else {
    assert.equal(settingsButtons, 0, label);
    assert.ok(all.some((t) => t.includes(HOST_SENTENCE)), label);
  }
}

for (const [name, make, ok, refresh, errorFor] of [
  ["Planning", planningScreen, planningOk, "etat-major.planning.refresh", viewModel.errorView],
  ["Discover", discoverScreen, discoverOk, "etat-major.discover.refresh", discoverModel.discoverErrorView],
] as const) {
  test(`${name}: a failed refresh over a loaded board follows the same Open Settings rule`, async () => {
    for (const [code, reason, settingsFixable] of reasonCases) {
      let failing = false;
      const screen = make((rpc: string) => (failing && rpc === refresh ? { ok: false, code, ...(reason ? { reason } : {}), ...hostile } : ok()));
      let tree = await screen.settle();
      const before = texts(tree).filter((t) => t === "Open Settings").length;
      failing = true;
      press(tree, "Refresh");
      tree = await screen.settle();
      const all = texts(tree);
      assertCard(all, errorFor(code as never, reason), settingsFixable, `${name} refresh ${code} ${reason ?? ""}`, before);
      assert.ok(all.some((t) => t.includes("last export that loaded")));
    }
  });
}

test("Planning: Open Settings on a failed refresh navigates to Settings", async () => {
  let failing = false;
  const screen = planningScreen((rpc) => (failing && rpc === "etat-major.planning.refresh" ? { ok: false, code: "WORKSPACE_INVALID" } : planningOk()));
  let tree = await screen.settle();
  failing = true;
  press(tree, "Refresh");
  tree = await screen.settle();
  press(tree, "Open Settings");
  assert.ok(texts(await screen.settle()).includes("Settings page"));
});

function traceSection(component: "TaskTraceSection" | "DeliverySection", reply: (rpc: string) => unknown, props: Props) {
  const rt = hookRuntime();
  const comp = load("TraceSections.tsx", {
    react: rt.react,
    "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", revision: "1", values: {} }), useRpc: (c: { name: string }) => async () => reply(c.name) },
    "../shared/contracts.ts": contracts,
    "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel,
    "./discover-view-model.ts": discoverModel,
    "./trace-view-model.ts": traceModel,
    "./controls.tsx": load("controls.tsx"),
    "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
    "./TraceBoards.tsx": { TaskTraceBoard: () => null, DeliveryBoard: () => null },
  })[component];
  return { settle: () => rt.settle(comp, { styles: styles.makeStyles(sentinelTheme, { compact: true }), nowMs: Date.now(), ...props }) };
}

test("the trace sections show Open Settings exactly when Settings can fix the error", async () => {
  const planning = viewModel.buildPlanningVm(planningOk() as never);
  const task = traceModel.allTasks(planning).find((t) => t.task.id === "harbor/0003")!.task;
  const decision = discoverModel.buildDiscoverVm(discoverOk() as never).decisions[0]!;
  for (const [code, reason, settingsFixable] of reasonCases) {
    const bad = { ok: false, code, ...(reason ? { reason } : {}), ...hostile };
    const opened: string[] = [];
    const onOpenSettings = () => opened.push("settings");
    const cases = [
      [traceSection("TaskTraceSection", () => bad, { planning, task, onOpenDecision: () => {}, onOpenSettings }), discoverModel.discoverErrorView],
      [traceSection("DeliverySection", () => bad, { decision, onOpenTask: () => {}, onOpenSettings }), viewModel.errorView],
    ] as const;
    for (const [section, errorFor] of cases) {
      const tree = await section.settle();
      const label = `trace ${code} ${reason ?? ""}`;
      assertCard(texts(tree), errorFor(code as never, reason), settingsFixable, label);
      if (settingsFixable) { press(tree, "Open Settings"); assert.ok(opened.length > 0, label); opened.length = 0; }
    }
  }
});

test("the brainstorm context step has no Settings button: it says to close the brainstorm first, only for Settings-fixable errors", () => {
  const rn = { Text: "Text", View: "View", TextInput: "TextInput" };
  const { ContextStep } = load("BrainstormSteps.tsx", {
    "react-native": rn,
    "./controls.tsx": load("controls.tsx"),
    "./brainstorm-model.ts": brainstormModel,
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: () => null },
    "../shared/roadmap-preview-contract.ts": {},
  }) as { ContextStep: (p: Props) => unknown };
  const st = styles.makeStyles(sentinelTheme, { compact: true });
  for (const [code, reason, settingsFixable] of reasonCases) {
    const view = viewModel.errorView(code as never, reason);
    const all = texts(hosts(ContextStep({ styles: { ...st, text: st.text }, planning: { kind: "error", view, code }, discover: { kind: "loading" }, busy: false, onRetry: () => {} })));
    const label = `brainstorm ${code} ${reason ?? ""}`;
    assert.equal(all.includes("Open Settings"), false, label);
    assert.equal(all.some((t) => t.includes("Close the brainstorm to open Settings.")), settingsFixable, label);
    if (!settingsFixable) assert.ok(all.some((t) => t.includes(HOST_SENTENCE)), label);
    assertTemplate(all, view.template, label);
    assert.equal(all.join("\n").match(LEAK), null, label);
  }
});

// The Discover "Generate project brief" failure card, with the real component.
const briefCases: [string, string | undefined, boolean][] = [...reasonCases, ["BUSY", undefined, false]];
function briefCard(code: string, reason: string | undefined, onOpenSettings?: () => void) {
  const rt = hookRuntime();
  const { ProjectResearchBrief } = load("ProjectResearchBrief.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput" },
    "@getpaseo/plugin/client": { useRpc: () => async () => ({ ok: false, code, ...(reason ? { reason } : {}), ...hostile }) },
    "@getpaseo/plugin/client/ui": { copyText: async () => {} },
    "../shared/contracts.ts": contracts,
    "../shared/project-brief.ts": projectBrief,
    "./view-model.ts": viewModel,
    "./controls.tsx": load("controls.tsx"),
    "./BriefSend.tsx": { BriefSend: () => null },
  }) as { ProjectResearchBrief: (p: Props) => unknown };
  const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact: true }), revision: "1", ...(onOpenSettings ? { onOpenSettings } : {}) };
  return { tree: async () => { let t = await rt.settle(ProjectResearchBrief, props); press(t, "Generate project brief"); t = await rt.settle(ProjectResearchBrief, props); return t; } };
}

test("the brief failure card says who fixes each error and offers Open Settings exactly for Settings-fixable ones", async () => {
  for (const [code, reason, settingsFixable] of briefCases) {
    const label = `brief ${code} ${reason ?? ""}`;
    const all = texts(await briefCard(code, reason, () => {}).tree());
    const text = all.join("\n");
    assert.equal(text.match(LEAK), null, label);
    assertTemplate(all, viewModel.errorView(code as never, reason).template, label);
    assert.equal(text.includes("Could not generate the brief"), false, label);
    assert.equal(all.includes("Open Settings"), settingsFixable, label);
    if (settingsFixable) assert.equal(/In Settings|Settings/.test(text), true, label);
    else if (code !== "BUSY") assert.ok(text.includes(HOST_SENTENCE) && !/Settings/.test(text), label);
    // There is no Try again button on this card, so no sentence may tell the person to tap it.
    assert.equal(text.includes("tap Try again"), false, label);
  }
});

test("the brief card: Open Settings navigates, and the brainstorm (no way to Settings) says to close it instead", async () => {
  const opened: string[] = [];
  const t = await briefCard("NOT_CONFIGURED", undefined, () => opened.push("settings")).tree();
  press(t, "Open Settings");
  assert.deepEqual(opened, ["settings"]);
  for (const [code, reason, settingsFixable] of briefCases) {
    const all = texts(await briefCard(code, reason).tree());
    assert.equal(all.includes("Open Settings"), false, code);
    assert.equal(all.some((x) => x.includes("Close the brainstorm to open Settings.")), settingsFixable, `${code} ${reason ?? ""}`);
  }
});

test("Discover hands the brief card its way to Settings", async () => {
  const seen: Props[] = [];
  const screen = discoverScreen(() => discoverOk(), (p: Props) => { seen.push(p); return null; });
  await screen.settle();
  assert.ok(seen.length > 0);
  seen[0]!.onOpenSettings && (seen[0]!.onOpenSettings as () => void)();
  assert.deepEqual(screen.opened, ["settings"]);
});
