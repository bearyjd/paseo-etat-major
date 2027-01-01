import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createPlugin, PROPOSAL_FAILED_TTL_MS, PROPOSAL_TTL_MS } from "../server/plugin.ts";
import { createMilestoneLinkStore, createReviewLinkStore } from "../server/review-links.ts";
import { PROPOSAL_CHECK_LIMIT, ProposalsResult } from "../shared/contracts.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

const NAME = "etat-major.proposals.pending";
const config = { repository: "example/project", token: "github_pat_secret_value", workspacePath: "pilot" };
const head = "d".repeat(40);
type State = "draft" | "open" | "merged" | "closed" | "unavailable";

// A pilot export with `extra` more tasks, so there are enough records for more links than one call may check.
async function setup(t: { after: (callback: () => Promise<void>) => void }, extra = 0, foreign = false) {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-proposals-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(new URL("../fixtures/milestone-workspace/", import.meta.url), directory, { recursive: true });
  await cp(new URL("../fixtures/task-workspace/", import.meta.url), directory, { recursive: true });
  const base = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const project = base.project;
  const tasks = [...base.tasks, ...Array.from({ length: extra }, (_, i) => ({ ...base.tasks[0]!, id: `${project}/9${String(i).padStart(3, "0")}` }))];
  // `foreign` puts a task and a milestone of another project into the export, so that the project check on a link
  // is tested on its own and not only through the record lookup.
  const other = foreign ? { tasks: [...tasks, { ...base.tasks[0]!, id: "other-project/0012" }], roadmap: base.roadmap ? { ...base.roadmap, milestones: [...base.roadmap.milestones, { ...base.roadmap.milestones[0]!, id: "other-project/m1" }] } : base.roadmap } : { tasks, roadmap: base.roadmap };
  const source = { ...base, ...other };
  const host = fakeServer({ executable: "/test/etat-major", workspace: directory, project });
  const reviews = createReviewLinkStore(join(directory, "review-links"));
  const milestones = createMilestoneLinkStore(join(directory, "milestone-links"));
  const state = { configured: true, clock: Date.UTC(2026, 11, 6, 12), exports: 0, states: new Map<number, State>(), asked: [] as [string, number, string][], fail: false, gate: null as null | Promise<void> };
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => { state.exports++; return { ok: true, data: source, exportedAt: "2026-12-06T12:00:00Z", version: "0.3.0" }; },
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }),
    previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }),
  }, () => state.clock, {
    readConfig: configFor(host, () => state.configured ? config : undefined),
    createDraft: async () => ({ ok: true, number: 99, head }),
    createMilestoneDraft: async () => ({ ok: true, number: 21, head }),
    getStatus: async (_c: unknown, number: number, id: string) => {
      if (state.fail) throw new Error("GitHub exploded");
      await state.gate;
      state.asked.push(["review", number, id]);
      return { state: (state.states.get(number) ?? "open") as State, sameProposal: true };
    },
    getMilestoneStatus: async (_c: unknown, number: number, id: string) => {
      state.asked.push(["milestone", number, id]);
      return { state: (state.states.get(number) ?? "open") as State, sameProposal: true };
    },
    links: reviews, milestoneLinks: milestones,
    checkWorkspace: async (_c: unknown, _w: string, merged: unknown[]) => merged.map(() => "in"),
  } as never);
  t.after(async () => stop());
  const review = (n: number, task = `${project}/0012`) => reviews.save(config, { number: n, head, proposal: { task, reviewer: "Reviewer", outcome: "approve" } });
  const milestone = (n: number, id = `${project}/m1`) => milestones.save(config, { number: n, head, proposal: { milestone: id, horizon: "next" } });
  // The client asks after Planning has loaded, which fills the cache this call reads.
  const ask = async () => {
    await host.call("etat-major.planning.get");
    const result = await host.call(NAME);
    ProposalsResult.parse(result);
    return result;
  };
  return { host, directory, project, state, review, milestone, ask, reviews, milestones };
}

test("pending review and milestone proposals are listed newest first with only kind, subject, number and state", async (t) => {
  const s = await setup(t);
  s.state.states.set(21, "draft");
  assert.ok(await s.review(17) && await s.milestone(21));
  const result = await s.ask();
  assert.deepEqual(result, { kind: "ok", complete: true, proposals: [
    { kind: "milestone", subject: `${s.project}/m1`, number: 21, state: "draft" },
    { kind: "review", subject: `${s.project}/0012`, number: 17, state: "open" },
  ] });
  const text = JSON.stringify(result);
  for (const secret of [config.token, s.directory, "github.com", config.repository, "Reviewer", head]) assert.ok(!text.includes(secret), secret);
});

