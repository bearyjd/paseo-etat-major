import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { proposalsFrom } from "../client/proposals.ts";
import { buildDecisionQueue } from "../client/decision-queue.ts";
import { createGitHubDecisionDraft, createGitHubRecordDraft, createGitHubResearchDraft, createGitHubResearchReviewDraft, getGitHubProposalStatus } from "../server/github-review.ts";
import { createPlugin, PROPOSAL_FAILED_TTL_MS, PROPOSAL_TTL_MS } from "../server/plugin.ts";
import { createMilestoneLinkStore, createProposalLinkStore, createReviewLinkStore } from "../server/review-links.ts";
import { PROPOSAL_CHECK_LIMIT, ProposalsResult } from "../shared/contracts.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import type { FollowedProposal } from "../shared/proposal-follow.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

// GitHub is always a stub here: no test opens a connection, and links are saved in a temporary directory.
const config = { repository: "example/project", token: "github_pat_secret_value", workspacePath: "pilot" };
const head = "d".repeat(40);
const REV = "78a5ba3123962908";
const exported = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
const project = exported.project;
const roadmap = exported.roadmap!;
const taskRow = { ...roadmap.task_details[0]!, revision: REV, acceptance: ["First"], depends_on: [`${project}/0003`] };
const featureRow = { ...roadmap.feature_details[0]!, revision: REV };
const planning = { ...exported, roadmap: { ...roadmap,
  task_details: [taskRow, ...roadmap.task_details.slice(1)], feature_details: [featureRow, ...roadmap.feature_details.slice(1)] } };
const local = (id: string) => id.split("/")[1]!;

const patchOf = (path: string, before: string, after: string) =>
  `diff --git a/${path} b/${path}\n` + createTwoFilesPatch(`a/${path}`, `b/${path}`, before, after, "", "", { headerOptions: FILE_HEADERS_ONLY, context: 3 });
const added = (path: string, lines: string[]) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}\n`).join("")}`;

const taskPath = `tasks/${project}/${local(taskRow.id)}-pilot.md`;
const taskFile = `---\nid: ${local(taskRow.id)}\nproject: ${project}\ntitle: Pilot\nstatus: ready\ndepends_on: ["0003"]\nacceptance:\n  - First\n---\n\nBody stays.\n`;
const featurePath = `features/${project}/${local(featureRow.id)}-pilot.md`;
const featureFile = `---\nid: ${local(featureRow.id)}\nproject: ${project}\ntitle: Pilot\nstatus: planned\nacceptance:\n${featureRow.acceptance.map((a) => `  - id: ${a.id}\n    text: ${JSON.stringify(a.text)}\n`).join("")}---\n`;
const researchPath = "research/0007-x.md";
const researchFile = "---\nid: \"0007\"\ntitle: Timeline\nstatus: unreviewed\nfindings:\n- id: f1\n  text: Users want a timeline.\n---\nBody\n";
const reviewed = researchFile.replace("status: unreviewed\n", "status: unreviewed\nreviewed_by: Ada Example\nreviewed_on: 2026-12-18\n").replace("timeline.\n", "timeline.\n  evidence: firsthand\n");
const DECISION = { question: "Which timeline?", chosen: "Local", rationale: "Simple", alternatives: [{ option: "Cloud", why_not: "Needs credentials" }], evidence: ["research:0007#f1"] };
const DECISION_PATCH = added("decisions/0003-decision.md", ["---", "id: '0003'", "question: Which timeline?", "status: proposed", "chosen: Local", "rationale: Simple", "alternatives:", "  - option: Cloud", "    why_not: Needs credentials", "evidence: [research:0007#f1]", "---"]);
const REVIEW = { research: "0007", reviewer: "Ada Example", reviewed_on: "2026-12-18", findings: [{ id: "f1", evidence: "firsthand" }] };
const IMPORT_PATCH = added("research/0008-chatgpt-research.md", ["---", "id: '0008'", "findings:", "- id: f1", "  text: Users want a timeline.", "---"]);
const ROADMAP_PATCH = added(`features/${project}/0099-roadmap.md`, ["x"]);

