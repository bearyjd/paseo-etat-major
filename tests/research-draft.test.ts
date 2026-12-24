import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createGitHubDecisionDraft, createGitHubResearchDraft, newFilesDigest, researchDigest } from "../server/github-review.ts";

const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
const files = [
  { path: "research/0008-chatgpt-research.md", content: "---\nid: 0008\n---\n" },
  { path: "features/harbor/0099-x.md", content: "feature\n" },
];
const base = "a".repeat(40);
const baseTree = "b".repeat(40);
const newTree = "c".repeat(40);
const newCommit = "d".repeat(40);
const sha = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

function mockGitHub(options: { existing?: string[]; branchTree?: string; failPullOnce?: boolean; blobAt?: string[] } = {}) {
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  let branch: string | undefined;
  const created = { number: 31, head: { sha: newCommit, repo: { full_name: config.repository } }, base: { ref: "main" } };
  let pull: typeof created | undefined;
  const send: typeof fetch = async (url, input) => {
    const target = new URL(String(url));
    assert.equal(target.origin, "https://api.github.com");
    assert.equal(input?.redirect, "error");
    const path = target.pathname.replace(/^\/repos\/example\/project/, "");
    const method = input?.method;
    if (method === "POST") {
      const body = JSON.parse(String(input?.body));
      writes.push({ path, body });
      if (path === "/git/trees") return Response.json({ sha: newTree });
      if (path === "/git/commits") return Response.json({ sha: newCommit });
      if (path === "/git/refs") {
        branch = body.ref.slice("refs/heads/".length);
        return Response.json({ object: { sha: newCommit } });
      }
      if (path === "/pulls") {
        if (options.failPullOnce && !pull) {
          pull = created;
          return Response.json({}, { status: 503 });
        }
        return Response.json(pull = created);
      }
    }
    if (path === "") return Response.json({ default_branch: "main" });
    if (path === "/git/ref/heads/main") return Response.json({ object: { sha: base } });
    if (path.startsWith("/git/ref/heads/etat-major/")) return branch ? Response.json({ object: { sha: newCommit } }) : Response.json({}, { status: 404 });
    if (path === `/git/commits/${base}`) return Response.json({ tree: { sha: baseTree }, parents: [] });
    if (path === `/git/commits/${newCommit}`) return Response.json({ tree: { sha: options.branchTree ?? newTree }, parents: [{ sha: base }] });
    if (path === `/git/trees/${baseTree}`) {
      return Response.json({ truncated: false, tree: [
        { path: "pilot/research", type: "tree", mode: "040000", sha: "e".repeat(40) },
        ...(options.existing ?? []).map((p) => ({ path: p, type: "blob", mode: "100644", sha: "f".repeat(40) })),
      ] });
    }
    if (path === "/pulls") return Response.json(pull ? [pull] : []);
    throw new Error(`Unexpected GitHub call: ${method} ${path}`);
  };
  return { send, writes };
}

test("creates a branch with exactly the new files, then opens one draft PR", async () => {
  const { send, writes } = mockGitHub();
  assert.deepEqual(await createGitHubResearchDraft(config, files, "0008", send), { ok: true, number: 31, head: newCommit });
  assert.deepEqual(writes.map(({ path }) => path), ["/git/trees", "/git/commits", "/git/refs", "/pulls"]);
  assert.deepEqual(writes[0]!.body, {
    base_tree: baseTree,
    tree: files.map((f) => ({ path: `pilot/${f.path}`, type: "blob", mode: "100644", content: f.content })),
  });
  assert.deepEqual(writes[1]!.body.parents, [base]);
  assert.match(String(writes[2]!.body.ref), /^refs\/heads\/etat-major\/research\/0008-[a-f0-9]{24}$/);
  assert.equal(writes[3]!.body.draft, true);
  assert.equal(writes[3]!.body.base, "main");
  // The title and body hold only fixed text and the research id: nothing from the pasted answer or the proposals.
  assert.equal(writes[3]!.body.title, "Add research 0008 and proposed roadmap");
  assert.doesNotMatch(String(writes[3]!.body.body), /0099|Users|id: 0008/);
});

test("a file that already exists, or a file where a folder is needed, is refused before anything is written", async () => {
  for (const existing of [["pilot/research/0008-chatgpt-research.md"], ["pilot/features"], ["pilot/features/harbor/0099-x.md"]]) {
    const { send, writes } = mockGitHub({ existing });
    assert.deepEqual(await createGitHubResearchDraft(config, files, "0008", send), { ok: false, code: "base-changed" }, existing[0]);
    assert.deepEqual(writes, []);
  }
});