test("closed proposals, and merged ones the workspace has, are not returned, and only the closed one is asked about again", async (t) => {
  const s = await setup(t);
  s.state.states.set(17, "merged");
  s.state.states.set(21, "closed");
  await s.review(17);
  await s.milestone(21);
  assert.deepEqual(await s.ask(), { kind: "ok", complete: true, proposals: [] });
  assert.equal(s.state.asked.length, 2);
  s.state.clock += PROPOSAL_TTL_MS + 1;
  assert.deepEqual(await s.ask(), { kind: "ok", complete: true, proposals: [] });
  assert.deepEqual(s.state.asked.slice(2).map(([kind]) => kind), ["milestone"], "a merge is final; a closed one can be reopened");
});

test("an unavailable PR is reported as unavailable, not dropped, and is asked again soon", async (t) => {
  const s = await setup(t);
  s.state.states.set(17, "unavailable");
  await s.review(17);
  assert.deepEqual(await s.ask(), { kind: "ok", complete: true, proposals: [{ kind: "review", subject: `${s.project}/0012`, number: 17, state: "unavailable" }] });
  await s.ask();
  assert.equal(s.state.asked.length, 1, "not asked again inside the short window");
  s.state.states.set(17, "open");
  s.state.clock += 29_999;
  assert.equal(((await s.ask()) as { proposals: { state: string }[] }).proposals[0]!.state, "unavailable", "30 seconds, not longer or shorter: still the cached answer one millisecond early");
  assert.equal(s.state.asked.length, 1);
  s.state.clock += 2;
  assert.equal(((await s.ask()) as { proposals: { state: string }[] }).proposals[0]!.state, "open");
});

test("when GitHub is not configured nothing is read and GitHub is never asked", async (t) => {
  const s = await setup(t);
  await s.review(17);
  s.state.configured = false;
  assert.deepEqual(await s.ask(), { kind: "not-configured" });
  assert.deepEqual(s.state.asked, []);
});

test("at most 10 checks per call, newest first; the rest make the answer incomplete", async (t) => {
  const s = await setup(t, 12);
  for (let i = 0; i < 12; i++) await s.review(100 + i, `${s.project}/9${String(i).padStart(3, "0")}`);
  const result = await s.ask() as { proposals: { number: number }[]; complete: boolean };
  assert.equal(PROPOSAL_CHECK_LIMIT, 10);
  assert.equal(s.state.asked.length, 10);
  assert.equal(result.proposals.length, 10);
  assert.deepEqual(result.proposals.map((p) => p.number), [111, 110, 109, 108, 107, 106, 105, 104, 103, 102]);
  assert.equal(result.complete, false);
});

test("a PR state is cached for five minutes and a new proposal PR clears the cache", async (t) => {
  // The numbers are written out so that changing a constant in the server cannot change the test with it.
  assert.equal(PROPOSAL_TTL_MS, 300_000);
  assert.equal(PROPOSAL_FAILED_TTL_MS, 30_000);
  const s = await setup(t);
  await s.milestone(21);
  await s.ask();
  await s.ask();
  assert.equal(s.state.asked.length, 1);
  s.state.clock += 299_999;
  await s.ask();
  assert.equal(s.state.asked.length, 1);
  s.state.clock += 2;
  await s.ask();
  assert.equal(s.state.asked.length, 2);
  // Creating a milestone proposal PR drops the cached states.
  const move = { milestone: `${s.project}/m1`, horizon: "next" } as const;
  const prepared = await s.host.call("etat-major.milestone.prepare-move", move);
  assert.ok(prepared.ok && prepared.draft);
  assert.deepEqual(await s.host.call("etat-major.milestone.create-draft", { move, digest: (prepared.draft as { digest: string }).digest }), { ok: true, number: 21, remembered: true });
  await s.ask();
  assert.equal(s.state.asked.length, 3);
});

test("links for records that are gone, other projects, other destinations or forged folders are skipped without error", async (t) => {
  const s = await setup(t);
  await s.review(5, `${s.project}/4040`);
  await s.milestone(6, `${s.project}/m404`);
  await s.review(7, "other-project/0012");
  await s.reviews.save({ ...config, repository: "someone/else" }, { number: 8, head, proposal: { task: `${s.project}/0012`, reviewer: "R", outcome: "approve" } });
  await s.reviews.save({ ...config, workspacePath: "elsewhere" }, { number: 9, head, proposal: { task: `${s.project}/0013`, reviewer: "R", outcome: "approve" } });
  // A copy of a valid record in a folder that is not the one its contents hash to, and a corrupt one.
  const root = join(s.directory, "review-links");
  const forged = join(root, "f".repeat(64));
  await mkdir(forged, { mode: 0o700 });
  await writeFile(join(forged, "10.json"), JSON.stringify({ number: 10, head, proposal: { task: `${s.project}/0012`, reviewer: "R", outcome: "approve" } }), { mode: 0o600 });
  const corrupt = join(root, "e".repeat(64));
  await mkdir(corrupt, { mode: 0o700 });
  await writeFile(join(corrupt, "11.json"), "{not json", { mode: 0o600 });
  assert.deepEqual(await s.ask(), { kind: "ok", complete: true, proposals: [] });
  assert.deepEqual(s.state.asked, []);
});

