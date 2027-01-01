import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { getGitHubMilestoneStatus, getGitHubProposalStatus, getGitHubReviewStatus, openMergeReader } from "../server/github-review.ts";
import { createPlugin } from "../server/plugin.ts";
import { createMilestoneLinkStore, createProposalLinkStore, createReviewLinkStore } from "../server/review-links.ts";
import { createWorkspaceCheck } from "../server/workspace-check.ts";
import { ProposalsResult } from "../shared/contracts.ts";
import { milestoneStatus } from "../shared/milestone-contract.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { reviewStatus } from "../shared/review-contract.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

// A small GitHub made of commits, each a whole set of files, and a real workspace folder. No test opens a connection.
const config = { repository: "example/project", token: "github_pat_secret_value", workspacePath: "pilot" };
const exported = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
const P = exported.project;
const TASK = exported.tasks[0]!.id;
const FEATURE = exported.roadmap!.feature_details[0]!.id;
const MILESTONE = exported.roadmap!.milestones[0]!.id;
const local = (id: string) => id.split("/")[1]!;
const NUMBER = 41;
type Files = Record<string, string>;
type Kind = "review" | "milestone" | "decision" | "source-review" | "brainstorm" | "task" | "feature";

const edited = (path: string) => ({ before: { [path]: "one\n" }, after: { [path]: "two\n" }, later: { [path]: "three\n" } });
const CASES: Record<string, { kind: Kind; subject: string; fields?: string[]; before: Files; after: Files; later: Files }> = {
  "task review": { kind: "review", subject: TASK, ...edited(`tasks/${P}/${local(TASK)}-x.md`) },
  "milestone edit": { kind: "milestone", subject: MILESTONE, ...edited(`milestones/${P}/${local(MILESTONE)}-x.md`) },
  "source review": { kind: "source-review", subject: "0007", ...edited("research/0007-x.md") },
  "acceptance edit": { kind: "task", subject: TASK, fields: ["acceptance"], ...edited(`tasks/${P}/${local(TASK)}-x.md`) },
  "dependency edit": { kind: "task", subject: TASK, fields: ["depends_on"], ...edited(`tasks/${P}/${local(TASK)}-x.md`) },
  "feature acceptance edit": { kind: "feature", subject: FEATURE, fields: ["acceptance"], ...edited(`features/${P}/${local(FEATURE)}-x.md`) },
  decision: { kind: "decision", subject: "0003", before: {}, after: { "decisions/0003-decision.md": "two\n" }, later: { "decisions/0003-decision.md": "three\n" } },
  Brainstorm: { kind: "brainstorm", subject: "0008", before: {},
    after: { "research/0008-chatgpt-research.md": "r\n", [`milestones/${P}/m9-new.md`]: "m\n", [`features/${P}/0099-new.md`]: "f\n" },
    later: { "research/0008-chatgpt-research.md": "r\n", [`milestones/${P}/m9-new.md`]: "m later\n", [`features/${P}/0099-new.md`]: "f\n" } },
};
const PREFIX: Record<Kind, string> = { review: "review", milestone: "milestone", decision: "decision", "source-review": "research-review", brainstorm: "research", task: "task", feature: "feature" };

const sha = (text: string) => createHash("sha1").update(text).digest("hex");
const blob = (text: string) => sha(`blob ${Buffer.byteLength(text)}\0${text}`);

