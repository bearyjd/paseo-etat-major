import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStyles } from "../client/styles.ts";
import * as record from "../shared/record-contract.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { assertActionsBeforePatch, assertOnlyCopy, assertPatchSelectable } from "./patch-layout-check.ts";
import { isCopyStep, isPrStep } from "./next-steps-check.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

const project = "paseo-etat-major";

const DRAFT = { repository: "example/project", digest: "a".repeat(64) };

const { followNote } = load("NextSteps.tsx") as { followNote: (remembered: boolean) => string };
function panel(data: unknown, reply: unknown, created: unknown = { ok: true, number: 21, remembered: true }) {
  const rt = hookRuntime();
  const calls: unknown[] = [];
  const copied: string[] = [];
  const opened: string[] = [];
  const { RecordEdit } = load("RecordEdit.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput" },
    "@getpaseo/plugin/client": {
      useRpc: (contract: { name: string }) => async (input: unknown) => {
        calls.push([contract.name, input]);
        if (!contract.name.endsWith("create-draft")) return reply;
        if (created instanceof Error) throw created;
        return created;
      },
      openExternalUrl: async (url: string) => { opened.push(url); },
    },
    "@getpaseo/plugin/client/ui": { copyText: async (value: string) => { copied.push(value); } },
    "../shared/record-contract.ts": record,
    "./controls.tsx": load("controls.tsx"),
    "./NextSteps.tsx": load("NextSteps.tsx"),
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), data };
  return { calls, copied, opened, settle: () => rt.settle(RecordEdit, props) };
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

const PATCH = "--- a/x\n+++ b/x\n@@\n-a\n+b\n";
async function previewed(created?: unknown, draft: unknown = DRAFT) {
  const p = panel(task, { ok: true, patch: PATCH, ...(draft ? { draft } : {}) }, created);
  press(await p.settle(), "Edit task acceptance and dependencies");
  press(await p.settle(), "Remove acceptance item 1");
  press(await p.settle(), "Preview changes");
  return { ...p, shown: await p.settle() };
}
const creates = (calls: unknown[]) => (calls as [string, unknown][]).filter(([name]) => name === "etat-major.record.create-draft");

test("record edit: a draft PR needs its own tap, after the patch and the destination are shown", async () => {
  const p = await previewed();
  assertActionsBeforePatch(p.shown, { primary: "Create draft PR", patch: PATCH, before: ["Copy Git patch"] });
  assertPatchSelectable(p.shown, PATCH);
  assert.ok(texts(p.shown).some((line) => line.includes("example/project")));
  assert.equal(creates(p.calls).length, 0);
  // Two taps on the same screen still ask once.
  press(p.shown, "Create draft PR");
  press(p.shown, "Create draft PR");
  await p.settle();
  const done = await p.settle();
  assert.equal(JSON.stringify(creates(p.calls)), JSON.stringify([["etat-major.record.create-draft", { change: { kind: "task", record: task.id, acceptance: [] }, digest: DRAFT.digest }]]));
  const lines = texts(done);
  assert.ok(lines.includes("Draft PR #21 in example/project."));
  assert.ok(lines.includes("https://github.com/example/project/pull/21"));
  assert.ok(lines.includes(followNote(true)));
  assert.equal(lines.filter(isPrStep).length, 1);
  assert.ok(!lines.includes("Create draft PR"));
  press(done, "Open pull request");
  assert.deepEqual(p.opened, ["https://github.com/example/project/pull/21"]);
});

test("record edit: a pull request whose link was not saved says that Needs you will not list it", async () => {
  const p = panel(task, { ok: true, patch: PATCH, draft: DRAFT }, { ok: true, number: 21, remembered: false });
  press(await p.settle(), "Edit task acceptance and dependencies");
  press(await p.settle(), "Remove acceptance item 1");
  press(await p.settle(), "Preview changes");
  press(await p.settle(), "Create draft PR");
  await p.settle();
  const lines = texts(await p.settle());
  assert.ok(lines.includes("Draft PR #21 in example/project.") && lines.includes(followNote(false)));
});

test("record edit: copying works beside the draft offer and publishes nothing", async () => {
  const p = await previewed();
  press(p.shown, "Copy Git patch");
  const lines = texts(await p.settle());
  assert.deepEqual(p.copied, [PATCH]);
  assert.equal(lines.filter(isCopyStep).length, 1);
  assert.equal(creates(p.calls).length, 0);
});

test("record edit: each refusal says what to do, keeps the patch and shows no pull request", async () => {
  for (const [created, words] of [
    [{ ok: false, code: "stale" }, "Refresh Planning"], [{ ok: false, code: "record-changed" }, "Preview the changes again"],
    [{ ok: false, code: "base-changed" }, "differs from this workspace"], [{ ok: false, code: "pr-closed" }, "already closed"],
    [{ ok: false, code: "unavailable" }, "unavailable"], [{ ok: false, code: "github-failed" }, "retry"], [new Error("offline"), "retry"],
  ] as const) {
    const p = await previewed(created);
    press(p.shown, "Create draft PR");
    await p.settle();
    const tree = await p.settle();
    const alert = tree.find((n) => n.type === "Text" && n.props.accessibilityRole === "alert");
    assert.ok(alert && texts([alert])[0]!.includes(words), words);
    assert.ok(!texts(tree).some((line) => line.startsWith("Draft PR #")));
    assertPatchSelectable(tree, PATCH);
  }
});

test("record edit: changing the form drops the preview, so an older edit cannot be published", async () => {
  const p = await previewed();
  press(p.shown, `Remove dependency ${project}/0003`);
  const lines = texts(await p.settle());
  assert.ok(!lines.includes("Create draft PR") && !lines.includes(PATCH));
});

test("record edit: hidden characters are marked and named before anything can be published", async () => {
  const p = panel(task, { ok: true, patch: `${PATCH}+x\u202Ey\n`, draft: DRAFT });
  press(await p.settle(), "Edit task acceptance and dependencies");
  press(await p.settle(), "Remove acceptance item 1");
  press(await p.settle(), "Preview changes");
  const lines = texts(await p.settle());
  const warning = lines.findIndex((line) => line.includes("hidden characters"));
  assert.ok(warning >= 0 && warning < lines.indexOf("Create draft PR"));
  assert.ok(lines.includes(`${PATCH}+x\uFFFDy\n`));
});

test("record edit: nothing sits in a side by side row, which would run past a 360 wide screen or at large text", async () => {
  const p = await previewed();
  press(p.shown, "Create draft PR");
  await p.settle();
  for (const tree of [p.shown, await p.settle()]) {
    assert.deepEqual(tree.filter((n) => [n.props.style].flat().some((s) => (s as { flexDirection?: string } | undefined)?.flexDirection === "row")), []);
    for (const n of tree.filter((n) => n.type === "Pressable")) assert.ok((n.props.style as { minHeight: number }).minHeight >= 44);
  }
});