/** Every way the plugin can publish a proposal besides task reviews and milestone edits. */
const KINDS = {
  decision: {
    prepare: ["etat-major.decision.prepare", { decision: DECISION, revision: "1" }], create: "etat-major.decision.create-draft",
    patch: DECISION_PATCH, entry: { kind: "decision", subject: "0003" }, reason: "Your decision proposal PR #41 is",
  },
  "source review": {
    prepare: ["etat-major.research.review-prepare", { review: REVIEW, revision: "1" }], create: "etat-major.research.review-create-draft",
    patch: patchOf(researchPath, researchFile, reviewed), entry: { kind: "source-review", subject: "0007" }, reason: "Your source review PR #41 is",
  },
  Brainstorm: {
    prepare: ["etat-major.roadmap.preview", { proposal: "{}", importAnswer: "answer", researchId: "0008", revision: "1" }], create: "etat-major.research.create-draft",
    createInput: { answer: "answer", proposal: "{}", researchId: "0008", revision: "1" },
    patch: ROADMAP_PATCH, entry: { kind: "brainstorm", subject: "0008" }, reason: "Your Brainstorm proposal PR #41 is",
  },
  "task acceptance": {
    prepare: ["etat-major.record.prepare-change", { kind: "task", record: taskRow.id, acceptance: ["First", "Second"] }], create: "etat-major.record.create-draft",
    createInput: { change: { kind: "task", record: taskRow.id, acceptance: ["First", "Second"] } },
    patch: patchOf(taskPath, taskFile, taskFile.replace("  - First\n", "  - First\n  - Second\n")),
    entry: { kind: "task", subject: taskRow.id, fields: ["acceptance"] }, reason: "Your acceptance list edit PR #41 is",
  },
  "task dependency": {
    prepare: ["etat-major.record.prepare-change", { kind: "task", record: taskRow.id, depends_on: [] }], create: "etat-major.record.create-draft",
    createInput: { change: { kind: "task", record: taskRow.id, depends_on: [] } },
    patch: patchOf(taskPath, taskFile, taskFile.replace('["0003"]', "[]")),
    entry: { kind: "task", subject: taskRow.id, fields: ["depends_on"] }, reason: "Your dependency edit PR #41 is",
  },
  "feature acceptance": {
    prepare: ["etat-major.record.prepare-change", { kind: "feature", record: featureRow.id, acceptance: [...featureRow.acceptance.map(({ id, text }) => ({ id, text })), { id: "a9", text: "Nine" }] }], create: "etat-major.record.create-draft",
    createInput: { change: { kind: "feature", record: featureRow.id, acceptance: [...featureRow.acceptance.map(({ id, text }) => ({ id, text })), { id: "a9", text: "Nine" }] } },
    patch: patchOf(featurePath, featureFile, featureFile.replace(/---\n$/, "  - id: a9\n    text: Nine\n---\n")),
    entry: { kind: "feature", subject: featureRow.id, fields: ["acceptance"] }, reason: "Your acceptance list edit PR #41 is",
  },
} as const;
type KindName = keyof typeof KINDS;
type State = "draft" | "open" | "merged" | "closed" | "unavailable";

