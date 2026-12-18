import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeStyles } from "../client/styles.ts";
import { prepareMilestoneMovePatch } from "../server/milestone-patch.ts";
import * as milestone from "../shared/milestone-contract.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { assertActionsBeforePatch, assertOnlyCopy, assertPatchSelectable } from "./patch-layout-check.ts";
import { assertNoReassurance, isCopyStep, isPrStep, steps } from "./next-steps-check.ts";
import { hookRuntime, hosts, load, press, textOf, texts, type Props } from "./ui-harness.ts";

const project = "paseo-etat-major";
const id = `${project}/m1`;
const source = await readFile(new URL("../fixtures/milestone-workspace/milestones/paseo-etat-major/m1-first-release.md", import.meta.url), "utf8");

async function workspace(t: { after: (callback: () => Promise<void>) => void }, body = source) {
  const root = await mkdtemp(join(tmpdir(), "paseo-milestone-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "milestones", project);
  await mkdir(directory, { recursive: true });
  const file = join(directory, "m1-first-release.md");
  await writeFile(file, body);
  return { root, directory, file };
}

test("a move patch changes only the horizon, applies with Git and never writes the file itself", async (t) => {
  const { root, file } = await workspace(t);
  const result = await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "next" }, "now");
  assert.equal(result.kind, "patch");
  if (result.kind !== "patch") return;
  assert.equal(await readFile(file, "utf8"), source);
  assert.equal(result.path, "milestones/paseo-etat-major/m1-first-release.md");
  execFileSync("git", ["apply", "--check"], { cwd: root, input: result.patch });
  execFileSync("git", ["apply"], { cwd: root, input: result.patch });
  assert.equal(await readFile(file, "utf8"), source.replace("horizon: now", "horizon: next"));
});

test("a quoted horizon and a trailing comment survive the rewrite", async (t) => {
  const body = source.replace("horizon: now", 'horizon: "now" # keep this');
  const { root, file } = await workspace(t, body);
  const result = await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "later" }, "now");
  assert.equal(result.kind, "patch");
  if (result.kind !== "patch") return;
  execFileSync("git", ["apply"], { cwd: root, input: result.patch });
  const next = await readFile(file, "utf8");
  assert.ok(next.includes("# keep this"));
  assert.equal(next, body.replace('horizon: "now" # keep this', 'horizon: later # keep this'));
});

test("moving to the current horizon, an unknown milestone or a bad file produces no patch", async (t) => {
  const { root, file } = await workspace(t);
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "now" }, "now"), { kind: "no-change" });
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, { milestone: `${project}/m9`, horizon: "next" }, "now"), { kind: "unavailable" });
  assert.deepEqual(await prepareMilestoneMovePatch(root, "other", { milestone: "other/m1", horizon: "next" }, "now"), { kind: "unavailable" });
  await writeFile(file, source.replace("horizon: now", "horizon: someday"));
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "next" }, "now"), { kind: "unavailable" });
  await writeFile(file, source.replace("id: m1", "id: m2"));
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "next" }, "now"), { kind: "unavailable" });
});

test("a file whose horizon differs from the export is refused as stale", async (t) => {
  const { root } = await workspace(t, source.replace("horizon: now", "horizon: later"));
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "next" }, "now"), { kind: "mismatch" });
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "later" }, "later"), { kind: "no-change" });
});

test("a symlinked milestone file is refused", async (t) => {
  const { root, file } = await workspace(t);
  await rm(file);
  await writeFile(join(root, "elsewhere.md"), source);
  await symlink(join(root, "elsewhere.md"), file);
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, { milestone: id, horizon: "next" }, "now"), { kind: "unavailable" });
});

test("the contract accepts only scoped ids and the three horizons", () => {
  assert.ok(milestone.MilestoneMoveInput.safeParse({ milestone: id, horizon: "next" }).success);
  for (const bad of [{ milestone: "m1", horizon: "next" }, { milestone: "../x/m1", horizon: "next" }, { milestone: id, horizon: "someday" }]) {
    assert.equal(milestone.MilestoneMoveInput.safeParse(bad).success, false);
  }
});

