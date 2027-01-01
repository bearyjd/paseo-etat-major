import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { createGitHubRecordDraft } from "../server/github-review.ts";
import { createPlugin } from "../server/plugin.ts";
import { createProposalLinkStore } from "../server/review-links.ts";
import { prepareRecordDraftChange } from "../server/record-change.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

// GitHub is always the mock below: no test here opens a connection.
const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
const REV = "78a5ba3123962908";
const hex = (c: string) => c.repeat(40);
const blob = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

type Write = { path: string; body: Record<string, unknown> };
/** A small GitHub that keeps branches and pull requests, so a retry sees what the first call made. */
function mockGitHub(path: string, original: string) {
  const writes: Write[] = [];
  const branches = new Map<string, string>();
  const pulls: { number: number; state: string; head: { ref: string; sha: string; repo: { full_name: string } }; base: { ref: string } }[] = [];
  const trees = new Map<string, string>();
  const commits = new Map<string, { tree: string; parents: string[] }>([[hex("a"), { tree: hex("b"), parents: [] }]]);
  const state = { contents: original, failPull: false };
  const hash = (value: unknown) => createHash("sha1").update(JSON.stringify(value)).digest("hex");
  const send: typeof fetch = async (url, input) => {
    const target = new URL(String(url));
    assert.equal(target.origin, "https://api.github.com");
    const at = target.pathname.replace("/repos/example/project", "");
    if (input?.method === "POST") {
      const body = JSON.parse(String(input.body));
      writes.push({ path: at, body });
      if (at === "/git/trees") { const sha = hash(body); trees.set(sha, sha); return Response.json({ sha }); }
      if (at === "/git/commits") { const sha = hash(body); commits.set(sha, { tree: body.tree, parents: body.parents }); return Response.json({ sha }); }
      if (at === "/git/refs") { branches.set(body.ref.slice("refs/heads/".length), body.sha); return Response.json({ object: { sha: body.sha } }); }
      if (at === "/pulls") {
        if (state.failPull) return Response.json({}, { status: 502 });
        const pull = { number: 21 + pulls.length, state: "open", head: { ref: body.head, sha: branches.get(body.head)!, repo: { full_name: config.repository } }, base: { ref: body.base } };
        pulls.push(pull);
        return Response.json(pull);
      }
    }
    if (at === "") return Response.json({ default_branch: "main" });
    if (at === "/git/ref/heads/main") return Response.json({ object: { sha: hex("a") } });
    if (at.startsWith("/git/ref/heads/")) {
      const sha = branches.get(at.slice("/git/ref/heads/".length));
      return sha ? Response.json({ object: { sha } }) : Response.json({}, { status: 404 });
    }
    const commit = commits.get(at.replace("/git/commits/", ""));
    if (commit) return Response.json({ tree: { sha: commit.tree }, parents: commit.parents.map((sha) => ({ sha })) });
    if (at === `/git/trees/${hex("b")}`) return Response.json({ truncated: false, tree: [{ path: `pilot/${path}`, type: "blob", mode: "100644", sha: blob(state.contents) }] });
    if (at === "/pulls") return Response.json(pulls.filter((p) => `example:${p.head.ref}` === target.searchParams.get("head")));
    throw new Error(`Unexpected GitHub call: ${input?.method} ${at}`);
  };
  return { send, writes, branches, pulls, state };
}

const exported = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
const project = exported.project;
const roadmap = exported.roadmap!;
const taskRow = { ...roadmap.task_details[0]!, revision: REV, acceptance: ["First"], depends_on: [`${project}/0003`] };
const featureRow = { ...roadmap.feature_details[0]!, revision: REV };
const withRevision = { ...exported, roadmap: { ...roadmap,
  task_details: [taskRow, ...roadmap.task_details.slice(1)], feature_details: [featureRow, ...roadmap.feature_details.slice(1)] } };
const local = (id: string) => id.split("/")[1]!;
const taskPath = `tasks/${project}/${local(taskRow.id)}-pilot.md`;
const featurePath = `features/${project}/${local(featureRow.id)}-pilot.md`;
const taskFile = `---\nid: ${local(taskRow.id)}\nproject: ${project}\ntitle: Pilot\nstatus: ready\ndepends_on: ["0003"]\nacceptance:\n  - First\n---\n\nBody stays.\n`;
const featureFile = `---\nid: ${local(featureRow.id)}\nproject: ${project}\ntitle: Pilot\nstatus: planned\nacceptance:\n${featureRow.acceptance.map((a) => `  - id: ${a.id}\n    text: ${JSON.stringify(a.text)}\n`).join("")}---\n`;
const gitPatch = (path: string, before: string, after: string) =>
  `diff --git a/${path} b/${path}\n` + createTwoFilesPatch(`a/${path}`, `b/${path}`, before, after, "", "", { headerOptions: FILE_HEADERS_ONLY, context: 3 });