test("without a cached planning export the call is unavailable and starts no export and no GitHub request", async (t) => {
  const s = await setup(t);
  await s.review(17);
  const result = await s.host.call(NAME);
  assert.deepEqual(result, { kind: "unavailable" });
  assert.equal(s.state.exports, 0);
  assert.deepEqual(s.state.asked, []);
});

test("a GitHub failure makes the whole call unavailable, never an empty list", async (t) => {
  const s = await setup(t);
  await s.review(17);
  s.state.fail = true;
  assert.deepEqual(await s.ask(), { kind: "unavailable" });
});

test("the result schema is closed: any extra field such as a url, path or token is rejected", () => {
  const entry = { kind: "review", subject: "p/0001", number: 1, state: "open" };
  assert.ok(ProposalsResult.safeParse({ kind: "ok", complete: true, proposals: [entry] }).success);
  for (const extra of [{ url: "https://github.com/a/b/pull/1" }, { path: "/home/u/x" }, { token: "t" }, { reviewer: "R" }, { reason: "r" }]) {
    assert.ok(!ProposalsResult.safeParse({ kind: "ok", complete: true, proposals: [{ ...entry, ...extra }] }).success, Object.keys(extra)[0]);
    assert.ok(!ProposalsResult.safeParse({ kind: "ok", complete: true, proposals: [], ...extra }).success);
  }
  assert.ok(!ProposalsResult.safeParse({ kind: "ok", complete: true, proposals: Array.from({ length: 11 }, () => entry) }).success);
  assert.ok(!ProposalsResult.safeParse({ kind: "ok", complete: true, proposals: [{ ...entry, subject: "../../etc/passwd" }] }).success);
});

test("the call is read-only: it writes nothing under the workspace or the link folders", async (t) => {
  const s = await setup(t);
  await s.review(17);
  const list = async (dir: string): Promise<string[]> => (await import("node:fs/promises")).readdir(dir, { recursive: true }).then((x) => x.sort());
  const before = [await list(join(s.directory, "review-links")), await list(s.directory)];
  await s.ask();
  assert.deepEqual([await list(join(s.directory, "review-links")), await list(s.directory)], before);
});

test("two calls at once ask GitHub once per PR", async (t) => {
  const s = await setup(t);
  await s.review(17);
  await s.host.call("etat-major.planning.get");
  let open!: () => void;
  s.state.gate = new Promise<void>((r) => { open = r; });
  const calls = Promise.all([s.host.call(NAME), s.host.call(NAME)]);
  await new Promise((r) => setTimeout(r, 20));
  open();
  const [a, b] = await calls;
  assert.deepEqual(a, b);
  assert.equal(s.state.asked.length, 1);
});

test("a new review proposal PR clears the cache, so the next call asks GitHub again", async (t) => {
  const s = await setup(t);
  await s.review(17, `${s.project}/0013`);
  await s.ask();
  await s.ask();
  assert.equal(s.state.asked.length, 1, "cached");
  const input = { task: `${s.project}/0012`, reviewer: "Reviewer", outcome: "approve" } as const;
  const prepared = await s.host.call("etat-major.review.prepare", input);
  assert.ok(prepared.ok && prepared.draft);
  const made = await s.host.call("etat-major.review.create-draft", { review: input, digest: (prepared.draft as { digest: string }).digest });
  assert.deepEqual(made, { ok: true, number: 99, remembered: true });
  const result = await s.ask() as { proposals: { number: number }[] };
  assert.deepEqual(result.proposals.map((p) => p.number), [99, 17]);
  assert.equal(s.state.asked.length, 3, "both PRs were read again, not served from the cache");
});

test("a link for another project is skipped even when the export holds a record with that id", async (t) => {
  const s = await setup(t, 0, true);
  await s.review(7, "other-project/0012");
  await s.milestone(8, "other-project/m1");
  assert.deepEqual(await s.ask(), { kind: "ok", complete: true, proposals: [] });
  assert.deepEqual(s.state.asked, []);
  await s.review(9);
  assert.equal(((await s.ask()) as { proposals: unknown[] }).proposals.length, 1, "the same export still lists this project's own link");
});