async function setup(t: { after: (callback: () => Promise<void>) => void }, name: KindName = "decision") {
  const root = await mkdtemp(join(tmpdir(), "etat-major-follow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [path, text] of [[taskPath, taskFile], [featurePath, featureFile], [researchPath, researchFile]] as const) {
    await mkdir(join(root, "ws", path, ".."), { recursive: true });
    await writeFile(join(root, "ws", path), text);
  }
  const values = { executable: "/test/etat-major", workspace: join(root, "ws"), project };
  const host = fakeServer(values);
  const kind = KINDS[name];
  const state = {
    patch: kind.patch as string, publish: { ok: true, number: 41, head } as unknown, published: 0, configured: true, clock: Date.UTC(2026, 11, 6, 12),
    states: new Map<number, State>(), asked: [] as [number, FollowedProposal, string][], during: null as null | (() => void),
  };
  const prepared = async () => ({ ok: true, patch: state.patch });
  const publish = async () => (state.published++, state.publish);
  const root_ = join(root, "links");
  const links = createProposalLinkStore(root_);
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: planning, exportedAt: "2026-12-06T12:00:00Z", version: "0.8.0" }),
    proposeRecord: prepared, proposeDecision: prepared, advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: prepared,
    previewRoadmapWithImport: async () => ({ ok: true, patch: state.patch, importPatch: IMPORT_PATCH }),
  } as never, () => state.clock, {
    readConfig: configFor(host, () => state.configured ? config : undefined),
    createDraft: publish, createResearchDraft: publish, createResearchReviewDraft: publish, createDecisionDraft: publish, createRecordDraft: publish,
    getProposalStatus: async (_c: unknown, number: number, proposal: FollowedProposal, linked: string) => {
      state.asked.push([number, proposal, linked]);
      state.during?.();
      return { state: state.states.get(number) ?? "open", sameProposal: true };
    },
    links: createReviewLinkStore(join(root, "reviews")), milestoneLinks: createMilestoneLinkStore(join(root, "milestones")), proposalLinks: links,
    checkWorkspace: async (_c: unknown, _w: string, merged: unknown[]) => merged.map(() => "in"),
  } as never);
  t.after(async () => stop());
  const prepare = async () => {
    const reply = await host.call(kind.prepare[0], kind.prepare[1]) as { ok: boolean; draft?: { digest: string } };
    assert.ok(reply.ok && reply.draft, JSON.stringify(reply));
    return reply.draft.digest;
  };
  const create = (digest: string) => host.call(kind.create, { ...("createInput" in kind ? kind.createInput : kind.prepare[1]), digest });
  const ask = async () => {
    await host.call("etat-major.planning.get");
    return ProposalsResult.parse(await host.call("etat-major.proposals.pending"));
  };
  const save = (number: number, proposal: FollowedProposal, over: { project?: string; config?: object } = {}) =>
    links.save({ ...config, ...over.config }, { number, head, proposal: { project: over.project ?? project, change: proposal } });
  return { root, host, state, links, prepare, create, ask, save, values, folder: root_ };
}
const ok = (...proposals: object[]) => ({ kind: "ok", complete: true, proposals, ...(proposals.length ? { repository: config.repository } : {}) });
const rowsOf = (result: unknown) => buildDecisionQueue(null, null, proposalsFrom(result, null).proposals).rows;

for (const name of Object.keys(KINDS) as KindName[]) {
  test(`${name}: a published proposal is followed with its status until it is closed, or merged and in the workspace`, async (t) => {
    const s = await setup(t, name);
    const { entry, reason } = KINDS[name];
    const digest = await s.prepare();
    assert.deepEqual(await s.ask(), ok(), "a preview is not a proposal");
    assert.deepEqual(await s.create(digest), { ok: true, number: 41, remembered: true });
    s.state.states.set(41, "draft");
    const result = await s.ask();
    assert.deepEqual(result, ok({ ...entry, number: 41, state: "draft" }));
    assert.deepEqual(s.state.asked, [[41, entry, head]]);
    const [row] = rowsOf(result);
    assert.ok(row!.reasons[0]!.startsWith(`${reason} a draft.`), row!.reasons[0]);
    assert.equal(row!.url, "https://github.com/example/project/pull/41");
    const text = JSON.stringify(result);
    for (const secret of [config.token, s.root, "Ada", "Second", head, "https:"]) assert.ok(!text.includes(secret), secret);
    // A retry gives the same pull request and one entry.
    assert.deepEqual(await s.create(digest), { ok: true, number: 41, remembered: true });
    s.state.states.set(41, "open");
    assert.deepEqual(await s.ask(), ok({ ...entry, number: 41, state: "open" }));
    s.state.states.set(41, "merged");
    s.state.clock += 300_001;
    assert.deepEqual(await s.ask(), ok());
  });

  test(`${name}: a refused, failed or changed publish leaves nothing to follow`, async (t) => {
    const s = await setup(t, name);
    const digest = await s.prepare();
    assert.equal((await s.create("0".repeat(64))).ok, false);
    assert.equal(s.state.published, 0);
    for (const code of ["base-changed", "github-failed"]) {
      s.state.publish = { ok: false, code };
      assert.deepEqual(await s.create(digest), { ok: false, code });
    }
    assert.deepEqual(await s.ask(), ok());
    await assert.rejects(readdir(s.folder), { code: "ENOENT" });
  });
}