function panel(reply: unknown, draft: unknown = { ok: true, number: 21, remembered: true }, checkpoints: unknown[] = [], canEdit = true) {
  const rt = hookRuntime();
  const calls: unknown[] = [];
  const opened: string[] = [];
  const copied: string[] = [];
  const { MilestoneMove } = load("MilestoneMove.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput" },
    "@getpaseo/plugin/client": {
      useRpc: (contract: { name: string }) => async (input: unknown) => (calls.push([contract.name, input]), contract.name.endsWith("create-draft") ? draft : reply),
      openExternalUrl: async (url: string) => { opened.push(url); },
    },
    "@getpaseo/plugin/client/ui": { copyText: async (value: string) => { copied.push(value); } },
    "../shared/milestone-contract.ts": milestone,
    "../shared/roadmap-schema.ts": { HORIZONS, PROOFS: ["commit", "pr", "check", "release", "acceptance"] },
    "./NextSteps.tsx": load("NextSteps.tsx"),
    "./controls.tsx": load("controls.tsx"),
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), milestone: id, horizon: "now", checkpoints, canEdit };
  return { calls, copied, opened, settle: () => rt.settle(MilestoneMove, props) };
}

test("the panel offers only the other horizons, prepares on request and copies only on request", async () => {
  const patch = "--- a/x\n+++ b/x\n@@\n-horizon: now\n+horizon: next\n";
  const p = panel({ ok: true, patch });
  const initial = await p.settle();
  const labels = texts(initial);
  assert.ok(labels.includes("Move to Next") && labels.includes("Move to Later") && !labels.includes("Move to Now"));
  assert.equal(p.calls.length, 0);
  press(initial, "Move to Next");
  const shown = await p.settle();
  assert.equal(JSON.stringify(p.calls), JSON.stringify([["etat-major.milestone.prepare-move", { milestone: id, horizon: "next" }]]));
  assert.ok(texts(shown).includes(patch));
  assert.deepEqual(p.copied, []);
  press(shown, "Copy Git patch");
  assert.deepEqual(p.copied, [patch]);
});

test("a failed preparation shows its own fixed sentence and no patch", async () => {
  const p = panel({ ok: false, code: "milestone-changed" });
  press(await p.settle(), "Move to Later");
  const shown = texts(await p.settle());
  assert.ok(shown.some((line) => line.startsWith("The milestone could not be matched")));
  assert.ok(!shown.includes("Copy Git patch"));
});

test("a draft PR is offered only when publishing is configured and is created only on request", async () => {
  const patch = "--- a/x\n+++ b/x\n";
  const draft = { repository: "example/project", digest: "a".repeat(64) };
  const without = panel({ ok: true, patch });
  press(await without.settle(), "Move to Next");
  assert.ok(!texts(await without.settle()).includes("Create draft PR"));

  const p = panel({ ok: true, patch, draft });
  press(await p.settle(), "Move to Later");
  const shown = await p.settle();
  assert.equal(p.calls.length, 1);
  assert.ok(texts(shown).some((line) => line.includes("sends this milestone file to example/project")));
  press(shown, "Create draft PR");
  const done = await p.settle();
  assert.equal(JSON.stringify(p.calls[1]), JSON.stringify(["etat-major.milestone.create-draft", { move: { milestone: id, horizon: "later" }, digest: draft.digest }]));
  assert.ok(texts(done).includes("Draft PR #21 created in example/project."));
  assert.ok(!texts(done).includes("Create draft PR"));
  press(done, "Open pull request");
  await p.settle();
  assert.deepEqual(p.opened, ["https://github.com/example/project/pull/21"]);
});

