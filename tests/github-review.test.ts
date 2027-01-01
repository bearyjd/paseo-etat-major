import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readGitHubConfig } from "../server/github-config.ts";
import { createGitHubDraft, createGitHubResearchReviewDraft, draftDigest, getGitHubReviewStatus, prepareGitHubEditor } from "../server/github-review.ts";
import { createPlugin } from "../server/plugin.ts";
import { createReviewLinkStore } from "../server/review-links.ts";
import type { ReviewPatch } from "../server/review-patch.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import type { ReviewInput } from "../shared/review-contract.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
const review = { task: "project/0012", outcome: "approve", reviewer: "Reviewer" } as const;
const change: ReviewPatch = {
  path: "tasks/project/0012-test.md",
  original: "status: ready\n",
  proposed: "status: done\n",
  patch: "test patch",
};
const base = "a".repeat(40);
const originalTree = "b".repeat(40);
const reviewTree = "c".repeat(40);
const reviewCommit = "d".repeat(40);
const blob = createHash("sha1").update(`blob ${Buffer.byteLength(change.original)}\0`).update(change.original).digest("hex");

function mockGitHub(options: { fileSha?: string; branchTree?: string; failPullOnce?: boolean } = {}) {
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  let branch: string | undefined;
  const createdPull = { number: 17, head: { sha: reviewCommit, repo: { full_name: config.repository } }, base: { ref: "main" } };
  let pull: typeof createdPull | undefined;
  const send: typeof fetch = async (url, input) => {
    const target = new URL(String(url));
    assert.equal(target.origin, "https://api.github.com");
    assert.equal(input?.redirect, "error");
    assert.equal(new Headers(input?.headers).get("Authorization"), `Bearer ${config.token}`);
    const path = target.pathname.replace(/^\/repos\/example\/project/, "");
    const method = input?.method;
    if (method === "POST") {
      const body = JSON.parse(String(input?.body));
      writes.push({ path, body });
      if (path === "/git/trees") return Response.json({ sha: reviewTree });
      if (path === "/git/commits") return Response.json({ sha: reviewCommit });
      if (path === "/git/refs") {
        branch = body.ref.slice("refs/heads/".length);
        return Response.json({ object: { sha: reviewCommit } });
      }
      if (path === "/pulls") {
        if (options.failPullOnce && !pull) {
          // GitHub processed the request, but its response was lost.
          pull = createdPull;
          return Response.json({}, { status: 503 });
        }
        return Response.json(pull = createdPull);
      }
    }
    if (path === "") return Response.json({ default_branch: "main" });
    if (path === "/git/ref/heads/main") return Response.json({ object: { sha: base } });
    if (path.startsWith("/git/ref/heads/etat-major/")) {
      return branch ? Response.json({ object: { sha: reviewCommit } }) : Response.json({}, { status: 404 });
    }
    if (path === `/git/commits/${base}`) return Response.json({ tree: { sha: originalTree }, parents: [] });
    if (path === `/git/commits/${reviewCommit}`) return Response.json({ tree: { sha: options.branchTree ?? reviewTree }, parents: [{ sha: base }] });
    if (path === `/git/trees/${originalTree}`) {
      assert.equal(target.searchParams.get("recursive"), "1");
      return Response.json({ truncated: false, tree: [
        { path: `pilot/${change.path}`, type: "blob", mode: "100644", sha: options.fileSha ?? blob },
      ] });
    }
    if (path === "/pulls") {
      assert.equal(target.searchParams.get("head"), `example:${branch}`);
      assert.equal(target.searchParams.get("base"), "main");
      return Response.json(pull ? [pull] : []);
    }
    throw new Error(`Unexpected GitHub call: ${method} ${path}`);
  };
  return { send, writes };
}