for (const name of Object.keys(KINDS) as KindName[]) {
  test(`${name}: a closed proposal that was reopened and published again is listed at once`, async (t) => {
    const s = await setup(t, name);
    const digest = await s.prepare();
    await s.create(digest);
    s.state.states.set(41, "closed");
    assert.deepEqual(await s.ask(), ok());
    s.state.states.set(41, "open");
    assert.deepEqual(await s.create(digest), { ok: true, number: 41, remembered: true });
    assert.deepEqual(await s.ask(), ok({ ...KINDS[name].entry, number: 41, state: "open" }));
  });

  test(`${name}: publishing again while the pull request is closed says so and lists nothing`, async (t) => {
    const s = await setup(t, name);
    s.state.publish = { ok: false, code: "pr-closed" };
    assert.deepEqual(await s.create(await s.prepare()), { ok: false, code: "pr-closed" });
    assert.deepEqual(await s.ask(), ok());
  });
}

test("a proposal reopened on GitHub alone is listed again after the normal wait, without a restart", async (t) => {
  const s = await setup(t);
  await s.save(41, { kind: "decision", subject: "0003" });
  s.state.states.set(41, "closed");
  assert.deepEqual(await s.ask(), ok());
  s.state.states.set(41, "open");
  assert.deepEqual(await s.ask(), ok());
  assert.equal(s.state.asked.length, 1, "not asked again inside the wait");
  s.state.clock += PROPOSAL_TTL_MS + 1;
  assert.deepEqual(await s.ask(), ok({ kind: "decision", subject: "0003", number: 41, state: "open" }));
});

test("a closed proposal whose status cannot be read stays closed and adds no row", async (t) => {
  const s = await setup(t);
  await s.save(41, { kind: "decision", subject: "0003" });
  s.state.states.set(41, "closed");
  await s.ask();
  s.state.states.set(41, "unavailable");
  s.state.clock += PROPOSAL_TTL_MS + 1;
  assert.deepEqual(await s.ask(), ok());
  s.state.states.set(41, "open");
  s.state.clock += PROPOSAL_TTL_MS + 1;
  assert.equal(((await s.ask()) as { proposals: unknown[] }).proposals.length, 1);
});

test("closed proposals are checked again only with checks the waiting ones leave over", async (t) => {
  const s = await setup(t);
  for (let n = 41; n <= 43; n++) { await s.save(n, { kind: "decision", subject: "0003" }); s.state.states.set(n, "closed"); }
  await s.ask();
  for (let n = 1; n <= PROPOSAL_CHECK_LIMIT - 1; n++) await s.save(n, { kind: "decision", subject: "0003" });
  s.state.clock += PROPOSAL_TTL_MS + 1;
  s.state.asked.length = 0;
  const first = await s.ask();
  assert.ok(first.kind === "ok" && first.complete && first.proposals.length === PROPOSAL_CHECK_LIMIT - 1);
  const asked = () => s.state.asked.map(([number]) => number).sort((a, b) => a - b);
  assert.deepEqual(asked(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 43]);
  await s.ask();
  assert.deepEqual(asked(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 42, 43], "the next one gets its turn");
});

test("a pull request whose link could not be saved says so", async (t) => {
  const s = await setup(t);
  await writeFile(s.folder, "not a directory");
  assert.deepEqual(await s.create(await s.prepare()), { ok: true, number: 41, remembered: false });
  await s.host.call("etat-major.planning.get");
  assert.deepEqual(await s.host.call("etat-major.proposals.pending"), { kind: "unavailable" }, "unreadable links are never an empty list");
});

