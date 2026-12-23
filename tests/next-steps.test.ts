import assert from "node:assert/strict";
import { test } from "node:test";
import * as review from "../shared/review-contract.ts";
import { makeStyles } from "../client/styles.ts";
import { assertNoReassurance, isCopyStep, isPrStep, steps } from "./next-steps-check.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, type Node, type Props } from "./ui-harness.ts";
import { texts } from "./ui-harness.ts";
import { assertActionsBeforePatch, assertOnlyCopy, assertPatchSelectable } from "./patch-layout-check.ts";

const DRAFT = { repository: "example/project", digest: "a".repeat(64) };
const PATCH = "--- a/x\n+++ b/x\n@@\n-status: review\n+status: doing\n";
const rn = { Text: "Text", View: "View", Pressable: "Pressable", TextInput: "TextInput" };

function board(opts: { status?: unknown; draft?: unknown; created?: unknown } = {}) {
  const rt = hookRuntime();
  let status: unknown = opts.status ?? { kind: "none" };
  const copied: string[] = [];
  const calls: string[] = [];
  const created = opts.created ?? { ok: true, number: 7, remembered: true };
  const controls = load("controls.tsx");
  const next = load("NextSteps.tsx");
  const client = {
    useRpc: (contract: { name: string }) => async () => {
      calls.push(contract.name);
      if (contract.name.endsWith("review.prepare")) return { ok: true, patch: PATCH, draft: opts.draft };
      if (contract.name.endsWith("create-draft")) {
        if ((created as { ok: boolean }).ok) status = { kind: "linked", repository: DRAFT.repository, number: 7, state: "draft" };
        return created;
      }
      return status;
    },
    openExternalUrl: async () => {},
  };
  const taskReview = load("TaskReview.tsx", {
    react: rt.react, "react-native": rn, "@getpaseo/plugin/client": client,
    "@getpaseo/plugin/client/ui": { copyText: async (value: string) => { copied.push(value); }, Icon: undefined },
    "../shared/review-contract.ts": review, "./controls.tsx": controls, "./NextSteps.tsx": next,
  });
  const { TaskReviewWorkflow } = load("TaskReviewWorkflow.tsx", {
    react: rt.react, "react-native": rn, "@getpaseo/plugin/client": client,
    "../shared/review-contract.ts": review, "./controls.tsx": controls, "./NextSteps.tsx": next, "./TaskReview.tsx": taskReview,
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), taskId: "project/0012", canReview: true, exportedAt: "t", session: null };
  const settle = () => rt.settle(TaskReviewWorkflow, props);
  const type = async (label: string, value: string) => {
    const hit = (await settle()).find((n: Node) => n.type === "TextInput" && n.props.accessibilityLabel === label);
    assert.ok(hit, label);
    (hit.props.onChangeText as (v: string) => void)(value);
  };
  const tap = async (label: string) => (press(await settle(), label), settle());
  const toPreview = async () => {
    await tap("Approve");
    await type("Reviewer name", "Alex");
    return tap("Preview Git patch");
  };
  return { settle, tap, toPreview, copied, calls, set: (next: unknown) => { status = next; } };
}

test("the Review card says once, before the buttons, that its choices only prepare a patch", async () => {
  const b = board();
  const lines = texts(await b.settle());
  const note = "Each choice prepares a Git patch for review. It does not change the workspace.";
  assert.equal(lines.filter((line) => line === note).length, 1);
  assert.ok(lines.indexOf(note) < lines.indexOf("Approve"));
  assertNoReassurance(lines);
  // It describes the buttons, so it goes away with them.
  assert.ok(!texts(await b.tap("Approve")).includes(note));
});

test("no next-step text appears before a patch is copied or a draft PR exists", async () => {
  const b = board({ draft: DRAFT });
  assert.deepEqual(steps(texts(await b.settle())), []);
  const preview = texts(await b.toPreview());
  assert.ok(preview.includes(PATCH));
  assert.deepEqual(steps(preview), []);
});

test("after Create draft PR the PR card says to merge it, pull the workspace on the host and tap Refresh", async () => {
  const b = board({ draft: DRAFT });
  await b.toPreview();
  const done = texts(await b.tap("Create draft PR"));
  assert.ok(done.includes("Review PR #7 · Draft"));
  const shown = steps(done);
  assert.equal(shown.length, 1);
  assert.ok(isPrStep(shown[0]!));
  assert.ok(!done.includes("Create draft PR"));
  assertNoReassurance(done);
});

