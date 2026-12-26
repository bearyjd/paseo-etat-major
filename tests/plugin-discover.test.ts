import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRunner, type ExportResult, type Runner } from "../server/runner.ts";
import { createPlugin } from "../server/plugin.ts";
import { PlanningResult, DiscoverResult, discoverGet, discoverRefresh } from "../shared/contracts.ts";
import { EXE, FIXTURE, WS, goodEntries, harness, type Script } from "./runner-harness.ts";
import { fakeServer } from "./fake-server.ts";

const DISCOVER = readFileSync(new URL("../fixtures/exports/harbor-discover.json", import.meta.url), "utf8");
const GOOD = { executable: EXE, workspace: WS, project: "harbor" };
const GET = "etat-major.discover.get";
const REFRESH = "etat-major.discover.refresh";
const CHECK = "etat-major.discover.check";
const both: Script = (c) => ({ stdout: c.args[0] === "--version" ? "etat-major 0.1.0\n" : c.args[1] === "discover" ? DISCOVER : FIXTURE });
const setup = (values: unknown = GOOD, script: Script = both, now?: () => number, entries = goodEntries()) => {
  const h = harness(script, entries);
  const s = fakeServer(values);
  const cleanup = createPlugin(s.ctx as never, createRunner(h.deps), now);
  const exports = (view: string) => h.calls.filter((c) => c.args[1] === view).length;
  return { ...s, h, cleanup, exports };
};

test("discover contracts: names, and results that cannot be confused with planning", async () => {
  assert.equal(discoverGet.name, GET);
  assert.equal(discoverRefresh.name, REFRESH);
  const s = setup();
  const r = await s.call(GET);
  assert.ok(DiscoverResult.safeParse(r).success);
  assert.equal(PlanningResult.safeParse(r).success, false);
  assert.ok(DiscoverResult.safeParse({ ok: false, code: "DISCOVER_UNSUPPORTED" }).success);
});

test("discover get exports once and caches; planning keeps its own cache entry", async () => {
  const s = setup();
  const a = await s.call(GET);
  assert.equal(a.ok, true);
  await s.call("etat-major.planning.get");
  assert.deepEqual(await s.call(GET), a);
  await s.call("etat-major.planning.get");
  assert.equal(s.exports("discover"), 1);
  assert.equal(s.exports("planning"), 1);
});

test("discover NOT_CONFIGURED spawns nothing", async () => {
  const s = setup({});
  assert.deepEqual(await s.call(GET), { ok: false, code: "NOT_CONFIGURED" });
  assert.deepEqual(await s.call(REFRESH), { ok: false, code: "NOT_CONFIGURED" });
  assert.equal(s.h.calls.length, 0);
});

test("discover refresh re-runs, rate limited independently of planning refresh", async () => {
  let t = 1_000_000;
  const s = setup(GOOD, both, () => t);
  await s.call(GET);
  await s.call("etat-major.planning.get");
  await s.call("etat-major.planning.refresh");
  await s.call(REFRESH);
  assert.equal(s.exports("discover"), 2, "a planning refresh does not use up the discover refresh");
  for (let i = 0; i < 20; i++) await s.call(REFRESH);
  assert.equal(s.exports("discover"), 2);
  t += 5_000;
  await s.call(REFRESH);
  assert.equal(s.exports("discover"), 3);
});

test("discover check always runs a new export, inside the refresh window too, and replaces the cached one", async () => {
  let title = "first";
  const s = setup(GOOD, (c) => (c.args[1] === "discover" ? { stdout: JSON.stringify({ ...JSON.parse(DISCOVER), research: [{ ...JSON.parse(DISCOVER).research[0], title }] }) } : both(c)), () => 1_000_000);
  const titleOf = (r: unknown) => (r as { data: { research: { title: string }[] } }).data.research[0]!.title;
  await s.call(REFRESH);
  title = "second";
  assert.equal(titleOf(await s.call(REFRESH)), "first", "a refresh inside the window is the cached export");
  assert.equal(titleOf(await s.call(CHECK)), "second");
  assert.equal(titleOf(await s.call(GET)), "second");
  title = "third";
  assert.equal(titleOf(await s.call(CHECK)), "third");
  assert.equal(s.exports("discover"), 3);
});

test("discover check does not join an export that was already running", async () => {
  const waiting: Array<() => void> = [];
  let runs = 0;
  let status = "reviewed";
  let running: Promise<ExportResult<never>> | null = null;
  const base = createRunner(harness(both, goodEntries()).deps);
  // Like the real runner: a second call joins the export in progress, which read the records when it started.
  const runner: Runner = { ...base, exportDiscover: () => (running ??= (() => {
    runs += 1;
    const read = status;
    return new Promise<void>((done) => waiting.push(done)).then(() => { running = null; return { ok: true, data: { read }, exportedAt: "", version: "" } as never; });
  })()) };
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner);
  const tick = () => new Promise((r) => setImmediate(r));
  const earlier = s.call(GET);
  await tick();
  status = "unreviewed";
  const check = s.call(CHECK);
  await tick();
  assert.equal(runs, 1);
  waiting[0]!();
  await earlier;
  await tick();
  assert.equal(runs, 2);
  waiting[1]!();
  assert.deepEqual((await check).data, { read: "unreviewed" });
});

