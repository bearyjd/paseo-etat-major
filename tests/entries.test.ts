import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as links from "../client/links.ts";
import * as sessionHandoff from "../client/session-handoff.ts";
import vm from "node:vm";
import ts from "typescript";
import * as ids from "../shared/ids.ts";
import * as styles from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";

// Minimal fakes: only the methods the entry files are expected to call.
// An unexpected call throws, which keeps the "registers only X" claim honest.
function fakeServer() {
  const handled: string[] = [];
  const registered: string[] = [];
  const target = {
    handle(rpc: { name: string }) {
      handled.push(rpc.name);
      return () => {};
    },
    registerSettings() {
      registered.push("settings");
      return { read: async () => ({ status: "invalid", revision: "0", error: "x" }), subscribe: () => () => {} };
    },
  };
  const ctx = new Proxy(target, {
    get(t, k) {
      if (k in t) return (t as never)[k];
      throw new Error(`unexpected server context use: ${String(k)}`);
    },
  });
  return { ctx, handled, registered };
}

type RowElement = { props: { label: string; onPress: () => void; trailing?: { props: { style: { color: string } } } } };

function fakeClient() {
  const added: string[] = [];
  const removed: string[] = [];
  const components: Record<string, (p: unknown) => RowElement> = {};
  const reg = (kind: string) => (c: { id: string; Component: never }) => {
    added.push(`${kind}:${c.id}`);
    components[kind] = c.Component;
    return () => void removed.push(`${kind}:${c.id}`);
  };
  const target = { addScreen: reg("screen"), addSidebarFooterItem: reg("footer"), addCommandCenterItem: reg("command") };
  const ctx = new Proxy(target, {
    get(t, k) {
      if (k in t) return (t as never)[k];
      throw new Error(`unexpected client context use: ${String(k)}`);
    },
  });
  return { ctx, added, removed, components };
}

test("server entry default-exports contribute() returning cleanup, registers only settings and RPC handlers", async () => {
  const mod = await import("../index.server.ts");
  assert.equal(typeof mod.default, "function");
  const { ctx, handled, registered } = fakeServer();
  const cleanup = mod.default(ctx as never);
  assert.equal(typeof cleanup, "function");
  assert.deepEqual(registered, ["settings"]);
  assert.deepEqual(handled.sort(), [
    "etat-major.advice.check",
    "etat-major.advice.create-draft",
    "etat-major.advice.prepare",
    "etat-major.advice.prompt",
    "etat-major.decision.create-draft",
    "etat-major.decision.prepare",
    "etat-major.discover.check",
    "etat-major.discover.get",
    "etat-major.discover.refresh",
    "etat-major.milestone.create-draft",
    "etat-major.milestone.prepare-editor",
    "etat-major.milestone.prepare-move",
    "etat-major.milestone.status",
    "etat-major.planning.changes",
    "etat-major.planning.get",
    "etat-major.planning.refresh",
    "etat-major.projects.list",
    "etat-major.proposals.pending",
    "etat-major.publishing.status",
    "etat-major.record.create-draft",
    "etat-major.record.prepare-change",
    "etat-major.research-brief.generate",
    "etat-major.research.create-draft",
    "etat-major.research.import-preview",
    "etat-major.research.review-create-draft",
    "etat-major.research.review-prepare",
    "etat-major.review.create-draft",
    "etat-major.review.details",
    "etat-major.review.prepare",
    "etat-major.review.prepare-editor",
    "etat-major.review.status",
    "etat-major.roadmap.preview",
    "etat-major.status.get",
    "etat-major.task.context-pack",
  ]);
  cleanup();
});