const taskAfter = taskFile.replace("  - First\n", "  - First\n  - Second\n");
const taskPatch = gitPatch(taskPath, taskFile, taskAfter);
const addSecond = { kind: "task", record: taskRow.id, acceptance: ["First", "Second"] } as const;

async function workspace(t: { after: (callback: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), "paseo-record-draft-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [path, text] of [[taskPath, taskFile], [featurePath, featureFile]] as const) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

type Reply = Awaited<ReturnType<Parameters<typeof createPlugin>[1]["proposeRecord"]>>;
function plugin(t: { after: (callback: () => void) => void }, root: string, gh: ReturnType<typeof mockGitHub>) {
  const host = fakeServer({ executable: "/test/etat-major", workspace: root, project });
  const state = { reply: { ok: true, patch: taskPatch } as Reply, configured: true, published: 0 };
  const no = async () => ({ ok: false, code: "unavailable" }) as const;
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: withRevision, exportedAt: "2026-12-06T12:00:00Z", version: "0.6.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }), exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: no, previewImport: no, advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: no, proposeDecision: no, previewRoadmapWithImport: no,
    proposeRecord: async () => state.reply,
  }, () => Date.UTC(2026, 11, 6, 12), {
    readConfig: configFor(host, () => state.configured ? config : undefined),
    createDraft: async () => { throw new Error("The task review publisher must not run."); },
    proposalLinks: createProposalLinkStore(join(root, "proposal-links")),
    createRecordDraft: (c, subject, change) => (state.published++, createGitHubRecordDraft(c, subject, change, gh.send)),
  });
  t.after(stop);
  const prepare = (input: object) => host.call("etat-major.record.prepare-change", input) as Promise<{ ok: boolean; patch?: string; draft?: { repository: string; digest: string } }>;
  const publish = (change: object, digest: string) => host.call("etat-major.record.create-draft", { change, digest });
  return { state, prepare, publish };
}

test("a confirmed preview becomes one draft pull request with exactly the previewed file", async (t) => {
  const root = await workspace(t);
  const gh = mockGitHub(taskPath, taskFile);
  const p = plugin(t, root, gh);
  const preview = await p.prepare(addSecond);
  assert.equal(preview.patch, taskPatch);
  assert.equal(preview.draft?.repository, config.repository);
  assert.equal(gh.writes.length, 0, "a preview writes nothing");
  assert.deepEqual(await p.publish(addSecond, preview.draft!.digest), { ok: true, number: 21, remembered: true });
  assert.deepEqual(gh.writes.map((w) => w.path), ["/git/trees", "/git/commits", "/git/refs", "/pulls"]);
  assert.deepEqual(gh.writes[0]!.body.tree, [{ path: `pilot/${taskPath}`, mode: "100644", type: "blob", content: taskAfter }]);
  assert.match([...gh.branches.keys()][0]!, new RegExp(`^etat-major/task/${taskRow.id}-[a-f0-9]{24}$`));
  const pull = gh.writes[3]!.body;
  assert.equal(pull.draft, true);
  assert.equal(pull.title, `Update acceptance of task ${taskRow.id}`);
  assert.ok(!JSON.stringify(pull).includes("Second"), "typed text stays in the file");
  assert.equal(await readFile(join(root, taskPath), "utf8"), taskFile, "the workspace is not written");
});

test("a retry resolves to the existing branch and pull request, also after a failure half way", async (t) => {
  const gh = mockGitHub(taskPath, taskFile);
  const p = plugin(t, await workspace(t), gh);
  const { digest } = (await p.prepare(addSecond)).draft!;
  gh.state.failPull = true;
  assert.deepEqual(await p.publish(addSecond, digest), { ok: false, code: "github-failed" });
  gh.state.failPull = false;
  assert.deepEqual(await p.publish(addSecond, digest), { ok: true, number: 21, remembered: true });
  assert.deepEqual(await p.publish(addSecond, (await p.prepare(addSecond)).draft!.digest), { ok: true, number: 21, remembered: true });
  assert.equal(gh.branches.size, 1);
  assert.equal(gh.pulls.length, 1);
  assert.equal(gh.writes.filter((w) => w.path === "/git/refs").length, 1);
  gh.pulls[0]!.state = "closed";
  assert.deepEqual(await p.publish(addSecond, digest), { ok: false, code: "pr-closed" });
});

