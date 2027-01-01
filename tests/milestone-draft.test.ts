import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createGitHubDraft, createGitHubMilestoneDraft } from "../server/github-review.ts";
import { createPlugin } from "../server/plugin.ts";
import { createMilestoneLinkStore } from "../server/review-links.ts";
import type { ReviewPatch } from "../server/review-patch.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
const move = { milestone: "project/m1", horizon: "next" } as const;
const change: ReviewPatch = {
  path: "milestones/project/m1-first.md", original: "horizon: now\n", proposed: "horizon: next\n", patch: "test patch",
};
const base = "a".repeat(40);
const originalTree = "b".repeat(40);
const newTree = "c".repeat(40);
const newCommit = "d".repeat(40);
const sha = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

function mockGitHub(prefix: string, fileSha = sha(change.original), state?: "open" | "closed") {
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  let branch: string | undefined;
  let pull: object | undefined;
  const send: typeof fetch = async (url, input) => {
    const target = new URL(String(url));
    const path = target.pathname.replace(/^\/repos\/example\/project/, "");
    if (input?.method === "POST") {
      const body = JSON.parse(String(input.body));
      writes.push({ path, body });
      if (path === "/git/trees") return Response.json({ sha: newTree });
      if (path === "/git/commits") return Response.json({ sha: newCommit });
      if (path === "/git/refs") { branch = body.ref.slice("refs/heads/".length); return Response.json({ object: { sha: newCommit } }); }
      if (path === "/pulls") return Response.json(pull = { number: 21, ...(state ? { state } : {}), head: { sha: newCommit, repo: { full_name: config.repository } }, base: { ref: "main" } });
    }
    if (path === "") return Response.json({ default_branch: "main" });
    if (path === "/git/ref/heads/main") return Response.json({ object: { sha: base } });
    if (path.startsWith(`/git/ref/heads/${prefix}/`)) return branch ? Response.json({ object: { sha: newCommit } }) : Response.json({}, { status: 404 });
    if (path === `/git/commits/${base}`) return Response.json({ tree: { sha: originalTree }, parents: [] });
    if (path === `/git/trees/${originalTree}`) return Response.json({ truncated: false, tree: [{ path: `pilot/${change.path}`, type: "blob", mode: "100644", sha: fileSha }] });
    if (path === "/pulls") return Response.json(pull ? [pull] : []);
    throw new Error(`Unexpected GitHub call: ${input?.method} ${path}`);
  };
  return { send, writes, branch: () => branch };
}

test("a milestone draft branches under its own prefix with exactly the proposed file", async () => {
  const gh = mockGitHub("etat-major/milestone");
  assert.deepEqual(await createGitHubMilestoneDraft(config, move, change, gh.send), { ok: true, number: 21, head: newCommit });
  assert.deepEqual(gh.writes.map(({ path }) => path), ["/git/trees", "/git/commits", "/git/refs", "/pulls"]);
  assert.deepEqual(gh.writes[0]!.body.tree, [{ path: `pilot/${change.path}`, type: "blob", mode: "100644", content: change.proposed }]);
  assert.match(gh.branch()!, /^etat-major\/milestone\/project\/m1-[a-f0-9]{24}$/);
  assert.equal(gh.writes[1]!.body.message, "Move project/m1 to next");
  assert.equal(gh.writes[3]!.body.draft, true);
  assert.equal(gh.writes[3]!.body.title, "Move project/m1 to next");
});

test("task review drafts keep their original branch prefix", async () => {
  const gh = mockGitHub("etat-major/review");
  const review = { task: "project/0012", outcome: "approve", reviewer: "Reviewer" } as const;
  assert.equal((await createGitHubDraft(config, review, change, gh.send)).ok, true);
  assert.match(gh.branch()!, /^etat-major\/review\/project\/0012-[a-f0-9]{24}$/);
  assert.equal(gh.writes[3]!.body.title, "Approve project/0012");
});