// Node cannot load .tsx or react-native, so the real client source is transpiled with
// TypeScript and run in a vm with stubbed UI modules. contribute() is exercised for real.
function loadClientEntry(
  summary: { short: string; label: string } | null = null,
  settings: { status: string; values?: { project?: string; executable?: string; workspace?: string } } = { status: "loading" },
): { default: (c: never) => () => void } {
  const src = readFileSync(new URL("../index.client.tsx", import.meta.url), "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const stubs: Record<string, unknown> = {
    "react/jsx-runtime": { jsx: (type: unknown, props: unknown) => ({ type, props }), jsxs: () => null, Fragment: null },
    "@getpaseo/plugin/client": { useSettings: () => settings },
    "@getpaseo/plugin/client/ui": { SidebarRow: () => null },
    "./client/PlanningScreen.tsx": { PlanningScreen: () => null },
    "./client/session-handoff.ts": sessionHandoff,
    "./client/links.ts": links,
    "./client/settings-def.ts": { clientSettings: {} },
    "./client/summary-store.ts": {
      getSummary: (hostId: string, project: string) => hostId === "test-host" && project === "netlens" ? summary : null,
      subscribeSummary: () => () => {},
    },
    "./client/styles.ts": styles,
    react: { useSyncExternalStore: (_s: unknown, get: () => unknown) => get() },
    "./shared/ids.ts": ids,
    "react-native": { Text: () => null, View: () => null },
  };
  const mod = { exports: {} as Record<string, unknown> };
  const req = (id: string) => {
    if (!(id in stubs)) throw new Error(`unexpected client import: ${id}`);
    return stubs[id];
  };
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: req });
  return mod.exports as never;
}

const hostProps = { theme: sentinelTheme, host: { id: "test-host", label: "Test host" }, layout: { compact: false, platform: "web" } };

test("client entry default-exports contribute() returning cleanup, registers screen and footer row", () => {
  const mod = loadClientEntry();
  assert.equal(typeof mod.default, "function");
  const { ctx, added, removed, components } = fakeClient();
  const cleanup = mod.default(ctx as never);
  assert.equal(typeof cleanup, "function");
  assert.deepEqual([...added].sort(), ["command:planning-for-workspace", "footer:planning-entry", "screen:planning"]);
  cleanup();
  assert.deepEqual([...removed].sort(), [...added].sort());
  // The row must open the screen that was registered, via one shared constant.
  const opened: unknown[] = [];
  const element = components.footer!({ ...hostProps, openScreen: (a: unknown) => opened.push(a), currentScreen: null });
  element.props.onPress();
  assert.equal(JSON.stringify(opened), JSON.stringify([{ screenId: ids.PLANNING_SCREEN_ID }]));
  assert.ok(added.includes(`screen:${ids.PLANNING_SCREEN_ID}`));
});

test("the sidebar row's trailing summary text takes its color from the host theme", () => {
  const { ctx, components } = fakeClient();
  loadClientEntry({ short: "7 tasks", label: "x" }, { status: "ready", values: { project: "netlens" } }).default(ctx as never);
  const element = components.footer!({ ...hostProps, openScreen: () => {}, currentScreen: null });
  assert.equal(element.props.trailing?.props.style.color, sentinelTheme.colors.foregroundMuted);
});

test("the sidebar opens a pending task once and uses the normal entry on other hosts", (t) => {
  const { ctx, components } = fakeClient();
  const values = { project: "harbor", executable: "/opt/etat-major", workspace: "/srv/harbor" };
  loadClientEntry(null, { status: "ready", values }).default(ctx as never);
  const { host } = hostProps;
  sessionHandoff.setSessionReturn(host.id, "harbor/0003");
  t.after(() => sessionHandoff.setSessionReturn(host.id, null));
  const opened: unknown[] = [];
  const props = { ...hostProps, openScreen: (input: unknown) => opened.push(input), currentScreen: null };
  assert.equal(components.footer!({ ...props, host: { ...host, id: "another" } }).props.label, "État-major · harbor");
  const row = components.footer!(props);
  assert.equal(row.props.label, "État-major · harbor · Return to task 0003");
  row.props.onPress();
  assert.equal(JSON.stringify(opened), JSON.stringify([{ screenId: ids.PLANNING_SCREEN_ID, params: { task: "harbor/0003" } }]));
  assert.equal(components.footer!(props).props.label, "État-major · harbor");
});


test("sidebar names the configured project before Planning is opened", () => {
  const { ctx, components } = fakeClient();
  loadClientEntry(null, { status: "ready", values: { project: "netlens" } }).default(ctx as never);
  const row = components.footer!({ ...hostProps, openScreen: () => {}, currentScreen: null });
  assert.equal(row.props.label, "État-major · netlens");
  assert.equal(row.props.trailing, undefined);
});