test("a failed publish keeps the preview and shows its own sentence", async () => {
  const draft = { repository: "example/project", digest: "a".repeat(64) };
  const p = panel({ ok: true, patch: "--- a/x\n", draft }, { ok: false, code: "base-changed" });
  press(await p.settle(), "Move to Next");
  press(await p.settle(), "Create draft PR");
  const shown = texts(await p.settle());
  assert.ok(shown.some((line) => line.startsWith("The milestone on GitHub differs")));
  assert.ok(shown.includes("Create draft PR"));
});

const field = (tree: { type: unknown; props: Props }[], label: string) => {
  const node = tree.find((n) => n.type === "TextInput" && n.props.accessibilityLabel === label);
  assert.ok(node, label);
  return (value: string) => (node.props.onChangeText as (v: string) => void)(value);
};

test("the details form sends only the fields the reviewer filled in, and nothing until asked", async () => {
  const p = panel({ ok: true, patch: "--- a/x\n" });
  const first = await p.settle();
  assert.ok(!first.some((n) => n.type === "TextInput"));
  press(first, "Edit details");
  const form = await p.settle();
  assert.ok(form.some((n) => n.type === "Text" && textOf(n) === "Leave a field blank to keep it as it is."));
  assert.equal(form.find((n) => n.type === "Pressable" && n.props.disabled === true && texts(hosts(n.props.children)).includes("Preview changes")) !== undefined, true);
  field(form, "New outcome")("A clearer outcome");
  const filled = await p.settle();
  press(filled, "Preview changes");
  await p.settle();
  assert.equal(JSON.stringify(p.calls), JSON.stringify([["etat-major.milestone.prepare-move", { milestone: id, outcome: "A clearer outcome" }]]));
});

test("a date must look like a date, can be removed, and checkpoints are replaced as a whole list", async () => {
  const existing = [{ id: "c1", title: "Samples shown", proof: "check" }];
  const p = panel({ ok: true, patch: "--- a/x\n" }, undefined, existing);
  press(await p.settle(), "Edit details");
  field(await p.settle(), "New target date")("soon");
  const bad = await p.settle();
  assert.ok(texts(bad).includes("Use the form YYYY-MM-DD."));
  press(bad, "Preview changes");
  await p.settle();
  assert.equal(p.calls.length, 0);
  press(await p.settle(), "Remove the target date");
  field(await p.settle(), "New checkpoint title")("Release notes written");
  press(await p.settle(), "Proof: release");
  press(await p.settle(), "Add checkpoint");
  press(await p.settle(), "Remove checkpoint c1");
  press(await p.settle(), "Preview changes");
  await p.settle();
  assert.equal(JSON.stringify(p.calls), JSON.stringify([["etat-major.milestone.prepare-move", { milestone: id, target_date: null, checkpoints: [{ id: "c2", title: "Release notes written", proof: "release" }] }]]));
});

test("a draft created after an edit sends exactly the edited change", async () => {
  const draft = { repository: "example/project", digest: "a".repeat(64) };
  const p = panel({ ok: true, patch: "--- a/x\n", draft });
  press(await p.settle(), "Edit details");
  field(await p.settle(), "New outcome")("Updated");
  press(await p.settle(), "Preview changes");
  press(await p.settle(), "Create draft PR");
  await p.settle();
  assert.equal(JSON.stringify(p.calls[1]), JSON.stringify(["etat-major.milestone.create-draft", { move: { milestone: id, outcome: "Updated" }, digest: draft.digest }]));
});

test("an impossible calendar date is refused before anything is sent", async () => {
  const p = panel({ ok: true, patch: "--- a/x\n" });
  press(await p.settle(), "Edit details");
  field(await p.settle(), "New target date")("2026-02-31");
  const shown = await p.settle();
  assert.ok(texts(shown).includes("Use the form YYYY-MM-DD."));
  press(shown, "Preview changes");
  await p.settle();
  assert.equal(p.calls.length, 0);
});

