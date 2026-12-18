import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXE_REASONS } from "../shared/errors.ts";
import * as viewModel from "../client/view-model.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as styles from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Props } from "./ui-harness.ts";

// docs/EXE-FIX-HINT.md, option A: one closed map from each refusal reason to constant text, and for the two
// permission reasons a fixed template the person copies into their own terminal.

const TEMPLATE = ["chmod -R go-w <the folder that holds your etat-major install>", "find <that folder> -perm /022 -not -type l"];
const WITH_TEMPLATE = ["FILE_WRITABLE", "UNTRUSTED_DIRECTORY"];
const OWNER_SENTENCE = "install the exporter as the user that runs the paseo daemon";

test("every refusal reason has a hint in the one closed map, and only the permission reasons carry the template", () => {
  assert.deepEqual(Object.keys(viewModel.EXE_REASON_VIEWS).sort(), [...EXE_REASONS].sort());
  for (const reason of EXE_REASONS) {
    const v = viewModel.EXE_REASON_VIEWS[reason];
    assert.ok(v.sentence.length > 0 && v.hint.length > 0, reason);
    assert.deepEqual(v.template, WITH_TEMPLATE.includes(reason) ? TEMPLATE : undefined, reason);
    // Both screens show the same view for a reason.
    assert.equal(viewModel.errorView("EXE_INVALID", reason), v);
    assert.equal(discoverModel.discoverErrorView("EXE_INVALID", reason), v);
  }
  assert.deepEqual(viewModel.PERMISSION_FIX_TEMPLATE, TEMPLATE);
});

test("no hint holds a path, user, id, system error or a command other than the two fixed lines", () => {
  const allowed = new Set(TEMPLATE);
  for (const reason of EXE_REASONS) {
    const v = viewModel.EXE_REASON_VIEWS[reason];
    for (const line of v.template ?? []) assert.ok(allowed.has(line), line);
    const prose = `${v.sentence} ${v.hint}`;
    assert.doesNotMatch(prose, /\bsudo\b|\bchown\b|\brm\b|\bchmod\b|\bfind\b|[`$]|["']/, reason);
    assert.doesNotMatch(prose, /\/(?:home|opt|srv|usr|tmp|var|etc|root|bin)\b|\balice\b|\buid\b|EACCES|ENOENT|errno/i, reason);
  }
  // An unknown or hostile reason from a newer or leaky host falls back to the general view, with no template.
  for (const reason of ["/home/alice/etat-major", "EACCES uid=1", "__proto__", "constructor", "toString", ""]) {
    const v = viewModel.errorView("EXE_INVALID", reason);
    assert.equal(v.template, undefined, reason);
    assert.doesNotMatch(`${v.sentence} ${v.hint}`, /alice|EACCES/, reason);
  }
  // The template lines are plain constants: no quote, shell expansion or newline, and only removal or read-only commands.
  for (const line of TEMPLATE) assert.doesNotMatch(line, /["'`$;&|\n\\]/, line);
  assert.match(TEMPLATE[0]!, /^chmod -R go-w </);
  assert.match(TEMPLATE[1]!, /^find </);
});

test("the owner reasons get one plain sentence and no command; the writable reason also says umask 022", () => {
  for (const reason of ["WRONG_OWNER", "OWNER_UNKNOWN"] as const) {
    const v = viewModel.EXE_REASON_VIEWS[reason];
    assert.ok(v.hint.toLowerCase().includes(OWNER_SENTENCE), reason);
    assert.equal(v.template, undefined, reason);
  }
  assert.match(viewModel.EXE_REASON_VIEWS.FILE_WRITABLE.hint, /umask 022/);
  assert.equal(viewModel.EXE_REASON_VIEWS.FILE_WRITABLE.fix, "host");
});

test("the README install section names the same permission commands as the screen", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  for (const line of TEMPLATE) assert.ok(readme.includes(line), line);
});

// The real component, with a recording clipboard.
function fixTemplate(opts: { clipboard: "ok" | "fails" | "none" }) {
  const rt = hookRuntime();
  const copied: string[] = [];
  const ui = opts.clipboard === "fails" ? { copyText: async () => { throw new Error("no clipboard /home/alice"); } }
    : opts.clipboard === "ok" ? { copyText: async (t: string) => void copied.push(t) } : {};
  const { FixTemplate } = load("FixTemplate.tsx", { react: rt.react, "@getpaseo/plugin/client/ui": ui, "./controls.tsx": load("controls.tsx") }) as { FixTemplate: (p: Props) => unknown };
  const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact: true }), lines: TEMPLATE };
  return { copied, tree: () => rt.settle(FixTemplate, props) };
}