test("sidebar hides a previous project's summary after settings change", () => {
  const { ctx, components } = fakeClient();
  const settings = { status: "ready", values: { project: "netlens" } };
  loadClientEntry({ short: "7 tasks", label: "x" }, settings).default(ctx as never);
  const props = { ...hostProps, openScreen: () => {}, currentScreen: null };
  assert.ok(components.footer!(props).props.trailing);
  settings.values.project = "harbor";
  const row = components.footer!(props);
  assert.equal(row.props.label, "État-major · harbor");
  assert.equal(row.props.trailing, undefined);
});


test("sidebar keeps the project name in a configured return label", (t) => {
  const { ctx, components } = fakeClient();
  loadClientEntry(null, { status: "ready", values: { project: "netlens", executable: "/opt/etat-major", workspace: "/srv/netlens" } }).default(ctx as never);
  sessionHandoff.setSessionReturn(hostProps.host.id, "netlens/0042");
  t.after(() => sessionHandoff.setSessionReturn(hostProps.host.id, null));
  const row = components.footer!({ ...hostProps, openScreen: () => {}, currentScreen: null });
  assert.equal(row.props.label, "État-major · netlens · Return to task 0042");
});


test("a return for another project stays pending and does not replace the current sidebar entry", (t) => {
  const { ctx, components } = fakeClient();
  loadClientEntry({ short: "7 tasks", label: "x" }, { status: "ready", values: { project: "netlens", executable: "/opt/etat-major", workspace: "/srv/netlens" } })
    .default(ctx as never);
  sessionHandoff.setSessionReturn(hostProps.host.id, "harbor/0003");
  t.after(() => sessionHandoff.setSessionReturn(hostProps.host.id, null));
  const opened: unknown[] = [];
  const props = { ...hostProps, openScreen: (input: unknown) => opened.push(input), currentScreen: null };
  const row = components.footer!(props);
  assert.equal(row.props.label, "État-major · netlens");
  row.props.onPress();
  assert.equal(JSON.stringify(opened), JSON.stringify([{ screenId: ids.PLANNING_SCREEN_ID }]));
  assert.equal(sessionHandoff.getSessionReturn(hostProps.host.id), "harbor/0003");
});


test("sidebar does not consume a pending return while settings are loading", (t) => {
  const { ctx, components } = fakeClient();
  loadClientEntry().default(ctx as never);
  sessionHandoff.setSessionReturn(hostProps.host.id, "netlens/0042");
  t.after(() => sessionHandoff.setSessionReturn(hostProps.host.id, null));
  const opened: unknown[] = [];
  const props = { ...hostProps, openScreen: (input: unknown) => opened.push(input), currentScreen: null };
  const row = components.footer!(props);
  assert.equal(row.props.label, "État-major");
  row.props.onPress();
  assert.equal(JSON.stringify(opened), JSON.stringify([{ screenId: ids.PLANNING_SCREEN_ID }]));
  assert.equal(sessionHandoff.getSessionReturn(hostProps.host.id), "netlens/0042");
});

test("the workspace command opens the screen with that workspace's project folder", () => {
  const { ctx, components } = fakeClient();
  let command!: { context: string; onSelect: (c: unknown) => void };
  const contribute = loadClientEntry().default;
  contribute({ ...(ctx as object), addSidebarFooterItem: () => () => {}, addScreen: () => () => {}, addCommandCenterItem: (c: typeof command) => ((command = c), () => {}) } as never);
  const opened: Array<{ screenId: string; params: { root: string; at: string } }> = [];
  command.onSelect({ workspace: { projectRootPath: "/work/harbor" }, openScreen: (o: never) => opened.push(o) });
  assert.equal(command.context, "workspace");
  assert.equal(opened[0]!.screenId, ids.PLANNING_SCREEN_ID);
  assert.equal(opened[0]!.params.root, "/work/harbor");
  assert.ok(opened[0]!.params.at);
  assert.equal(Object.keys(components).length, 0);
  // A workspace with no project (Paseo 0.22: projectRootPath is null) opens the screen without a root.
  command.onSelect({ workspace: { projectRootPath: null }, openScreen: (o: never) => opened.push(o) });
  assert.equal(JSON.stringify(opened[1]), JSON.stringify({ screenId: ids.PLANNING_SCREEN_ID }));
});