test("creates a branch with exactly the proposed file, then opens a draft PR", async () => {
  const { send, writes } = mockGitHub();
  assert.deepEqual(await createGitHubDraft(config, review, change, send), { ok: true, number: 17, head: reviewCommit });
  assert.deepEqual(writes.map(({ path }) => path), ["/git/trees", "/git/commits", "/git/refs", "/pulls"]);
  assert.deepEqual(writes[0]!.body, {
    base_tree: originalTree,
    tree: [{ path: `pilot/${change.path}`, type: "blob", mode: "100644", content: change.proposed }],
  });
  assert.deepEqual(writes[1]!.body.parents, [base]);
  assert.equal(writes[3]!.body.draft, true);
  assert.equal(writes[3]!.body.base, "main");
});

test("a research review draft changes only that file, on its own branch, with fixed text that leaves the status to a person", async () => {
  const { send, writes } = mockGitHub();
  const research: ReviewPatch = { ...change, path: "tasks/project/0012-test.md" };
  assert.deepEqual(await createGitHubResearchReviewDraft(config, "0012", research, send), { ok: true, number: 17, head: reviewCommit });
  assert.deepEqual(writes[0]!.body.tree, [{ path: `pilot/${research.path}`, type: "blob", mode: "100644", content: research.proposed }]);
  assert.match(String(writes[2]!.body.ref), /^refs\/heads\/etat-major\/research-review\/0012-[a-f0-9]{24}$/);
  assert.equal(writes[3]!.body.title, "Record source review of research 0012");
  assert.equal(writes[3]!.body.draft, true);
  assert.match(String(writes[3]!.body.body), /status is unchanged/);
  const stale = mockGitHub({ fileSha: "e".repeat(40) });
  assert.deepEqual(await createGitHubResearchReviewDraft(config, "0012", research, stale.send), { ok: false, code: "base-changed" });
  assert.deepEqual(stale.writes, []);
});

test("rejects a stale source without sending the proposed contents", async () => {
  const { send, writes } = mockGitHub({ fileSha: "e".repeat(40) });
  assert.deepEqual(await createGitHubDraft(config, review, change, send), { ok: false, code: "base-changed" });
  assert.deepEqual(writes, []);
});

test("a retry finds the existing PR and detects a changed review branch", async () => {
  const mock = mockGitHub({ failPullOnce: true });
  assert.deepEqual(await createGitHubDraft(config, review, change, mock.send), { ok: false, code: "github-failed" });
  assert.deepEqual(await createGitHubDraft(config, review, change, mock.send), { ok: true, number: 17, head: reviewCommit });
  assert.equal(mock.writes.filter(({ path }) => path === "/pulls").length, 1);
  assert.equal(mock.writes.filter(({ path }) => path === "/git/refs").length, 1);

  const changed = mockGitHub({ branchTree: "e".repeat(40) });
  await createGitHubDraft(config, review, change, changed.send);
  assert.deepEqual(await createGitHubDraft(config, review, change, changed.send), { ok: false, code: "base-changed" });
});

test("the preview digest binds the selected destination and both file versions", () => {
  const digest = draftDigest(config, "/review/workspace", change);
  assert.notEqual(digest, draftDigest({ ...config, workspacePath: "other" }, "/review/workspace", change));
  assert.notEqual(digest, draftDigest(config, "/review/other", change));
  assert.notEqual(digest, draftDigest(config, "/review/workspace", { ...change, original: "updated" }));
  assert.notEqual(digest, draftDigest(config, "/review/workspace", { ...change, proposed: "updated" }));
});

test("GitHub credentials require a daemon-owned private regular file", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-gh-config-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "github.json");
  const own = { editorRepository: config.repository, editorWorkspacePath: config.workspacePath };
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  assert.deepEqual(await readGitHubConfig(own, path), config);
  const link = join(directory, "alias.json");
  await symlink(path, link);
  assert.equal(await readGitHubConfig(own, link), undefined);
  await chmod(path, 0o640);
  assert.equal(await readGitHubConfig(own, path), undefined);
});

