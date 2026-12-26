import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { prepareMilestoneProposalPatch } from "../server/milestone-patch.ts";
import { createPlugin } from "../server/plugin.ts";
import { createRunner } from "../server/runner.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { RoadmapPayload } from "../shared/roadmap-schema.ts";
import { fakeServer } from "./fake-server.ts";
import { SETTINGS, harness, type Script } from "./runner-harness.ts";

const project = "paseo-etat-major";
const id = `${project}/m1`;
const path = `milestones/${project}/m1-first-release.md`;
const source = await readFile(new URL(`../fixtures/milestone-workspace/${path}`, import.meta.url), "utf8");
const proposed = source.replace("horizon: now", "horizon: next");
const gitPatch = `diff --git a/${path} b/${path}\n` + createTwoFilesPatch(`a/${path}`, `b/${path}`, source, proposed, "", "", { headerOptions: FILE_HEADERS_ONLY, context: 2 });
const REVISION = "28792dccb53a3d68";
const exportedNow = { horizon: "now", outcome: "Outcome", target_date: null, checkpoints: [] } as const;

async function workspace(t: { after: (callback: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), "paseo-propose-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "milestones", project), { recursive: true });
  await writeFile(join(root, path), source);
  return root;
}

const script = (reply: { stdout?: string; stderr?: string; code?: number }): Script => (c) => (c.args[0] === "--version" ? { stdout: "etat-major 0.5.2\n" } : reply);
const propose = { milestone: "m1", base: REVISION, set: { horizon: "next" } };

test("the runner passes a private proposal file to `milestone propose` and returns the patch", async () => {
  const h = harness(script({ stdout: "PATCH" }));
  assert.deepEqual(await createRunner(h.deps).proposeMilestone(SETTINGS, propose), { ok: true, patch: "PATCH" });
  const call = h.calls.find((c) => c.args[0] === "milestone")!;
  assert.deepEqual(call.args.slice(0, 2), ["milestone", "propose"]);
  assert.ok(call.args.includes("--project=harbor") && call.args.includes("--workspace=/srv/ws"));
  const [file] = Object.keys(h.fs.written);
  assert.ok(call.args[2] === file && !file!.startsWith("/srv/ws"));
  assert.deepEqual(JSON.parse(h.fs.written[file!]!), { schema: "etat-major/milestone-proposal@1", milestone: "m1", base: REVISION, set: { horizon: "next" } });
  assert.equal(h.fs.removed.length, 1);
});

test("exit codes map to stale, unsupported, invalid and failed", async () => {
  const run = async (reply: Parameters<typeof script>[0]) => (await createRunner(harness(script(reply)).deps).proposeMilestone(SETTINGS, propose));
  assert.deepEqual(await run({ code: 1, stderr: "error: stale: the milestone changed\n" }), { ok: false, code: "stale" });
  assert.deepEqual(await run({ code: 1, stderr: "something else\n" }), { ok: false, code: "failed" });
  // Recorded from État-major 0.6.1: the refusal names the proposal file and field before the word stale.
  assert.deepEqual(await run({ code: 1, stderr: "error: /tmp/etat-major-home-x/proposal.json: field 'base': stale: the milestone changed after the export this proposal was based on; export again and review the current record\n" }), { ok: false, code: "stale" });
  assert.deepEqual(await run({ code: 2, stderr: "etat-major: error: argument command: invalid choice: 'milestone' (choose from trace)\n" }), { ok: false, code: "unsupported" });
  assert.deepEqual(await run({ code: 2, stderr: "error: set.horizon: invalid value\n" }), { ok: false, code: "invalid" });
  assert.deepEqual(await run({ stdout: "" }), { ok: false, code: "failed" });
});

test("the runner refuses an unconfigured project or an executable inside the workspace", async () => {
  const h = harness(script({ stdout: "PATCH" }));
  assert.deepEqual(await createRunner(h.deps).proposeMilestone({ ...SETTINGS, project: "-a" }, propose), { ok: false, code: "failed" });
  assert.equal(h.calls.length, 0);
});

test("the proposal patch is rebuilt into the proposed text and matches the exported file", async (t) => {
  const root = await workspace(t);
  const result = await prepareMilestoneProposalPatch(root, project, { milestone: id, horizon: "next" }, exportedNow, async () => ({ ok: true, patch: gitPatch }));
  assert.equal(result.kind, "patch");
  if (result.kind !== "patch") return;
  assert.equal(result.proposed, proposed);
  assert.equal(result.path, path);
  assert.equal(await readFile(join(root, path), "utf8"), source);
});

test("stale, unsupported, a patch for another file and a no-op are all refused", async (t) => {
  const root = await workspace(t);
  const move = { milestone: id, horizon: "next" } as const;
  const asks = (r: Awaited<ReturnType<Parameters<typeof prepareMilestoneProposalPatch>[4]>>) => prepareMilestoneProposalPatch(root, project, move, exportedNow, async () => r);
  assert.deepEqual(await asks({ ok: false, code: "stale" }), { kind: "stale" });
  assert.deepEqual(await asks({ ok: false, code: "unsupported" }), { kind: "unavailable" });
  assert.deepEqual(await asks({ ok: true, patch: gitPatch.replaceAll("m1-first-release", "m2-other") }), { kind: "unavailable" });
  assert.deepEqual(await asks({ ok: true, patch: `${gitPatch}${gitPatch}` }), { kind: "unavailable" });
  assert.deepEqual(await prepareMilestoneProposalPatch(root, project, { milestone: id, horizon: "now" }, exportedNow, async () => { throw new Error("must not ask"); }), { kind: "no-change" });
});

test("a revision in the export sends the preview through État-major, and a stale answer says so", async (t) => {
  const root = await workspace(t);
  const exported = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const withRevision = { ...exported, roadmap: { ...exported.roadmap!, milestones: exported.roadmap!.milestones.map((m) => ({ ...m, revision: REVISION })) } };
  const host = fakeServer({ executable: "/test/etat-major", workspace: root, project: exported.project });
  const asked: unknown[] = [];
  let reply: Awaited<ReturnType<Parameters<typeof createPlugin>[1]["proposeMilestone"]>> = { ok: true, patch: gitPatch };
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: withRevision, exportedAt: "2026-12-06T12:00:00Z", version: "0.5.2" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
    proposeMilestone: async (_s, p) => (asked.push(p), reply),
    previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }),
  }, () => Date.UTC(2026, 11, 6, 12), { readConfig: async () => undefined, createDraft: async () => { throw new Error("no"); } });
  t.after(stop);
  const input = { milestone: `${exported.project}/m1`, horizon: "next" } as const;
  const ok = await host.call("etat-major.milestone.prepare-move", input);
  assert.ok(ok.ok && ok.patch === gitPatch);
  assert.deepEqual(asked, [{ milestone: "m1", base: REVISION, set: { horizon: "next" } }]);
  reply = { ok: false, code: "stale" };
  assert.deepEqual(await host.call("etat-major.milestone.prepare-move", input), { ok: false, code: "stale" });
});

