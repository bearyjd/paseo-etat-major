import { test } from "node:test";
import assert from "node:assert/strict";
import * as contract from "../shared/projects-contract.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as styles from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

const NOW = String(Date.now());
const themed = styles.makeStyles(sentinelTheme, { compact: true });
const harbor = { project: "harbor", name: "Harbor app", workspace: "/a/pilot", root: "/a" };
const quay = { project: "quay", name: "quay", workspace: "/q", root: "/q" };

// The module is loaded once, as in the app, so what it remembers survives a remount.
let rt = hookRuntime();
let answer: Props = {};
const Component = load("ProjectSwitcher.tsx", {
  react: Object.fromEntries(["useState", "useRef", "useEffect", "useCallback"].map((k) => [k, (...a: unknown[]) => (rt.react as unknown as Record<string, (...x: unknown[]) => unknown>)[k]!(...a)])),
  "react-native": { Text: "Text", View: "View", TextInput: "TextInput" },
  "@getpaseo/plugin/client": { useSettings: () => answer.settings, useRpc: () => async () => answer.list },
  "../shared/projects-contract.ts": contract,
  "./controls.tsx": load("controls.tsx"),
  "./project-switch.ts": projectSwitch,
  "./settings-def.ts": { clientSettings: {} },
}, { Date: { now: () => Date.now() } }).ProjectSwitcher;

function switcher(opts: { values?: object; list?: unknown; save?: boolean; request?: { root: string; at: string } | null; disabled?: boolean } = {}) {
  rt = hookRuntime();
  const mine = rt;
  const saved: unknown[] = [];
  const values = opts.values ?? { executable: "/bin/em", workspace: "/q", project: "quay" };
  answer = {
    settings: { status: "ready", revision: "7", values, save: async (next: unknown, revision: string) => (saved.push([next, revision]), opts.save ?? true) },
    list: opts.list ?? { ok: true, paseoUnavailable: false, choices: [quay, harbor] },
  };
  const props: Props = { styles: themed, disabled: opts.disabled ?? false, request: opts.request ?? null };
  const settle = async () => {
    await mine.settle(Component, props);
    return mine.settle(Component, props);
  };
  return { saved, settle };
}

test("lists the projects and saves the one picked, keeping the one being left", async () => {
  const s = switcher();
  press(await s.settle(), "Switch project");
  const tree = await s.settle();
  const all = texts(tree);
  assert.ok(all.includes("Harbor app · harbor"));
  assert.ok(all.includes("Showing now"));
  press(tree, "Show harbor");
  await s.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(s.saved)), [[{ executable: "/bin/em", workspace: "/a/pilot", project: "harbor", remembered: [{ workspace: "/q", project: "quay" }] }, "7"]]);
});

test("a save that is refused is said, and nothing is offered before an executable is set", async () => {
  const s = switcher({ save: false });
  press(await s.settle(), "Switch project");
  press(await s.settle(), "Show harbor");
  assert.ok(texts(await s.settle()).includes("Could not switch. Try again."));
  assert.deepEqual(texts(await switcher({ values: {} }).settle()), []);
});

test("a workspace request switches once to that project's records, or says there are none", async () => {
  const s = switcher({ request: { root: "/a", at: NOW } });
  await s.settle();
  await s.settle();
  assert.equal(s.saved.length, 1);
  const again = switcher({ request: { root: "/a", at: NOW } });
  await again.settle();
  assert.equal(again.saved.length, 0);
  const none = switcher({ request: { root: "/nowhere", at: String(Number(NOW) + 1) } });
  await none.settle();
  assert.ok(texts(await none.settle()).includes("No État-major records were found in this workspace's project."));
  assert.equal(none.saved.length, 0);
});

test("an old workspace request, restored with the screen, does not switch", async () => {
  const s = switcher({ request: { root: "/a", at: String(Date.now() - 60_000) } });
  await s.settle();
  await s.settle();
  assert.equal(s.saved.length, 0);
});

test("a request seen while a load is still running is kept however long the load takes", async () => {
  const at = String(Date.now() - 29_000);
  await switcher({ request: { root: "/a", at }, disabled: true }).settle();
  const real = Date.now;
  Date.now = () => real() + 40_000;
  try {
    const later = switcher({ request: { root: "/a", at } });
    await later.settle();
    await later.settle();
    assert.equal(later.saved.length, 1);
  } finally {
    Date.now = real;
  }
});

test("an empty or failed list is said plainly", async () => {
  for (const [list, line] of [[{ ok: true, paseoUnavailable: true, choices: [] }, "No Paseo projects found."], [{ ok: false }, "Could not list projects."]] as const) {
    const s = switcher({ list });
    press(await s.settle(), "Switch project");
    assert.ok(texts(await s.settle()).includes(line));
  }
});

const many = [
  quay, harbor,
  { project: "zeta", name: "Zeta", workspace: "/z", root: "/z" },
  { project: "bare-app", name: "Bare app", workspace: "/b", root: "/b", records: false },
];
// The project titles in the order they are drawn.
const shownProjects = (tree: ReturnType<typeof texts>) => tree.filter((t) => ["quay", "Harbor app · harbor", "Zeta · zeta", "Bare app · bare-app"].includes(t));

test("a long list can be filtered by words, sorted by name and narrowed to projects with records", async () => {
  const s = switcher({ list: { ok: true, paseoUnavailable: false, choices: many } });
  press(await s.settle(), "Switch project");
  let tree = await s.settle();
  assert.deepEqual(shownProjects(texts(tree)), ["quay", "Harbor app · harbor", "Zeta · zeta", "Bare app · bare-app"]);
  assert.ok(texts(tree).includes("Listing 4 of 4 projects"));
  assert.ok(texts(tree).includes("No État-major records yet. The board stays empty until this folder has some."));

  press(tree, "Hide projects without records");
  tree = await s.settle();
  assert.deepEqual(shownProjects(texts(tree)), ["quay", "Harbor app · harbor", "Zeta · zeta"]);
  assert.ok(texts(tree).includes("Listing 3 of 4 projects"));

  press(tree, "Sort: Name");
  tree = await s.settle();
  assert.deepEqual(shownProjects(texts(tree)), ["Harbor app · harbor", "quay", "Zeta · zeta"]);

  const filter = tree.find((n) => n.type === "TextInput" && n.props.accessibilityLabel === "Filter projects")!;
  (filter.props.onChangeText as (t: string) => void)("HARBOR  /a");
  tree = await s.settle();
  assert.deepEqual(shownProjects(texts(tree)), ["Harbor app · harbor"]);
  (tree.find((n) => n.type === "TextInput")!.props.onChangeText as (t: string) => void)("nothing");
  tree = await s.settle();
  assert.ok(texts(tree).includes("No project matches. Clear the filter to see them all."));
});

test("a short list shows no filter controls", async () => {
  const s = switcher();
  press(await s.settle(), "Switch project");
  const tree = await s.settle();
  assert.equal(tree.some((n) => n.type === "TextInput"), false);
  assert.equal(texts(tree).some((t) => t.startsWith("Listing ")), false);
});

test("a disabled Switch project says why, and an enabled one says nothing", async () => {
  const off = await switcher({ disabled: true }).settle();
  assert.ok(texts(off).includes("Waiting for the export to finish."));
  assert.equal((off.find((n) => n.type === "Pressable")!.props as { disabled?: boolean }).disabled, true);
  assert.equal(texts(await switcher().settle()).includes("Waiting for the export to finish."), false);
});
