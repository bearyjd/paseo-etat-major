import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createPlugin } from "../server/plugin.ts";
import { changedRecordFields, patchTouchesOnly } from "../server/record-patch.ts";
import { createRunner } from "../server/runner.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { RecordChangeInput } from "../shared/record-contract.ts";
import { fakeServer } from "./fake-server.ts";
import { SETTINGS, harness, type Script } from "./runner-harness.ts";

const REV = "78a5ba3123962908";
const project = "paseo-etat-major";
const task = `${project}/0012`;
const feature = `${project}/0007`;
const patch = (file: string) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-a\n+b\n`;

test("the runner sends a record proposal to `record propose` and tells stale from unsupported", async () => {
  const run = async (reply: { stdout?: string; stderr?: string; code?: number }) => {
    const script: Script = (c) => (c.args[0] === "--version" ? { stdout: "etat-major 0.6.0\n" } : reply);
    const h = harness(script);
    const result = await createRunner(h.deps).proposeRecord(SETTINGS, { kind: "task", record: "0042", base: REV, set: { acceptance: ["x"] } });
    return { result, h };
  };
  const ok = await run({ stdout: "PATCH" });
  assert.deepEqual(ok.result, { ok: true, patch: "PATCH" });
  assert.deepEqual(ok.h.calls.find((c) => c.args[0] === "record")!.args.slice(0, 2), ["record", "propose"]);
  assert.deepEqual(JSON.parse(Object.values(ok.h.fs.written)[0]!), { schema: "etat-major/record-proposal@1", kind: "task", record: "0042", base: REV, set: { acceptance: ["x"] } });
  assert.deepEqual((await run({ code: 1, stderr: "error: stale: the task changed\n" })).result, { ok: false, code: "stale" });
  assert.deepEqual((await run({ code: 2, stderr: "etat-major: error: argument command: invalid choice: 'record' (choose)\n" })).result, { ok: false, code: "unsupported" });
  assert.deepEqual((await run({ code: 2, stderr: "error: set.status: invalid\n" })).result, { ok: false, code: "invalid" });
  // Recorded from État-major 0.6.1: the refusal names the proposal file and field before the word stale.
  assert.deepEqual((await run({ code: 1, stderr: "error: /tmp/etat-major-home-x/proposal.json: field 'base': stale: the task changed after the export this proposal was based on; export again and review the current record\n" })).result, { ok: false, code: "stale" });
  assert.deepEqual((await run({ code: 2, stderr: "error: /tmp/etat-major-home-x/proposal.json: field 'set.depends_on': duplicate entry\n" })).result, { ok: false, code: "invalid" });
});

test("only fields that differ are proposed, dependencies are project-local and another project is refused", () => {
  const row = { id: task, acceptance: ["one"], blockers: [], explicitly_blocked: false, depends_on: [`${project}/0003`], revision: REV };
  const input = (extra: object) => RecordChangeInput.parse({ kind: "task", record: task, ...extra });
  assert.deepEqual(changedRecordFields(input({ acceptance: ["one"] }), row, project), {});
  assert.deepEqual(changedRecordFields(input({ acceptance: ["one", "two"], depends_on: [`${project}/0003`, `${project}/0004`] }), row, project), { acceptance: ["one", "two"], depends_on: ["0003", "0004"] });
  assert.equal(changedRecordFields(input({ depends_on: ["other/0001"] }), row, project), undefined);
  const frow = { id: feature, acceptance: [{ id: "a1", text: "t", state: "unverified" as const }], revision: REV };
  const f = RecordChangeInput.parse({ kind: "feature", record: feature, acceptance: [{ id: "a1", text: "t" }] });
  assert.deepEqual(changedRecordFields(f, frow, project), {});
});

test("the input needs a change, bounds its fields and refuses a task field on a feature", () => {
  assert.equal(RecordChangeInput.safeParse({ kind: "task", record: task }).success, false);
  assert.equal(RecordChangeInput.safeParse({ kind: "task", record: task, acceptance: [""] }).success, false);
  assert.equal(RecordChangeInput.safeParse({ kind: "feature", record: feature, acceptance: [{ id: "A 1", text: "t" }] }).success, false);
  assert.equal(RecordChangeInput.safeParse({ kind: "feature", record: feature, depends_on: [task] }).success, false);
  assert.equal(RecordChangeInput.safeParse({ kind: "task", record: task, depends_on: [] }).success, true);
});

test("a patch must touch exactly the one record file", () => {
  assert.equal(patchTouchesOnly(patch(`tasks/${project}/0012-pilot.md`), "task", project, "0012"), true);
  assert.equal(patchTouchesOnly(patch(`tasks/${project}/0013-pilot.md`), "task", project, "0012"), false);
  assert.equal(patchTouchesOnly(patch(`features/${project}/0012-pilot.md`), "task", project, "0012"), false);
  assert.equal(patchTouchesOnly(patch(`tasks/${project}/0012-x/../../../etc.md`), "task", project, "0012"), false);
  assert.equal(patchTouchesOnly(patch(`tasks/${project}/0012-a.md`) + patch(`tasks/${project}/0012-b.md`), "task", project, "0012"), false);
});

test("a record patch with extended git headers or extra sections is refused, even for the right file", () => {
  const file = `tasks/${project}/0012-pilot.md`;
  const ok = (p: string) => patchTouchesOnly(p, "task", project, "0012");
  const head = `diff --git a/${file} b/${file}\n`;
  const body = patch(file).slice(head.length);
  assert.equal(ok(patch(file)), true);
  assert.equal(ok(`${head}index 1234567..89abcde 100644\n${body}`), true);
  for (const extra of ["old mode 100644\nnew mode 100755\n", "new mode 100755\n", "deleted file mode 100644\n", "new file mode 100644\n", "rename from x.md\nrename to y.md\n", "similarity index 90%\n", "index 1234567..89abcde 120000\n", "GIT binary patch\n"]) {
    assert.equal(ok(`${head}${extra}${body}`), false, extra);
  }
  assert.equal(ok(`${patch(file)}old mode 100644\nnew mode 100755\n`), false);
  assert.equal(ok(`${patch(file)}--- a/other.md\n+++ b/other.md\n@@ -1 +1 @@\n-a\n+b\n`), false);
  assert.equal(ok(patch(file).replace("@@ -1 +1 @@", "@@ -1 +1,2 @@")), false);
  assert.equal(ok(patch(file).replace(/\n$/, "")), false);
  assert.equal(patchTouchesOnly(`${head}index 1234567..89abcde 120000\n${body}`, "task", project, "0012"), false);
});

test("a record file with a space in its name is accepted, and only that exact path", () => {
  const spaced = `tasks/${project}/0012-first release.md`;
  assert.equal(patchTouchesOnly(patch(spaced), "task", project, "0012"), true);
  assert.equal(patchTouchesOnly(patch(spaced).replace(/\n--- a\/(.*)\n\+\+\+ b\/(.*)\n/, "\n--- a/$1\t\n+++ b/$2\t\n"), "task", project, "0012"), true);
  assert.equal(patchTouchesOnly(patch(`features/${project}/0007-a b.md`), "feature", project, "0007"), true);
  // A header that merely starts with the real path, a different spaced path, or a path leaving the directory is refused.
  assert.equal(patchTouchesOnly(patch(spaced).replaceAll("first release", "first release b/x"), "task", project, "0012"), false);
  assert.equal(patchTouchesOnly(patch(spaced).replace("+++ b/", "+++ b/x"), "task", project, "0012"), false);
  assert.equal(patchTouchesOnly(patch(`tasks/${project}/0012-a b/../c.md`), "task", project, "0012"), false);
});

test("the RPC asks État-major with the exported revision and reports stale, unsupported and no-change", async (t) => {
  const exported = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const roadmap = exported.roadmap!;
  const withRevision = { ...exported, roadmap: { ...roadmap,
    task_details: roadmap.task_details.map((row) => ({ ...row, revision: REV, depends_on: [] })),
    feature_details: roadmap.feature_details.map((row) => ({ ...row, revision: REV })) } };
  const taskId = roadmap.task_details[0]!.id;
  const featureId = roadmap.feature_details[0]!.id;
  const source = withRevision;
  const host = fakeServer({ executable: "/test/etat-major", workspace: "/tmp", project: exported.project });
  const asked: unknown[] = [];
  let reply: Awaited<ReturnType<Parameters<typeof createPlugin>[1]["proposeRecord"]>> = { ok: true, patch: patch(`tasks/${exported.project}/${taskId.split("/")[1]}-x.md`) };
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: source, exportedAt: "2026-12-06T12:00:00Z", version: "0.6.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }), exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }),
    previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async (_s, p) => (asked.push(p), reply),
  }, () => Date.UTC(2026, 11, 6, 12), { readConfig: async () => undefined, createDraft: async () => { throw new Error("no"); } });
  t.after(stop);
  const call = (input: object) => host.call("etat-major.record.prepare-change", input);
  const ok = await call({ kind: "task", record: taskId, acceptance: ["A new criterion"] });
  assert.deepEqual(ok, { ok: true, patch: (reply as { patch: string }).patch });
  assert.deepEqual(asked, [{ kind: "task", record: taskId.split("/")[1], base: REV, set: { acceptance: ["A new criterion"] } }]);
  assert.deepEqual(await call({ kind: "task", record: taskId, acceptance: roadmap.task_details[0]!.acceptance }), { ok: false, code: "no-change" });
  assert.equal(asked.length, 1);
  reply = { ok: false, code: "stale" };
  assert.deepEqual(await call({ kind: "task", record: taskId, acceptance: ["x"] }), { ok: false, code: "stale" });
  assert.deepEqual(await call({ kind: "task", record: `${project}/9999`, acceptance: ["x"] }), { ok: false, code: "unsupported" });
  reply = { ok: true, patch: patch(`tasks/${project}/0099-other.md`) };
  assert.deepEqual(await call({ kind: "task", record: taskId, acceptance: ["y"] }), { ok: false, code: "unavailable" });
  assert.ok(featureId);
  // An export without revisions cannot refuse a stale base, so no change is offered.
  const plain = fakeServer({ executable: "/test/etat-major", workspace: "/tmp", project: exported.project });
  const stopPlain = createPlugin(plain.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: exported, exportedAt: "2026-12-06T12:00:00Z", version: "0.5.1" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }), exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }),
    previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => { throw new Error("must not ask"); },
  }, () => Date.UTC(2026, 11, 6, 12), { readConfig: async () => undefined, createDraft: async () => { throw new Error("no"); } });
  t.after(stopPlain);
  assert.deepEqual(await plain.call("etat-major.record.prepare-change", { kind: "task", record: taskId, acceptance: ["z"] }), { ok: false, code: "unsupported" });
});