async function setup(t: { after: (callback: () => Promise<void>) => void }, name: string) {
  const c = CASES[name]!;
  const root = await mkdtemp(join(tmpdir(), "etat-major-merged-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ws = join(root, "ws");
  await mkdir(ws);
  const commits = new Map<string, { files: Files; parents: string[] }>();
  const commit = (id: string, files: Files, ...parents: string[]) => { commits.set(sha(id), { files, parents: parents.map(sha) }); return sha(id); };
  const other = { "README.md": "x\n" };
  commit("base", { ...other, ...c.before });
  // The proposal was made on `base`; something unrelated was merged before it.
  const head = commit("proposal", { ...other, ...c.after }, "base");
  commit("main-1", { "README.md": "y\n", ...c.before }, "base");
  commit("merge", { "README.md": "y\n", ...c.after }, "main-1");
  commit("later", { "README.md": "y\n", ...c.later }, "merge");
  const github = { main: sha("merge"), base: "main", merged: true, broken: null as RegExp | null, asked: [] as string[], extra: [] as string[] };
  const send = (async (url: string, input: { method: string }) => {
    assert.equal(input.method, "GET", "only read-only requests");
    const { pathname, search } = new URL(String(url));
    const path = pathname.replace("/repos/example/project", "").slice(1);
    github.asked.push(path + search);
    if (github.broken?.test(path)) return Response.json({}, { status: 500 });
    if (path === "") return Response.json({ default_branch: "main" });
    if (path === "git/ref/heads/main") return Response.json({ object: { sha: github.main } });
    if (path === `pulls/${NUMBER}`) return Response.json({ number: NUMBER, state: github.merged ? "closed" : "open", draft: false, merged: github.merged, merge_commit_sha: sha("merge"),
      head: { sha: head, ref: `etat-major/${PREFIX[c.kind]}/${c.subject}-${"a".repeat(24)}`, repo: { full_name: config.repository } }, base: { ref: github.base } });
    if (path === `pulls/${NUMBER}/files`) return Response.json([...Object.keys(c.after).map((f) => `pilot/${f}`), ...github.extra].map((filename) => ({ filename })));
    const found = commits.get(path.split("/")[2] ?? "");
    if (found && path.startsWith("git/commits/")) return Response.json({ tree: { sha: path.split("/")[2] }, parents: found.parents.map((p) => ({ sha: p })) });
    if (found && path.startsWith("git/trees/")) return Response.json({ truncated: false, tree: Object.entries(found.files).map(([f, text]) => ({ path: f === "README.md" ? f : `pilot/${f}`, type: "blob", mode: "100644", sha: blob(text) })) });
    return Response.json({}, { status: 404 });
  }) as unknown as typeof fetch;

  async function workspace(files: Files) {
    for (const folder of ["tasks", "features", "milestones", "research", "decisions"]) await rm(join(ws, folder), { recursive: true, force: true });
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(ws, path)), { recursive: true });
      await writeFile(join(ws, path), text);
    }
  }
  await workspace(c.before);

  const reviews = createReviewLinkStore(join(root, "reviews"));
  const milestones = createMilestoneLinkStore(join(root, "milestones"));
  const proposals = createProposalLinkStore(join(root, "proposals"));
  const host = fakeServer({ executable: "/test/etat-major", workspace: ws, project: P });
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: exported, exportedAt: "2026-12-06T12:00:00Z", version: "0.8.0" }),
  } as never, () => Date.UTC(2026, 11, 6, 12), {
    readConfig: configFor(host, () => config), createDraft: async () => { throw new Error("nothing is published here"); },
    getStatus: (a, b, d, e) => getGitHubReviewStatus(a, b, d, e, send),
    getMilestoneStatus: (a, b, d, e) => getGitHubMilestoneStatus(a, b, d, e, send),
    getProposalStatus: (a, b, d, e) => getGitHubProposalStatus(a, b, d, e, send),
    checkWorkspace: createWorkspaceCheck((a, signal) => openMergeReader(a, signal, send)),
    links: reviews, milestoneLinks: milestones, proposalLinks: proposals,
  });
  t.after(async () => stop());
  if (c.kind === "review") await reviews.save(config, { number: NUMBER, head, proposal: { task: c.subject, reviewer: "Ada", outcome: "approve" } });
  else if (c.kind === "milestone") await milestones.save(config, { number: NUMBER, head, proposal: { milestone: c.subject, outcome: "Clearer" } });
  else await proposals.save(config, { number: NUMBER, head, proposal: { project: P, change: { kind: c.kind, subject: c.subject, ...(c.fields ? { fields: c.fields } : {}) } as never } });

  const ask = async () => {
    await host.call("etat-major.planning.get");
    return ProposalsResult.parse(await host.call("etat-major.proposals.pending"));
  };
  const entry = (state: "behind" | "unknown") => ({ kind: "ok", complete: true, proposals: [
    { kind: c.kind, subject: c.subject, ...(c.fields ? { fields: c.fields } : {}), number: NUMBER, state: "merged", workspace: state }] });
  // What the record's own page is told, for the two kinds that have one.
  const page = async () => c.kind === "review" ? reviewStatus.output.parse(await host.call("etat-major.review.status", { task: c.subject }))
    : milestoneStatus.output.parse(await host.call("etat-major.milestone.status", { milestone: c.subject }));
  return { c, ws, root, github, workspace, ask, entry, page, commit };
}
const NONE = { kind: "ok", complete: true, proposals: [] };