test("details editing is not offered when the exporter sent no milestone revision", async () => {
  const labels = texts(await panel({ ok: true, patch: "x" }, undefined, [], false).settle());
  assert.ok(labels.includes("Move to Next"));
  assert.ok(!labels.includes("Edit details"));
});

test("next steps follow a copied patch or a draft PR whose link was not saved, and appear before neither", async () => {
  const draft = { repository: "example/project", digest: "a".repeat(64) };
  const p = panel({ ok: true, patch: "--- a/x\n", draft });
  press(await p.settle(), "Move to Next");
  const preview = texts(await p.settle());
  assert.deepEqual(steps(preview), []);
  const copied = texts((press(await p.settle(), "Copy Git patch"), await p.settle()));
  assert.ok(copied.includes("Git patch copied."));
  assert.equal(steps(copied).length, 1);
  assert.ok(isCopyStep(steps(copied)[0]!));
  assertNoReassurance(copied);
  // A new preview of the same patch starts without it.
  press(await p.settle(), "Move to Later");
  assert.deepEqual(steps(texts(await p.settle())), []);

  const unsaved = panel({ ok: true, patch: "--- a/x\n", draft }, { ok: true, number: 21, remembered: false });
  press(await unsaved.settle(), "Move to Next");
  press(await unsaved.settle(), "Copy Git patch");
  const made = texts((press(await unsaved.settle(), "Create draft PR"), await unsaved.settle()));
  assert.ok(made.includes("Draft PR #21 created in example/project."));
  assert.equal(steps(made).length, 1);
  assert.ok(isPrStep(steps(made)[0]!));
  assertNoReassurance(made);
});

test("milestone move: the primary action and its confirmation come before the patch, which stays selectable", async () => {
  const patch = "--- a/x\n+++ b/x\n@@\n-horizon: now\n+horizon: next\n";
  const draft = { repository: "example/project", digest: "a".repeat(64) };
  const configured = panel({ ok: true, patch, draft });
  press(await configured.settle(), "Move to Next");
  const shown = await configured.settle();
  assertActionsBeforePatch(shown, { primary: "Create draft PR", patch, before: ["Copy Git patch"] });
  assert.ok(texts(shown).indexOf("Create draft PR") < texts(shown).indexOf("Copy Git patch"));
  assertPatchSelectable(shown, patch);
  press(shown, "Copy Git patch");
  const copied = await configured.settle();
  assertActionsBeforePatch(copied, { primary: "Create draft PR", lastAction: "Copy Git patch", confirmation: "Git patch copied.", patch });
  const lines = texts(copied);
  assert.equal(lines.filter(isCopyStep).length, 1);
  assert.ok(lines.findIndex(isCopyStep) > lines.indexOf("Git patch copied.") && lines.findIndex(isCopyStep) < lines.indexOf(patch));
  press(copied, "Create draft PR");
  const done = await configured.settle();
  assertActionsBeforePatch(done, { primary: "Draft PR #21 created in example/project.", patch });
  assert.equal(texts(done).filter(isPrStep).length, 1);
  assert.ok(texts(done).findIndex(isPrStep) < texts(done).indexOf(patch));
});

test("milestone move without GitHub: only Copy Git patch, before the patch, with its confirmation under it", async () => {
  const patch = "--- a/x\n+++ b/x\n@@\n-horizon: now\n+horizon: next\n";
  const p = panel({ ok: true, patch });
  press(await p.settle(), "Move to Next");
  const shown = await p.settle();
  assertOnlyCopy(shown);
  assertActionsBeforePatch(shown, { primary: "Copy Git patch", patch });
  press(shown, "Copy Git patch");
  const copied = await p.settle();
  assertOnlyCopy(copied);
  assertActionsBeforePatch(copied, { primary: "Copy Git patch", confirmation: "Git patch copied.", patch });
  assertPatchSelectable(copied, patch);
});