test("two open proposals for the same record are both listed", async (t) => {
  const s = await setup(t);
  await s.save(41, { kind: "decision", subject: "0003" });
  await s.save(44, { kind: "decision", subject: "0003" });
  await s.save(42, { kind: "task", subject: taskRow.id, fields: ["acceptance"] });
  await s.save(43, { kind: "task", subject: taskRow.id, fields: ["depends_on"] });
  const result = await s.ask();
  assert.ok(result.kind === "ok");
  assert.deepEqual(result.proposals.map((p) => p.number), [44, 43, 42, 41]);
  assert.equal(new Set(rowsOf(result).map((r) => r.key)).size, 4);
});

test("an unreadable status is reported as unavailable, then asked again only after its short window", async (t) => {
  const s = await setup(t);
  await s.save(41, { kind: "decision", subject: "0003" });
  s.state.states.set(41, "unavailable");
  const result = await s.ask();
  assert.deepEqual(result, ok({ kind: "decision", subject: "0003", number: 41, state: "unavailable" }));
  assert.equal(proposalsFrom(result, null).state, "failed");
  await s.ask();
  assert.equal(s.state.asked.length, 1);
  s.state.states.set(41, "open");
  s.state.clock += PROPOSAL_FAILED_TTL_MS + 1;
  assert.equal(((await s.ask()) as { proposals: { state: string }[] }).proposals[0]!.state, "open");
});

test("another project, repository or workspace path is not listed or asked about, and one call checks at most ten", async (t) => {
  const s = await setup(t);
  await s.save(90, { kind: "decision", subject: "0003" }, { project: "other" });
  await s.save(91, { kind: "decision", subject: "0003" }, { config: { repository: "someone/else" } });
  await s.save(92, { kind: "decision", subject: "0003" }, { config: { workspacePath: "elsewhere" } });
  assert.deepEqual(await s.ask(), ok());
  assert.equal(s.state.asked.length, 0);
  for (let n = 1; n <= PROPOSAL_CHECK_LIMIT + 1; n++) await s.save(n, { kind: "decision", subject: "0003" });
  const result = await s.ask();
  assert.ok(result.kind === "ok" && !result.complete);
  assert.equal(s.state.asked.length, PROPOSAL_CHECK_LIMIT);
  assert.equal(result.proposals.at(-1)!.number, 2);
});

test("settings that change while a status is read make the answer unavailable", async (t) => {
  const s = await setup(t);
  await s.save(41, { kind: "decision", subject: "0003" });
  await s.host.call("etat-major.planning.get");
  s.state.during = () => { s.host.state.values = null; };
  assert.deepEqual(await s.host.call("etat-major.proposals.pending"), { kind: "unavailable" });
});

test("a record edit stays listed when the export no longer holds the record, because the row opens the pull request", async (t) => {
  const s = await setup(t);
  await s.save(41, { kind: "task", subject: `${project}/4040`, fields: ["acceptance"] });
  const result = await s.ask();
  assert.ok(result.kind === "ok" && result.proposals.length === 1);
});

test("the answer names the repository only for entries that open their pull request, and stays closed", () => {
  const entry = { kind: "decision", subject: "0003", number: 1, state: "open" };
  const parse = (p: object, extra: object = {}) => ProposalsResult.safeParse({ kind: "ok", complete: true, proposals: [p], repository: config.repository, ...extra }).success;
  assert.ok(parse(entry));
  for (const bad of [{ ...entry, url: "https://github.com/a/b/pull/1" }, { ...entry, subject: "../../etc" }, { ...entry, subject: `${project}/0003` }, { ...entry, reviewer: "R" }, { ...entry, fields: ["acceptance"] },
    { kind: "task", subject: taskRow.id, number: 1, state: "open" }, { kind: "task", subject: taskRow.id, fields: ["status"], number: 1, state: "open" }, { ...entry, kind: "release" }]) assert.ok(!parse(bad), JSON.stringify(bad));
  assert.ok(!parse(entry, { repository: "evil.example/a/b" }));
});

