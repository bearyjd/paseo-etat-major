import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStyles } from "../client/styles.ts";
import * as record from "../shared/record-contract.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { assertActionsBeforePatch, assertOnlyCopy, assertPatchSelectable } from "./patch-layout-check.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

const project = "paseo-etat-major";

function panel(data: unknown, reply: unknown) {
  const rt = hookRuntime();
  const calls: unknown[] = [];
  const copied: string[] = [];
  const { RecordEdit } = load("RecordEdit.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput" },
    "@getpaseo/plugin/client": { useRpc: (contract: { name: string }) => async (input: unknown) => (calls.push([contract.name, input]), reply) },
    "@getpaseo/plugin/client/ui": { copyText: async (value: string) => { copied.push(value); } },
    "../shared/record-contract.ts": record,
    "./controls.tsx": load("controls.tsx"),
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), data };
  return { calls, copied, settle: () => rt.settle(RecordEdit, props) };
}
const field = (tree: { type: unknown; props: Props }[], label: string) => {
  const node = tree.find((n) => n.type === "TextInput" && n.props.accessibilityLabel === label);
  assert.ok(node, label);
  return (value: string) => (node.props.onChangeText as (v: string) => void)(value);
};
const task = { kind: "task", id: `${project}/0012`, acceptance: ["First"], dependsOn: [`${project}/0003`] };

test("the form is closed until asked and says it cannot mark work done", async () => {
  const p = panel(task, { ok: true, patch: "x" });
  const first = await p.settle();
  assert.ok(!first.some((n) => n.type === "TextInput"));
  press(first, "Edit task acceptance and dependencies");
  const open = texts(await p.settle());
  assert.ok(open.some((line) => line.includes("cannot mark work done or record acceptance")));
  assert.equal(p.calls.length, 0);
});

test("a task preview sends only the lists that were edited, with project-scoped dependencies", async () => {
  const p = panel(task, { ok: true, patch: "--- a/x\n+++ b/x\n" });
  press(await p.settle(), "Edit task acceptance and dependencies");
  field(await p.settle(), "New acceptance item")("Second");
  press(await p.settle(), "Add acceptance item");
  press(await p.settle(), "Preview changes");
  await p.settle();
  assert.equal(JSON.stringify(p.calls), JSON.stringify([["etat-major.record.prepare-change", { kind: "task", record: task.id, acceptance: ["First", "Second"] }]]));

  const q = panel(task, { ok: true, patch: "P" });
  press(await q.settle(), "Edit task acceptance and dependencies");
  field(await q.settle(), "New dependency task number")("0004");
  press(await q.settle(), "Add dependency");
  press(await q.settle(), `Remove dependency ${project}/0003`);
  press(await q.settle(), "Preview changes");
  const shown = await q.settle();
  assert.equal(JSON.stringify(q.calls[0]), JSON.stringify(["etat-major.record.prepare-change", { kind: "task", record: task.id, depends_on: [`${project}/0004`] }]));
  press(shown, "Copy Git patch");
  assert.deepEqual(q.copied, ["P"]);
});

test("nothing is sent without an edit, and a non-numeric dependency is not added", async () => {
  const p = panel(task, { ok: true, patch: "x" });
  press(await p.settle(), "Edit task acceptance and dependencies");
  press(await p.settle(), "Preview changes");
  field(await p.settle(), "New dependency task number")("abc");
  press(await p.settle(), "Add dependency");
  press(await p.settle(), "Preview changes");
  await p.settle();
  assert.equal(p.calls.length, 0);
});

test("a feature gets numbered acceptance items and no dependency controls", async () => {
  const feature = { kind: "feature", id: `${project}/0007`, acceptance: [{ id: "a1", text: "One" }] };
  const p = panel(feature, { ok: true, patch: "x" });
  press(await p.settle(), "Edit feature acceptance");
  const form = await p.settle();
  assert.ok(!texts(form).includes("Dependencies"));
  field(form, "New acceptance item")("Two");
  press(await p.settle(), "Add acceptance item");
  press(await p.settle(), "Preview changes");
  await p.settle();
  assert.equal(JSON.stringify(p.calls), JSON.stringify([["etat-major.record.prepare-change", { kind: "feature", record: feature.id, acceptance: [{ id: "a1", text: "One" }, { id: "a2", text: "Two" }] }]]));
});

test("a stale answer shows its own sentence and no patch", async () => {
  const p = panel(task, { ok: false, code: "stale" });
  press(await p.settle(), "Edit task acceptance and dependencies");
  press(await p.settle(), "Remove acceptance item 1");
  press(await p.settle(), "Preview changes");
  const shown = await p.settle();
  assert.ok(texts(shown).some((line) => line.startsWith("État-major has newer records")));
  assert.ok(!texts(shown).includes("Copy Git patch"));
});

test("record edit: Copy Git patch and its confirmation come before the patch, which stays selectable", async () => {
  const patch = "--- a/x\n+++ b/x\n@@\n-a\n+b\n";
  const p = panel(task, { ok: true, patch });
  press(await p.settle(), "Edit task acceptance and dependencies");
  field(await p.settle(), "New acceptance item")("Second");
  press(await p.settle(), "Add acceptance item");
  press(await p.settle(), "Preview changes");
  const shown = await p.settle();
  assertOnlyCopy(shown);
  assertActionsBeforePatch(shown, { primary: "Copy Git patch", patch });
  press(shown, "Copy Git patch");
  const copied = await p.settle();
  assertActionsBeforePatch(copied, { primary: "Copy Git patch", confirmation: "Git patch copied.", patch });
  assertPatchSelectable(copied, patch);
});