for (const name of Object.keys(CASES)) {
  test(`${name}: before the pull the merged change is listed as not in the workspace, after the pull it is gone`, async (t) => {
    const s = await setup(t, name);
    assert.deepEqual(await s.ask(), s.entry("behind"));
    assert.deepEqual(await s.ask(), s.entry("behind"), "still listed on the next refresh");
    await s.workspace(s.c.after);
    assert.deepEqual(await s.ask(), NONE);
    const asked = s.github.asked.length;
    assert.deepEqual(await s.ask(), NONE);
    assert.equal(s.github.asked.length, asked, "a change that arrived is not asked about again");
  });

  test(`${name}: a later edit is told apart from a missing pull`, async (t) => {
    const s = await setup(t, name);
    s.github.main = sha("later");
    assert.deepEqual(await s.ask(), s.entry("behind"), "changed again on GitHub, nothing pulled");
    await s.workspace(s.c.later);
    assert.deepEqual(await s.ask(), NONE, "changed again and pulled");
  });

  test(`${name}: the merged change is in the workspace even when a later edit on GitHub is not`, async (t) => {
    const s = await setup(t, name);
    s.github.main = sha("later");
    await s.workspace(s.c.after);
    assert.deepEqual(await s.ask(), NONE);
  });

  test(`${name}: a workspace file that matches no known version, or an unreadable GitHub, is unknown`, async (t) => {
    const s = await setup(t, name);
    await s.workspace(Object.fromEntries(Object.keys(s.c.after).map((path) => [path, "edited on the host\n"])));
    assert.deepEqual(await s.ask(), s.entry("unknown"));
    await s.workspace(s.c.before);
    for (const broken of [/files$/, /^git\/ref/, /^git\/trees/]) {
      const fresh = await setup(t, name);
      fresh.github.broken = broken;
      assert.deepEqual(await fresh.ask(), fresh.entry("unknown"), String(broken));
      fresh.github.broken = null;
      assert.deepEqual(await fresh.ask(), fresh.entry("behind"), "asked again on the next refresh");
    }
  });
}

for (const name of ["task review", "milestone edit"]) {
  test(`${name}: the record's own page says where its merged change is`, async (t) => {
    const s = await setup(t, name);
    const state = async () => ((await s.page()) as { state: string; workspace?: string });
    s.github.merged = false;
    assert.equal((await state()).workspace, undefined, "nothing to say before the merge");
    s.github.merged = true;
    assert.equal((await state()).workspace, "behind");
    await s.workspace(s.c.after);
    assert.equal((await state()).workspace, "in");
    s.github.main = sha("later");
    await s.workspace(s.c.later);
    assert.equal((await state()).workspace, "in");
    await s.workspace({ [Object.keys(s.c.after)[0]!]: "edited on the host\n" });
    assert.equal((await state()).workspace, "unknown");
  });
}

test("a workspace that was already behind an earlier merge is still behind", async (t) => {
  // `main` had moved on from the version the proposal was made on, and the workspace holds that newer version.
  const s = await setup(t, "acceptance edit");
  const path = Object.keys(s.c.after)[0]!;
  s.commit("main-1", { [path]: "one and a half\n" }, "base");
  await s.workspace({ [path]: "one and a half\n" });
  assert.deepEqual(await s.ask(), s.entry("behind"));
});

test("a record deleted later, on GitHub and in the workspace, needs no pull", async (t) => {
  const s = await setup(t, "decision");
  s.github.main = s.commit("deleted", {}, "later");
  assert.deepEqual(await s.ask(), NONE);
});

for (const name of ["decision", "Brainstorm"]) {
  const rename = (files: Files, text = (value: string) => value) =>
    Object.fromEntries(Object.entries(files).map(([path, value]) => [path.replace(/-[^/]*$/, "-use-git.md"), text(value)]));

  test(`${name}: a merged new record that was renamed on GitHub is still missing until it is pulled`, async (t) => {
    const s = await setup(t, name);
    const files = rename(s.c.after);
    s.github.main = s.commit("renamed", files, "merge");
    assert.deepEqual(await s.ask(), s.entry("behind"), "renamed, nothing pulled");
    s.github.main = sha("merge");
    assert.deepEqual(await s.ask(), s.entry("behind"), "it was not settled");
    s.github.main = sha("renamed");
    await s.workspace(s.c.after);
    assert.deepEqual(await s.ask(), NONE, "pulled before the rename");
    const pulled = await setup(t, name);
    pulled.github.main = pulled.commit("renamed", files, "merge");
    await pulled.workspace(files);
    assert.deepEqual(await pulled.ask(), NONE, "pulled after the rename");
  });

  test(`${name}: renamed and edited on GitHub is told apart before and after the pull`, async (t) => {
    const s = await setup(t, name);
    const files = rename(s.c.after, (text) => `${text}more\n`);
    s.github.main = s.commit("renamed", files, "merge");
    assert.deepEqual(await s.ask(), s.entry("behind"));
    await s.workspace(rename(s.c.after, () => "edited on the host\n"));
    assert.deepEqual(await s.ask(), s.entry("unknown"));
    await s.workspace(files);
    assert.deepEqual(await s.ask(), NONE);
  });
}