test("the PR text stays while the PR is open and is gone once it is merged or closed", async () => {
  const b = board({ status: { kind: "linked", repository: "example/project", number: 7, state: "open" } });
  assert.ok(isPrStep(steps(texts(await b.settle()))[0]!));
  for (const state of ["merged", "closed", "unavailable"]) {
    const other = board({ status: { kind: "linked", repository: "example/project", number: 7, state, proposal: { task: "project/0012", reviewer: "Alex", outcome: "approve" } } });
    const lines = texts(await other.settle());
    assert.deepEqual(steps(lines), [], state);
    assertNoReassurance(lines);
  }
});

test("after Copy Git patch the card says what to run on the host and not that a PR exists", async () => {
  const b = board({ draft: DRAFT });
  await b.toPreview();
  const done = texts(await b.tap("Copy Git patch"));
  assert.deepEqual(b.copied, [PATCH]);
  assert.ok(done.includes("Git patch copied."));
  const shown = steps(done);
  assert.equal(shown.length, 1);
  assert.ok(isCopyStep(shown[0]!));
  assertNoReassurance(done);
  // Going back drops it.
  assert.deepEqual(steps(texts(await b.tap("Back to review actions"))), []);
});

test("the copy text is the one shown when no draft PR is offered", async () => {
  const b = board();
  await b.toPreview();
  assert.ok(isCopyStep(steps(texts(await b.tap("Copy Git patch")))[0]!));
});

test("a PR that exists but whose task link was not saved still gets the PR text, not the copy text", async () => {
  const b = board({ draft: DRAFT, created: { ok: true, number: 7, remembered: false } });
  await b.toPreview();
  await b.tap("Copy Git patch");
  const lines = texts(await b.tap("Create draft PR"));
  const shown = steps(lines);
  assert.equal(shown.length, 1);
  assert.ok(isPrStep(shown[0]!));
});

test("task review: the action and its confirmation come before the patch, which stays selectable", async () => {
  const b = board({ draft: DRAFT });
  const preview = await b.toPreview();
  assertActionsBeforePatch(preview, { primary: "Create draft PR", patch: PATCH, before: ["Copy Git patch"] });
  assertPatchSelectable(preview, PATCH);
  const lines = texts(preview);
  assert.ok(lines.indexOf("Create draft PR") < lines.indexOf("Copy Git patch"), "draft PR is primary, Copy secondary");
  const copied = await b.tap("Copy Git patch");
  assertActionsBeforePatch(copied, { primary: "Create draft PR", lastAction: "Copy Git patch", confirmation: "Git patch copied.", patch: PATCH });
  const after = texts(copied);
  const next = after.findIndex(isCopyStep);
  assert.equal(after.filter(isCopyStep).length, 1);
  assert.ok(next > after.indexOf("Git patch copied.") && next < after.indexOf(PATCH), "next steps sit under the confirmation");
  assertPatchSelectable(copied, PATCH);
});

test("task review without GitHub: Copy Git patch is the only action, before the patch, with its confirmation under it", async () => {
  const b = board();
  const preview = await b.toPreview();
  assertOnlyCopy(preview);
  assertActionsBeforePatch(preview, { primary: "Copy Git patch", patch: PATCH });
  const copied = await b.tap("Copy Git patch");
  assertOnlyCopy(copied);
  assertActionsBeforePatch(copied, { primary: "Copy Git patch", confirmation: "Git patch copied.", patch: PATCH });
  assertPatchSelectable(copied, PATCH);
});

test("a merged review PR says whether the workspace has the change, and never claims it without an answer", async () => {
  const shown = async (workspace?: string) => {
    const b = board({ status: { kind: "linked", repository: "example/project", number: 7, state: "merged", ...(workspace ? { workspace } : {}), proposal: { task: "project/0012", reviewer: "Alex", outcome: "approve" } } });
    const lines = texts(await b.settle());
    assertNoReassurance(lines);
    return lines.filter((line) => line.includes("merged change"));
  };
  assert.match((await shown("behind")).join(), /^This merged change is not in the workspace yet\. Pull the workspace on the host, then tap Refresh\.$/);
  assert.match((await shown("in")).join(), /^This merged change has reached the workspace\. If this page still shows older values, tap Refresh\./);
  for (const answer of ["unknown", undefined]) assert.match((await shown(answer)).join(), /^It could not be told whether/);
});