// The status check must accept exactly the branch each publisher makes.
const hex = (c: string) => c.repeat(40);
const blob = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");
async function publishedBranch(publish: (send: typeof fetch) => Promise<{ ok: boolean }>, at?: string, contents = "") {
  let ref = "";
  const send = (async (url: string, input: { method: string; body?: string }) => {
    const path = new URL(String(url)).pathname.replace("/repos/example/project", "");
    if (input.method === "POST") {
      const body = JSON.parse(input.body!);
      if (path === "/git/refs") { ref = body.ref.slice("refs/heads/".length); return Response.json({ object: { sha: head } }); }
      if (path === "/pulls") return Response.json({ number: 41, head: { sha: head, repo: { full_name: config.repository } }, base: { ref: "main" } });
      return Response.json({ sha: head });
    }
    if (path === "") return Response.json({ default_branch: "main" });
    if (path === "/git/ref/heads/main") return Response.json({ object: { sha: hex("a") } });
    if (path.startsWith("/git/commits/")) return Response.json({ tree: { sha: hex("b") }, parents: [] });
    if (path.startsWith("/git/trees/")) return Response.json({ truncated: false, tree: at ? [{ path: `pilot/${at}`, type: "blob", mode: "100644", sha: blob(contents) }] : [] });
    if (path === "/pulls") return Response.json([]);
    return Response.json({}, { status: 404 });
  }) as unknown as typeof fetch;
  assert.equal((await publish(send)).ok, true);
  return ref;
}

test("each kind's status is read from its own branch only; anything else, or a failed request, is unavailable", async () => {
  const change = (path: string) => ({ path, original: "a\n", proposed: "b\n", patch: "" });
  const file = [{ path: "x/new.md", content: "new\n" }];
  const cases: [FollowedProposal, string][] = [
    [{ kind: "decision", subject: "0003" }, await publishedBranch((send) => createGitHubDecisionDraft(config, file, "0003", send))],
    [{ kind: "source-review", subject: "0007" }, await publishedBranch((send) => createGitHubResearchReviewDraft(config, "0007", change(researchPath), send), researchPath, "a\n")],
    [{ kind: "brainstorm", subject: "0008" }, await publishedBranch((send) => createGitHubResearchDraft(config, file, "0008", send))],
    [{ kind: "task", subject: "p/0012", fields: ["acceptance"] }, await publishedBranch((send) => createGitHubRecordDraft(config, { kind: "task", record: "p/0012", fields: ["acceptance"] }, change(taskPath), send), taskPath, "a\n")],
    [{ kind: "feature", subject: "p/0012", fields: ["acceptance"] }, await publishedBranch((send) => createGitHubRecordDraft(config, { kind: "feature", record: "p/0012", fields: ["acceptance"] }, change(featurePath), send), featurePath, "a\n")],
  ];
  const calls: string[] = [];
  const pull = (ref: string, extra: object = {}) => (async (url: string, input: { method: string }) => {
    calls.push(`${input.method} ${url}`);
    return Response.json({ number: 41, state: "open", draft: false, merged: false, head: { sha: head, ref, repo: { full_name: config.repository } }, base: { ref: "main" }, ...extra });
  }) as unknown as typeof fetch;
  for (const [proposal] of cases) for (const [other, ref] of cases) {
    const actual = await getGitHubProposalStatus(config, 41, proposal, head, pull(ref));
    assert.equal(actual.state, other === proposal ? "open" : "unavailable", `${proposal.kind} on ${ref}`);
  }
  assert.ok(calls.every((c) => c === "GET https://api.github.com/repos/example/project/pulls/41"));
  const [proposal, ref] = cases[0]!;
  assert.equal((await getGitHubProposalStatus(config, 41, proposal, head, pull(ref, { draft: true }))).state, "draft");
  assert.equal((await getGitHubProposalStatus(config, 41, proposal, head, pull(ref, { merged: true, state: "closed" }))).state, "merged");
  assert.equal((await getGitHubProposalStatus(config, 41, proposal, head, pull(ref, { state: "closed" }))).state, "closed");
  for (const broken of [async () => Response.json({}, { status: 404 }), async () => { throw new Error("offline"); }, pull(ref, { merged: "yes" })]) {
    assert.equal((await getGitHubProposalStatus(config, 41, proposal, head, broken as unknown as typeof fetch)).state, "unavailable");
  }
});