test("the discover cache ignores prs and releases but follows executable, workspace and project", async () => {
  const exe2 = "/opt/venv2/bin/etat-major";
  const ws2 = "/srv/ws2";
  const s = setup(GOOD, both, undefined, { ...goodEntries(), [exe2]: { kind: "file", mode: 0o755, mtimeMs: 8 }, [ws2]: { kind: "dir" } });
  await s.call(GET);
  s.state.values = { ...GOOD, prs: "/srv/rec/prs.json", releases: "/missing" };
  assert.equal((await s.call(GET)).ok, true);
  assert.equal(s.exports("discover"), 1);
  // Each step changes one setting and keeps the earlier changes.
  const steps = [{ project: "other" }, { workspace: ws2 }, { executable: exe2 }];
  let values = GOOD;
  for (const [i, change] of steps.entries()) {
    values = { ...values, ...change };
    s.state.values = values;
    assert.equal((await s.call(GET)).ok, true, JSON.stringify(change));
    assert.equal(s.exports("discover"), i + 2, JSON.stringify(change));
  }
});

test("an older exporter shows up as DISCOVER_UNSUPPORTED in the result and the status", async () => {
  const s = setup(GOOD, (c) =>
    c.args[0] === "--version" ? { stdout: "etat-major 0.1.0\n" } : { code: 2, stderr: "usage: x\netat-major export: error: argument action: invalid choice: 'discover' (choose from 'planning')\n" });
  assert.deepEqual(await s.call(GET), { ok: false, code: "DISCOVER_UNSUPPORTED" });
  assert.equal((await s.call("etat-major.status.get")).lastError, "DISCOVER_UNSUPPORTED");
});

test("BUSY is not cached for discover", async () => {
  let runs = 0;
  const runner: Runner = {
    exportPlanning: async () => ({ ok: false, code: "BAD_JSON" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: async () => (runs++, { ok: false, code: "BUSY" }),
  };
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner);
  await s.call(GET);
  await s.call(GET);
  assert.equal(runs, 2);
});

test("a refresh answered BUSY does not use up the refresh window", async () => {
  let t = 1_000_000;
  let runs = 0;
  const runner: Runner = {
    exportPlanning: async () => ({ ok: false, code: "BAD_JSON" }),
    // The second run meets another export in progress; the others finish (with a cacheable result).
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: async () => ({ ok: false, code: ++runs === 2 ? "BUSY" : "TIMEOUT" }),
  };
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner, () => t);
  await s.call(GET);
  assert.deepEqual(await s.call(REFRESH), { ok: false, code: "BUSY" });
  t += 1_000;
  assert.deepEqual(await s.call(REFRESH), { ok: false, code: "TIMEOUT" });
  assert.equal(runs, 3, "the retry ran the export instead of serving the cache");
  await s.call(REFRESH);
  assert.equal(runs, 3, "a finished refresh still starts the window");
});

test("a thrown discover failure becomes EXPORT_FAILED", async () => {
  const runner: Runner = {
    exportPlanning: async () => ({ ok: false, code: "BAD_JSON" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: () => Promise.reject(new Error(`boom ${EXE}`)),
  };
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner);
  assert.deepEqual(await s.call(GET), { ok: false, code: "EXPORT_FAILED" });
});

test("cleanup clears the discover cache and drops a result still in flight", async () => {
  let release: (r: ExportResult<never>) => void = () => {};
  let runs = 0;
  const runner: Runner = {
    exportPlanning: async () => ({ ok: false, code: "BAD_JSON" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: () => (runs++, new Promise<ExportResult<never>>((res) => (release = res))),
  };
  const s = fakeServer(GOOD);
  const cleanup = createPlugin(s.ctx as never, runner);
  const pending = s.call(GET);
  await new Promise((r) => setImmediate(r));
  cleanup();
  release({ ok: false, code: "TIMEOUT" });
  await pending;
  assert.deepEqual(await s.call(GET), { ok: false, code: "EXPORT_FAILED" });
  assert.equal(runs, 1);

  const cached = setup();
  await cached.call(GET);
  cached.cleanup();
  assert.deepEqual(await cached.call(GET), { ok: false, code: "EXPORT_FAILED" });
});

test("a Planning refresh makes the next Discover load read the records again; one served from the cache does not", async () => {
  let t = 1_000_000;
  let runs = 0;
  let exportsAt = 0;
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: {}, exportedAt: String(++exportsAt), version: "0.8.0" }),
    exportDiscover: async () => (runs++, { ok: true, data: {}, exportedAt: "x", version: "0.8.0" }),
  } as never, () => t);
  await s.call("etat-major.planning.get");
  await s.call(GET);
  await s.call("etat-major.planning.refresh");
  await s.call(GET);
  assert.equal(runs, 2);
  t += 1_000;
  await s.call("etat-major.planning.refresh");
  await s.call(GET);
  assert.equal(runs, 2, "refreshed again too soon: nothing ran, nothing is dropped");
});