test("a stale or changed record, another edit and a made-up digest publish nothing", async (t) => {
  const root = await workspace(t);
  const gh = mockGitHub(taskPath, taskFile);
  const p = plugin(t, root, gh);
  const { digest } = (await p.prepare(addSecond)).draft!;
  assert.deepEqual(await p.publish(addSecond, "f".repeat(64)), { ok: false, code: "record-changed" });
  const third = { ...addSecond, acceptance: ["First", "Third"] };
  p.state.reply = { ok: true, patch: gitPatch(taskPath, taskFile, taskFile.replace("  - First\n", "  - First\n  - Third\n")) };
  assert.deepEqual(await p.publish(third, digest), { ok: false, code: "record-changed" });
  p.state.reply = { ok: false, code: "stale" };
  assert.deepEqual(await p.publish(addSecond, digest), { ok: false, code: "stale" });
  // The file changed outside the edited lines, so the same patch still applies: the digest catches it.
  p.state.reply = { ok: true, patch: taskPatch };
  await writeFile(join(root, taskPath), taskFile.replace("Body stays.", "Body moved on."));
  assert.deepEqual(await p.publish(addSecond, digest), { ok: false, code: "record-changed" });
  assert.equal(p.state.published, 0);
  // The workspace is unchanged but GitHub has moved on.
  await writeFile(join(root, taskPath), taskFile);
  gh.state.contents = `${taskFile}more\n`;
  assert.deepEqual(await p.publish(addSecond, digest), { ok: false, code: "base-changed" });
  assert.deepEqual(gh.writes, []);
});

test("without publishing configured the patch is still returned to copy, with no draft offer", async (t) => {
  const gh = mockGitHub(taskPath, taskFile);
  const p = plugin(t, await workspace(t), gh);
  p.state.configured = false;
  assert.deepEqual(await p.prepare(addSecond), { ok: true, patch: taskPatch });
  assert.deepEqual(await p.publish(addSecond, "0".repeat(64)), { ok: false, code: "unavailable" });
  assert.equal(p.state.published, 0);
});

test("a feature edit publishes the feature file under its own branch prefix", async (t) => {
  const gh = mockGitHub(featurePath, featureFile);
  const p = plugin(t, await workspace(t), gh);
  const acceptance = [...featureRow.acceptance.map(({ id, text }) => ({ id, text })), { id: "a9", text: "Nine" }];
  const after = featureFile.replace(/---\n$/, "  - id: a9\n    text: Nine\n---\n");
  p.state.reply = { ok: true, patch: gitPatch(featurePath, featureFile, after) };
  const change = { kind: "feature", record: featureRow.id, acceptance };
  const preview = await p.prepare(change);
  assert.deepEqual(await p.publish(change, preview.draft!.digest), { ok: true, number: 21, remembered: true });
  assert.match([...gh.branches.keys()][0]!, new RegExp(`^etat-major/feature/${featureRow.id}-[a-f0-9]{24}$`));
  assert.deepEqual(gh.writes[0]!.body.tree, [{ path: `pilot/${featurePath}`, mode: "100644", type: "blob", content: after }]);
});

test("a patch that changes more than the edited lists is never offered for publishing", async (t) => {
  const root = await workspace(t);
  const make = (after: string, set: Record<string, unknown> = { acceptance: ["First", "Second"] }) =>
    prepareRecordDraftChange(root, "task", project, local(taskRow.id), set, gitPatch(taskPath, taskFile, after));
  assert.equal((await make(taskAfter))?.proposed, taskAfter);
  assert.equal(await make(taskAfter.replace("status: ready", "status: done")), undefined);
  assert.equal(await make(taskAfter.replace("status: ready", "status: ready\naccepted_by: Someone")), undefined);
  assert.equal(await make(taskAfter.replace("Body stays.", "Body changed.")), undefined);
  assert.equal(await make(taskAfter.replace('["0003"]', "[]")), undefined);
  assert.equal(await make(taskAfter, { acceptance: ["First", "Other"] }), undefined);
  assert.ok(await make(taskFile.replace('["0003"]', "[]"), { depends_on: [] }));
  assert.ok(await make(taskFile.replace('["0003"]', '["0003", "0004"]'), { depends_on: ["0003", "0004"] }));
  const other = gitPatch(taskPath, taskFile, taskAfter) + gitPatch(featurePath, featureFile, `${featureFile}x\n`);
  assert.equal(await prepareRecordDraftChange(root, "task", project, local(taskRow.id), { acceptance: ["First", "Second"] }, other), undefined);
});

test("the title names what changed and the text is fixed", async () => {
  const gh = mockGitHub(taskPath, taskFile);
  const change = { path: taskPath, original: taskFile, proposed: taskAfter, patch: taskPatch };
  await createGitHubRecordDraft(config, { kind: "task", record: "project/0012", fields: ["acceptance", "depends_on"] }, change, gh.send);
  const pull = gh.writes.at(-1)!.body;
  assert.equal(pull.title, "Update acceptance and dependencies of task project/0012");
  assert.match(String(pull.body), /does not record acceptance or mark work done/);
});