test("only an unchanged, explicitly confirmed preview reaches the publisher", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-gh-confirm-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(new URL("../fixtures/task-workspace/", import.meta.url), directory, { recursive: true });
  const source = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const host = fakeServer({ executable: "/test/etat-major", workspace: directory, project: source.project });
  const input = { ...review, task: "paseo-etat-major/0012" };
  let published = 0;
  let configured = false;
  const links = createReviewLinkStore(join(directory, "review-links"));
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: source, exportedAt: "2026-12-06T12:00:00Z", version: "0.3.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
  }, () => Date.UTC(2026, 11, 6, 12), {
    readConfig: configFor(host, () => configured ? config : undefined),
    createDraft: async () => { published++; return { ok: true, number: 17, head: reviewCommit }; },
    links,
    getStatus: async () => ({ state: "merged", sameProposal: true }),
    checkWorkspace: async (_config, _workspace, merged) => merged.map(() => "behind" as const),
  });
  t.after(stop);
  const offline = await host.call("etat-major.review.prepare", input);
  assert.equal(offline.ok, true);
  assert.equal(offline.draft, undefined);
  configured = true;
  const preview = await host.call("etat-major.review.prepare", input);
  assert.ok(preview.ok && preview.draft);
  const digest = (preview.draft as { digest: string }).digest;
  assert.equal(published, 0);
  const submit = (reviewInput: ReviewInput = input) => host.call("etat-major.review.create-draft", { review: reviewInput, digest });
  assert.deepEqual(await submit({ ...input, reviewer: "Different reviewer" }), { ok: false, code: "task-changed" });
  assert.equal(published, 0);
  assert.deepEqual(await submit(), { ok: true, number: 17, remembered: true });
  assert.equal(published, 1);
  assert.deepEqual(await host.call("etat-major.review.status", { task: input.task }), {
    kind: "linked", number: 17, repository: config.repository, state: "merged", proposal: input, workspace: "behind",
  });
  const taskFile = join(directory, "tasks", source.project, "0012-review-trace.md");
  await writeFile(taskFile, (await readFile(taskFile, "utf8")) + "\nEdited after preview.\n");
  assert.deepEqual(await submit(), { ok: false, code: "task-changed" });
  assert.equal(published, 1);
});

test("the newest saved PR survives reopening and concurrent writes stay scoped to the task and repository", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-review-links-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, "links");
  const first = createReviewLinkStore(root);
  const newest = { number: 20, head: reviewCommit, proposal: review };
  assert.deepEqual(await Promise.all([
    first.save(config, newest),
    first.save(config, { number: 15, head: reviewCommit, proposal: review }),
    first.save(config, newest),
  ]), [true, true, true]);
  const reopened = createReviewLinkStore(root);
  assert.deepEqual(await reopened.latest(config, review.task), newest);
  assert.equal(await reopened.latest(config, "project/0013"), undefined);
  assert.equal(await reopened.latest({ ...config, workspacePath: "other" }, review.task), undefined);
});

test("reads PR states by number after branch deletion and identifies edits to the proposal", async () => {
  let remote = { state: "open", draft: true, merged: false };
  let head = reviewCommit;
  let repo = config.repository;
  const send: typeof fetch = async (url, init) => {
    assert.equal(String(url), "https://api.github.com/repos/example/project/pulls/17");
    assert.equal(init?.method, "GET");
    return Response.json({ number: 17, ...remote, base: { ref: "main" },
      head: { sha: head, ref: `etat-major/review/${review.task}-${"a".repeat(24)}`, repo: { full_name: repo } } });
  };
  const status = () => getGitHubReviewStatus(config, 17, review.task, reviewCommit, send);
  assert.deepEqual(await status(), { state: "draft", sameProposal: true });
  remote = { state: "open", draft: false, merged: false };
  assert.deepEqual(await status(), { state: "open", sameProposal: true });
  remote = { state: "closed", draft: false, merged: false };
  assert.deepEqual(await status(), { state: "closed", sameProposal: true });
  head = base;
  remote = { state: "closed", draft: false, merged: true };
  assert.deepEqual(await status(), { state: "merged", sameProposal: false });
  repo = "other/project";
  assert.deepEqual(await status(), { state: "unavailable", sameProposal: false });
});