test("a milestone that changed on GitHub is refused before any write", async () => {
  const gh = mockGitHub("etat-major/milestone", "e".repeat(40));
  assert.deepEqual(await createGitHubMilestoneDraft(config, move, change, gh.send), { ok: false, code: "base-changed" });
  assert.deepEqual(gh.writes, []);
});

test("only an unchanged, explicitly confirmed milestone preview reaches the publisher", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-ms-draft-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(new URL("../fixtures/milestone-workspace/", import.meta.url), directory, { recursive: true });
  const source = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const host = fakeServer({ executable: "/test/etat-major", workspace: directory, project: source.project });
  const input: { milestone: string; horizon: "now" | "next" | "later" } = { milestone: `${source.project}/m1`, horizon: "next" };
  let published = 0;
  let configured = false;
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: source, exportedAt: "2026-12-06T12:00:00Z", version: "0.3.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
  }, () => Date.UTC(2026, 11, 6, 12), {
    readConfig: configFor(host, () => configured ? config : undefined),
    createDraft: async () => { throw new Error("Task publisher must not run."); },
    createMilestoneDraft: async () => { published++; return { ok: true, number: 21, head: newCommit }; },
    milestoneLinks: createMilestoneLinkStore(join(directory, "milestone-links")),
  });
  t.after(stop);

  const offline = await host.call("etat-major.milestone.prepare-move", input);
  assert.ok(offline.ok);
  assert.equal(offline.draft, undefined);
  assert.deepEqual(await host.call("etat-major.milestone.create-draft", { move: input, digest: "0".repeat(64) }), { ok: false, code: "unavailable" });

  configured = true;
  const preview = await host.call("etat-major.milestone.prepare-move", input);
  assert.ok(preview.ok && preview.draft);
  const digest = (preview.draft as { digest: string }).digest;
  assert.equal(published, 0);
  const submit = (moved = input, token = digest) => host.call("etat-major.milestone.create-draft", { move: moved, digest: token });
  assert.deepEqual(await submit({ ...input, horizon: "later" }), { ok: false, code: "milestone-changed" });
  assert.deepEqual(await submit(input, "f".repeat(64)), { ok: false, code: "milestone-changed" });
  assert.equal(published, 0);
  assert.deepEqual(await submit(), { ok: true, number: 21, remembered: true });
  assert.equal(published, 1);

  const file = join(directory, "milestones", source.project, "m1-first-release.md");
  await writeFile(file, (await readFile(file, "utf8")).replace("horizon: now", "horizon: later"));
  assert.deepEqual(await submit(), { ok: false, code: "milestone-changed" });
  assert.equal(published, 1);
});

test("a retry that finds a closed milestone PR reports it instead of presenting it as new", async () => {
  const gh = mockGitHub("etat-major/milestone", undefined, "closed");
  assert.deepEqual(await createGitHubMilestoneDraft(config, move, change, gh.send), { ok: false, code: "pr-closed" });
  const open = mockGitHub("etat-major/milestone", undefined, "open");
  assert.equal((await createGitHubMilestoneDraft(config, move, change, open.send)).ok, true);
});

test("a closed milestone PR whose head differs is reported as closed, not as a changed base", async () => {
  const gh = mockGitHub("etat-major/milestone");
  const old = { number: 20, state: "closed", head: { sha: "e".repeat(40), repo: { full_name: config.repository } }, base: { ref: "main" } };
  const send: typeof fetch = async (url, input) => {
    const target = new URL(String(url));
    if (input?.method !== "POST" && target.pathname.endsWith("/pulls")) return Response.json([old]);
    return gh.send(url, input);
  };
  assert.deepEqual(await createGitHubMilestoneDraft(config, move, change, send), { ok: false, code: "pr-closed" });
  const fresh = mockGitHub("etat-major/milestone");
  const stale: typeof fetch = async (url, input) => new URL(String(url)).pathname.endsWith("/pulls") && input?.method !== "POST"
    ? Response.json([{ ...old, state: "open" }]) : fresh.send(url, input);
  assert.deepEqual(await createGitHubMilestoneDraft(config, move, change, stale), { ok: false, code: "base-changed" });
});