test("a new record that left its name and id on GitHub is unknown until the workspace has what was added since", async (t) => {
  const s = await setup(t, "decision");
  s.github.main = s.commit("renumbered", { "decisions/0004-use-git.md": "another text\n" }, "merge");
  assert.deepEqual(await s.ask(), s.entry("unknown"), "renumbered and edited, or deleted: it cannot be told");
  await s.workspace({ "decisions/0004-use-git.md": "another text\n" });
  assert.deepEqual(await s.ask(), NONE);

  const moved = await setup(t, "decision");
  moved.github.main = moved.commit("moved", { "archive/0003-decision.md": "two\n" }, "merge");
  assert.deepEqual(await moved.ask(), moved.entry("behind"), "the same text in another folder");
});

test("an edited record that was renamed: pulled is in, and an absent file is never called a missing pull", async (t) => {
  const s = await setup(t, "acceptance edit");
  const path = Object.keys(s.c.after)[0]!.replace("-x.md", "-y.md");
  s.github.main = s.commit("renamed", { [path]: "two\n" }, "merge");
  assert.deepEqual(await s.ask(), s.entry("behind"), "the workspace still has the old text under the old name");
  await s.workspace({});
  assert.deepEqual(await s.ask(), s.entry("unknown"));
  await s.workspace({ [path]: "two\n" });
  assert.deepEqual(await s.ask(), NONE);
});

test("a merge into another branch, a missing record file or a link in the workspace is unknown", async (t) => {
  const other = await setup(t, "decision");
  other.github.base = "release";
  assert.deepEqual(await other.ask(), other.entry("unknown"));

  const linked = await setup(t, "decision");
  await mkdir(join(linked.ws, "decisions"));
  await writeFile(join(linked.root, "outside.md"), "two\n");
  await symlink(join(linked.root, "outside.md"), join(linked.ws, "decisions/0003-decision.md"));
  assert.deepEqual(await linked.ask(), linked.entry("unknown"), "a link is never followed");

  const partial = await setup(t, "Brainstorm");
  await partial.workspace({ "research/0008-chatgpt-research.md": "r\n" });
  assert.deepEqual(await partial.ask(), partial.entry("behind"), "one of its files is still missing");
});

test("only the record's own files are read, whatever else the pull request changed", async (t) => {
  const s = await setup(t, "decision");
  s.github.extra = ["pilot/../../etc/passwd", "elsewhere/decisions/0003-x.md", "pilot/decisions/0004-other.md", "pilot/decisions/0003-a/b.md", "README.md"];
  await s.workspace(s.c.after);
  assert.deepEqual(await s.ask(), NONE);
  const two = await setup(t, "decision");
  two.github.extra = ["pilot/decisions/0003-second.md"];
  assert.deepEqual(await two.ask(), two.entry("unknown"), "two files with the record's id are not guessed between");
});

test("the check writes nothing and its answer carries no path, token, commit or name", async (t) => {
  const s = await setup(t, "task review");
  const list = async () => (await readdir(s.root, { recursive: true })).sort();
  const before = await list();
  const text = JSON.stringify(await s.ask());
  assert.deepEqual(await list(), before);
  for (const secret of [config.token, s.root, ".md", "Ada", sha("proposal"), sha("merge"), config.repository]) assert.ok(!text.includes(secret), secret);
});

test("SECURITY.md keeps the rule that the workspace is read-only and updated by hand", async () => {
  const text = await readFile(new URL("../SECURITY.md", import.meta.url), "utf8");
  assert.ok(text.includes("- Keep the workspace a read-only clone that you update by hand. The plugin reads the local checkout.\n"));
});