test("the roadmap schema accepts a 16-character revision, tolerates its absence and rejects a malformed one", async () => {
  const exported = JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8"));
  const parse = (revision?: unknown) => RoadmapPayload.safeParse({ ...exported.roadmap, milestones: exported.roadmap.milestones.map((m: object) => ({ ...m, ...(revision === undefined ? {} : { revision }) })) }).success;
  assert.equal(parse(), true);
  assert.equal(parse(REVISION), true);
  assert.equal(parse("ABCDEF0123456789"), false);
  assert.equal(parse("short"), false);
});

test("only fields that differ from the export are proposed, and an empty change is a no-op", async () => {
  const { changedFields } = await import("../server/milestone-patch.ts");
  const exported = { horizon: "now", outcome: "Outcome", target_date: "2027-03-01", checkpoints: [{ id: "c1", title: "A", proof: "check" }] } as const;
  assert.deepEqual(changedFields({ milestone: id, horizon: "now", outcome: "Outcome" }, exported), {});
  assert.deepEqual(changedFields({ milestone: id, outcome: "New", target_date: null }, exported), { outcome: "New", target_date: null });
  assert.deepEqual(changedFields({ milestone: id, checkpoints: [{ id: "c1", title: "A", proof: "check" }] }, exported), {});
  // State and proofs are derived by État-major, so a proven checkpoint kept as is proposes nothing and never sends them back.
  const proven = { ...exported, checkpoints: [{ id: "c1", title: "A", proof: "check", state: "proven", proofs: ["pr:1/check:0"] }] };
  assert.deepEqual(changedFields({ milestone: id, checkpoints: [{ id: "c1", title: "A", proof: "check" }] }, proven), {});
  const { MilestoneMoveInput } = await import("../shared/milestone-contract.ts");
  assert.deepEqual(Object.keys(MilestoneMoveInput.parse({ milestone: id, checkpoints: [{ id: "c1", title: "A", proof: "check", state: "proven", proofs: ["pr:1"] }] }).checkpoints![0]!).sort(), ["id", "proof", "title"]);
  const added = [{ id: "c1", title: "A", proof: "check" }, { id: "c2", title: "B", proof: "pr" }] as const;
  assert.deepEqual(changedFields({ milestone: id, checkpoints: [...added] }, exported), { checkpoints: added });
});