test("browser handoff reads public GitHub without a token and copies only after matching the original file", async () => {
  const path = "tasks/project/0012-test with space.md";
  const reads: string[] = [];
  let remoteBlob = blob;
  let privateRepo = false;
  const send: typeof fetch = async (url, input) => {
    const endpoint = new URL(String(url));
    assert.equal(endpoint.origin, "https://api.github.com");
    assert.equal(input?.method, "GET");
    assert.equal(input?.redirect, "error");
    assert.equal(new Headers(input?.headers).get("Authorization"), null);
    const route = endpoint.pathname.replace("/repos/example/project", "");
    reads.push(route);
    if (!route) return Response.json({ default_branch: "main", private: privateRepo, archived: false });
    if (route === "/git/ref/heads/main") return Response.json({ object: { sha: base } });
    if (route === `/git/commits/${base}`) return Response.json({ tree: { sha: originalTree }, parents: [] });
    if (route === `/git/trees/${originalTree}`) return Response.json({ truncated: false, tree: [
      { path: `pilot/${path}`, type: "blob", mode: "100644", sha: remoteBlob },
    ] });
    throw new Error("Unexpected request");
  };
  const destination = { repository: config.repository, workspacePath: config.workspacePath };
  assert.deepEqual(await prepareGitHubEditor(destination, { ...change, path }, send), {
    ok: true, proposed: change.proposed,
    url: "https://github.com/example/project/edit/main/pilot/tasks/project/0012-test%20with%20space.md",
  });
  assert.equal(reads.length, 4);
  remoteBlob = base;
  assert.deepEqual(await prepareGitHubEditor(destination, { ...change, path }, send), { ok: false, code: "base-changed" });
  privateRepo = true;
  assert.deepEqual(await prepareGitHubEditor(destination, { ...change, path }, send), { ok: false, code: "github-failed" });
  assert.deepEqual(await prepareGitHubEditor(destination, { ...change, proposed: "x".repeat(65_537) }, send), { ok: false, code: "too-large" });
  assert.equal(reads.length, 9);
});

test("the configured browser destination is bound to the exact preview", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-web-editor-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(new URL("../fixtures/task-workspace/", import.meta.url), directory, { recursive: true });
  const source = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const values = { executable: "/test/etat-major", workspace: directory, project: source.project,
    editorRepository: "Example/Project", editorWorkspacePath: "pilot" };
  const host = fakeServer(values);
  const input = { ...review, task: "paseo-etat-major/0012" };
  let reads = 0;
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: source, exportedAt: "2026-12-06T12:00:00Z", version: "0.3.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
  }, () => Date.UTC(2026, 11, 6, 12), {
    readConfig: async () => undefined,
    createDraft: async () => { throw new Error("Browser handoff must not publish."); },
    prepareEditor: async (destination, change) => {
      reads++;
      assert.deepEqual(destination, { repository: "example/project", workspacePath: "pilot" });
      assert.match(change.proposed, /^status: done$/m);
      return { ok: true, url: "https://github.com/example/project/edit/main/pilot/task.md", proposed: change.proposed };
    },
  });
  t.after(stop);
  const prepared = await host.call("etat-major.review.prepare", input);
  assert.ok(prepared.ok);
  assert.equal(prepared.draft, undefined);
  const preview = prepared.editor as { repository: string; digest: string };
  assert.equal(preview.repository, "example/project");
  assert.equal(reads, 0);
  const check = () => host.call("etat-major.review.prepare-editor", { review: input, digest: preview.digest });
  assert.equal((await check()).ok, true);
  assert.equal(reads, 1);
  host.state.values = { ...values, editorWorkspacePath: "other" };
  assert.deepEqual(await check(), { ok: false, code: "task-changed" });
  assert.equal(reads, 1);
});