test("FixTemplate shows the lines as selectable plain text, copies them on a tap, and runs nothing", async () => {
  const f = fixTemplate({ clipboard: "ok" });
  let tree = await f.tree();
  assert.deepEqual(texts(tree).slice(0, 2), TEMPLATE);
  for (const n of tree.filter((x) => x.type === "Text" && TEMPLATE.includes(String(x.props.children)))) assert.equal(n.props.selectable, true);
  const button = tree.find((n) => n.type === "Pressable")!;
  assert.equal(button.props.accessibilityRole, "button");
  assert.match(String(button.props.accessibilityLabel), /copy/i);
  assert.equal(tree.filter((n) => n.type === "Pressable").length, 1);
  press(tree, "Copy commands");
  tree = await f.tree();
  assert.deepEqual(f.copied, [TEMPLATE.join("\n")]);
  assert.ok(texts(tree).some((t) => t.includes("Commands copied")));
});

test("FixTemplate says so when the clipboard fails, without the error text, and has no copy control without a clipboard", async () => {
  const f = fixTemplate({ clipboard: "fails" });
  let tree = await f.tree();
  press(tree, "Copy commands");
  tree = await f.tree();
  const all = texts(tree);
  assert.ok(all.some((t) => t.includes("Could not copy")));
  assert.equal(all.join("\n").includes("alice"), false);
  assert.deepEqual(all.slice(0, 2), TEMPLATE);
  const none = await fixTemplate({ clipboard: "none" }).tree();
  assert.equal(none.some((n) => n.type === "Pressable"), false);
  assert.deepEqual(texts(none).slice(0, 2), TEMPLATE);
});

test("FixTemplate draws nothing without lines", () => {
  const { FixTemplate } = load("FixTemplate.tsx", { react: { useState: (i: unknown) => [i, () => {}] }, "@getpaseo/plugin/client/ui": { copyText: async () => {} }, "./controls.tsx": load("controls.tsx") }) as { FixTemplate: (p: Props) => unknown };
  assert.deepEqual(hosts(FixTemplate({ styles: styles.makeStyles(sentinelTheme, { compact: true }), lines: undefined })), []);
  assert.deepEqual(hosts(FixTemplate({ styles: styles.makeStyles(sentinelTheme, { compact: true }), lines: [] })), []);
});

test("Settings shows the template next to the Executable field, with a fixed note and the copy control", async () => {
  const rt = hookRuntime();
  const input = (p: Props) => ({ type: "SettingsInput", props: p });
  const passthrough = (p: Props) => ({ type: "Section", props: { children: p.children } });
  const { SettingsPage } = load("SettingsPage.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View" },
    "@getpaseo/plugin/client": { useSettings: () => ({ status: "ready", revision: "1", values: {}, save: async () => true }) },
    "@getpaseo/plugin/client/ui": { SettingsAction: input, SettingsCard: passthrough, SettingsInput: input, SettingsSection: passthrough },
    "../shared/sanitize.ts": { CAPS: { title: 100 }, sanitizeText: (s: string) => s },
    "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel,
    "./FixTemplate.tsx": load("FixTemplate.tsx", { react: rt.react, "@getpaseo/plugin/client/ui": { copyText: async () => {} }, "./controls.tsx": load("controls.tsx") }),
  }) as { SettingsPage: (p: Props) => unknown };
  const tree = await rt.settle(SettingsPage, { styles: styles.makeStyles(sentinelTheme, { compact: true }), onDone: () => {} });
  const labels = tree.filter((n) => n.type === "SettingsInput").map((n) => n.props.label);
  const at = tree.findIndex((n) => n.type === "SettingsInput" && n.props.label === "Executable");
  const next = tree.slice(at + 1).find((n) => n.type === "Text" || n.type === "SettingsInput");
  assert.equal(next?.type, "Text", "the hint follows the Executable field directly");
  assert.ok(labels.includes("Workspace"));
  const all = texts(tree);
  for (const line of TEMPLATE) assert.ok(all.includes(line));
  assert.ok(all.some((t) => t.includes("your own terminal") && t.includes("Nothing here runs them")));
  assert.ok(all.includes("Copy commands"));
});

test("no source in the plugin gains a process, network call or write for this hint", () => {
  const src = readFileSync(new URL("../client/FixTemplate.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /child_process|spawn|exec\(|fetch\(|writeFile|\.send\(/);
  assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML/);
});