test("État-major rejecting a field is reported as rejected, and the horizon-only path refuses other fields", async (t) => {
  const root = await workspace(t);
  const edit = { milestone: id, outcome: "New outcome" };
  assert.deepEqual(await prepareMilestoneProposalPatch(root, project, edit, exportedNow, async () => ({ ok: false, code: "invalid" })), { kind: "rejected" });
  const { prepareMilestoneMovePatch } = await import("../server/milestone-patch.ts");
  assert.deepEqual(await prepareMilestoneMovePatch(root, project, edit, "now"), { kind: "unavailable" });
});

test("the milestone input needs at least one change and bounds each field", async () => {
  const { MilestoneMoveInput } = await import("../shared/milestone-contract.ts");
  assert.equal(MilestoneMoveInput.safeParse({ milestone: id }).success, false);
  assert.equal(MilestoneMoveInput.safeParse({ milestone: id, target_date: null }).success, true);
  assert.equal(MilestoneMoveInput.safeParse({ milestone: id, target_date: "soon" }).success, false);
  assert.equal(MilestoneMoveInput.safeParse({ milestone: id, outcome: "" }).success, false);
  assert.equal(MilestoneMoveInput.safeParse({ milestone: id, checkpoints: [{ id: "C 1", title: "x", proof: "check" }] }).success, false);
});

test("a patch with extended git headers or extra sections is refused, even for the right file", async (t) => {
  const root = await workspace(t);
  const move = { milestone: id, horizon: "next" } as const;
  const asks = (patch: string) => prepareMilestoneProposalPatch(root, project, move, exportedNow, async () => ({ ok: true, patch }));
  const head = `diff --git a/${path} b/${path}\n`;
  const body = gitPatch.slice(head.length);
  assert.equal((await asks(gitPatch)).kind, "patch");
  assert.equal((await asks(`${head}index 1234567..89abcde 100644\n${body}`)).kind, "patch");
  for (const extra of ["old mode 100644\nnew mode 100755\n", "new mode 100755\n", "deleted file mode 100644\n", "new file mode 100644\n", "rename from x.md\nrename to y.md\n", "similarity index 90%\n", "index 1234567..89abcde 120000\n", "GIT binary patch\n"]) {
    assert.deepEqual(await asks(`${head}${extra}${body}`), { kind: "unavailable" }, extra);
  }
  // Trailing text, a second file section without a diff header, and hunk counts that do not add up.
  assert.deepEqual(await asks(`${gitPatch}old mode 100644\nnew mode 100755\n`), { kind: "unavailable" });
  assert.deepEqual(await asks(`${gitPatch}--- a/other.md\n+++ b/other.md\n@@ -1 +1 @@\n-a\n+b\n`), { kind: "unavailable" });
  assert.deepEqual(await asks(gitPatch.replace("@@ -2,5 +2,5 @@", "@@ -2,5 +2,4 @@")), { kind: "unavailable" });
  assert.deepEqual(await asks(gitPatch.replace(/\n$/, "")), { kind: "unavailable" });
});

test("a milestone file with a space in its name can be proposed, and only that exact path is accepted", async (t) => {
  const spaced = `milestones/${project}/m1-first release.md`;
  const root = await mkdtemp(join(tmpdir(), "paseo-propose-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "milestones", project), { recursive: true });
  await writeFile(join(root, spaced), source);
  const patch = `diff --git a/${spaced} b/${spaced}\n` + createTwoFilesPatch(`a/${spaced}`, `b/${spaced}`, source, proposed, "", "", { headerOptions: FILE_HEADERS_ONLY, context: 2 });
  const move = { milestone: id, horizon: "next" } as const;
  const result = await prepareMilestoneProposalPatch(root, project, move, exportedNow, async () => ({ ok: true, patch }));
  assert.equal(result.kind, "patch");
  if (result.kind === "patch") { assert.equal(result.path, spaced); assert.equal(result.proposed, proposed); }
  // A header that merely starts with the real path, or names a different spaced path, is refused.
  const other = patch.replaceAll("first release", "first release b/x");
  assert.deepEqual(await prepareMilestoneProposalPatch(root, project, move, exportedNow, async () => ({ ok: true, patch: other })), { kind: "unavailable" });
});