test("a retry finds the existing PR and a changed branch is detected", async () => {
  const mock = mockGitHub({ failPullOnce: true });
  assert.deepEqual(await createGitHubResearchDraft(config, files, "0008", mock.send), { ok: false, code: "github-failed" });
  assert.deepEqual(await createGitHubResearchDraft(config, files, "0008", mock.send), { ok: true, number: 31, head: newCommit });
  assert.equal(mock.writes.filter(({ path }) => path === "/pulls").length, 1);
  assert.equal(mock.writes.filter(({ path }) => path === "/git/refs").length, 1);
  const changed = mockGitHub({ branchTree: "e".repeat(40) });
  await createGitHubResearchDraft(config, files, "0008", changed.send);
  assert.deepEqual(await createGitHubResearchDraft(config, files, "0008", changed.send), { ok: false, code: "base-changed" });
});

test("a matching pull request that is closed or merged is reported, not presented as new", async () => {
  for (const publish of [
    (send: typeof fetch) => createGitHubResearchDraft(config, files, "0008", send),
    (send: typeof fetch) => createGitHubDecisionDraft(config, [{ path: "decisions/0003-decision.md", content: "x\n" }], "0003", send),
  ]) {
    const gh = mockGitHub();
    assert.deepEqual(await publish(gh.send), { ok: true, number: 31, head: newCommit });
    const written = gh.writes.length;
    const closed: typeof fetch = async (url, input) => {
      const response = await gh.send(url, input);
      if (!new URL(String(url)).pathname.endsWith("/pulls")) return response;
      return Response.json(((await response.json()) as object[]).map((pull) => ({ ...pull, state: "closed" })));
    };
    assert.deepEqual(await publish(closed), { ok: false, code: "pr-closed" });
    assert.ok(gh.writes.slice(written).every((w) => w.path === "/git/trees"), "no branch, commit or pull request is created");
    // Its branch was deleted, so a new commit was made: the old closed pull request then has another head.
    const deleted: typeof fetch = async (url, input) => {
      const response = await closed(url, input);
      if (!new URL(String(url)).pathname.endsWith("/pulls")) return response;
      return Response.json(((await response.json()) as { head: object }[]).map((pull) => ({ ...pull, head: { ...pull.head, sha: "9".repeat(40) } })));
    };
    assert.deepEqual(await publish(deleted), { ok: false, code: "pr-closed" });
  }
});

test("the digest binds the destination, the workspace and every path and content", () => {
  const digest = researchDigest(config, "/ws", files);
  assert.equal(digest, researchDigest({ ...config }, "/ws", files.map((f) => ({ ...f }))));
  assert.notEqual(digest, researchDigest({ ...config, workspacePath: "other" }, "/ws", files));
  assert.notEqual(digest, researchDigest({ ...config, repository: "example/other" }, "/ws", files));
  assert.notEqual(digest, researchDigest(config, "/other", files));
  assert.notEqual(digest, researchDigest(config, "/ws", [files[0]!, { ...files[1]!, content: "changed\n" }]));
  assert.notEqual(digest, researchDigest(config, "/ws", [files[0]!, { ...files[1]!, path: "features/harbor/0100-x.md" }]));
  assert.notEqual(digest, researchDigest(config, "/ws", [files[1]!, files[0]!]));
  assert.ok(sha("x"));
});

test("a destination or file list that cannot be published is refused without a request", async () => {
  const { send, writes } = mockGitHub();
  assert.deepEqual(await createGitHubResearchDraft(config, [], "0008", send), { ok: false, code: "github-failed" });
  assert.deepEqual(await createGitHubResearchDraft(config, files, "8", send), { ok: false, code: "github-failed" });
  assert.deepEqual(writes, []);
});

test("a decision draft is one new file on its own branch, with fixed text that says it is only proposed", async () => {
  const mock = mockGitHub();
  const decision = [{ path: "decisions/0014-decision.md", content: "---\nid: '0014'\nstatus: proposed\n---\n" }];
  assert.deepEqual(await createGitHubDecisionDraft(config, decision, "0014", mock.send), { ok: true, number: 31, head: newCommit });
  assert.deepEqual(mock.writes.map(({ path }) => path), ["/git/trees", "/git/commits", "/git/refs", "/pulls"]);
  assert.match(String(mock.writes[2]!.body.ref), /^refs\/heads\/etat-major\/decision\/0014-[a-f0-9]{24}$/);
  assert.equal(mock.writes[3]!.body.title, "Propose decision 0014");
  assert.equal(mock.writes[3]!.body.draft, true);
  assert.match(String(mock.writes[3]!.body.body), /proposed, not decided/);
  const taken = mockGitHub({ existing: ["pilot/decisions/0014-decision.md"] });
  assert.deepEqual(await createGitHubDecisionDraft(config, decision, "0014", taken.send), { ok: false, code: "base-changed" });
  assert.deepEqual(taken.writes, []);
});

test("digests for different kinds of proposal never match", () => {
  assert.notEqual(newFilesDigest("decision", config, "/ws", files), newFilesDigest("research", config, "/ws", files));
  assert.equal(newFilesDigest("research", config, "/ws", files), researchDigest(config, "/ws", files));
});
