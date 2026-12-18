import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as contracts from "../shared/contracts.ts";
import { ERROR_CODES, EXE_REASONS } from "../shared/errors.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as links from "../client/links.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import * as handoff from "../client/session-handoff.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

// Every error card says who fixes the problem. Open Settings appears exactly when Settings can fix it.

const SETTINGS_FIXABLE_CODES = ["NOT_CONFIGURED", "EXE_INVALID", "WORKSPACE_INVALID", "INPUT_INVALID", "BAD_JSON"];
const HOST_ONLY_CODES = ["VERSION_UNSUPPORTED", "DISCOVER_UNSUPPORTED", "TIMEOUT", "OUTPUT_TOO_LARGE", "EXPORT_FAILED", "SCHEMA_MISMATCH"];
const SETTINGS_FIXABLE_REASONS = ["BAD_PATH", "WRONG_NAME", "NOT_FILE_OR_MISSING"];
const HOST_ONLY_REASONS = ["WRONG_OWNER", "OWNER_UNKNOWN", "FILE_WRITABLE", "UNTRUSTED_DIRECTORY", "INSIDE_WORKSPACE", "WILL_NOT_START"];
const HOST_SENTENCE = "This is fixed on the host.";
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

function discoverScreen(reply: () => unknown) {
  const h = modulesFor(reply);
  const { DiscoverView } = load("DiscoverView.tsx", {
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: () => null },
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

function planningScreen(reply: () => unknown) {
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
