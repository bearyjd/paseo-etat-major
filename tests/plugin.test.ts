import { VERSION } from "../shared/version.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner, type ExportResult, type Runner } from "../server/runner.ts";
import { createPlugin } from "../server/plugin.ts";
import { SettingsSchema } from "../server/settings.ts";
import { readUnderstandRecording } from "../server/understand-recording.ts";
import { MAX_INPUT_BYTES } from "../server/validate-input.ts";
import { PlanningResult } from "../shared/contracts.ts";
import { EXE, WS, goodEntries, harness, okScript, type Script } from "./runner-harness.ts";
import { fakeServer } from "./fake-server.ts";

// These tests drive planning only.
const unused = (): Promise<never> => Promise.reject(new Error("operation not expected"));

const GOOD = { executable: EXE, workspace: WS, project: "harbor" };
const setup = (values: unknown = GOOD, script: Script = okScript, logs: unknown[] = []) => {
  const h = harness(script);
  let n = 0;
  const runner = createRunner({ ...h.deps, now: () => new Date(Date.UTC(2026, 10, 25, 10, 0, n++)), log: (e) => void logs.push(e) });
  const s = fakeServer(values);
  const cleanup = createPlugin(s.ctx as never, runner);
  return { ...s, h, cleanup, logs };
};
const execCount = (h: ReturnType<typeof harness>) => h.calls.length;

test("registers host settings v1 and the expected RPC handlers", () => {
  const s = setup();
  assert.deepEqual([...s.handlers.keys()].sort(), [
    "etat-major.advice.check",
    "etat-major.advice.create-draft",
    "etat-major.advice.prepare",
    "etat-major.advice.prompt",
    "etat-major.decision.create-draft",
    "etat-major.decision.prepare",
    "etat-major.discover.check",
    "etat-major.discover.get",
    "etat-major.discover.refresh",
    "etat-major.milestone.create-draft",
    "etat-major.milestone.prepare-editor",
    "etat-major.milestone.prepare-move",
    "etat-major.milestone.status",
    "etat-major.planning.changes",
    "etat-major.planning.get",
    "etat-major.planning.refresh",
    "etat-major.projects.list",
    "etat-major.proposals.pending",
    "etat-major.publishing.status",
    "etat-major.record.create-draft",
    "etat-major.record.prepare-change",
    "etat-major.research-brief.generate",
    "etat-major.research.create-draft",
    "etat-major.research.import-preview",
    "etat-major.research.review-create-draft",
    "etat-major.research.review-prepare",
    "etat-major.review.create-draft",
    "etat-major.review.details",
    "etat-major.review.prepare",
    "etat-major.review.prepare-editor",
    "etat-major.review.status",
    "etat-major.roadmap.preview",
    "etat-major.status.get",
    "etat-major.task.context-pack",
  ]);
  const def = s.definition()!;
  assert.equal(def.scope, "host");
  assert.equal(def.version, 1);
});

test("NOT_CONFIGURED when settings are unset or invalid, and nothing is spawned", async () => {
  for (const values of [{}, { executable: EXE }, { executable: "rel/etat-major", workspace: WS, project: "harbor" }]) {
    const s = setup(values);
    assert.deepEqual(await s.call("etat-major.planning.get"), { ok: false, code: "NOT_CONFIGURED" });
    assert.deepEqual(await s.call("etat-major.planning.refresh"), { ok: false, code: "NOT_CONFIGURED" });
    const st = await s.call("etat-major.status.get");
    assert.deepEqual(st, { version: VERSION, configured: false, lastError: "NOT_CONFIGURED" });
    assert.equal(execCount(s.h), 0);
  }
});

test("get exports once, then serves the cache with the same exportedAt", async () => {
  const s = setup();
  const a = await s.call("etat-major.planning.get");
  assert.equal(a.ok, true);
  assert.equal(a.exportedAt, "2026-11-25T10:00:00.000Z");
  const calls = execCount(s.h);
  assert.ok(calls > 0);
  const b = await s.call("etat-major.planning.get");
  assert.deepEqual(b, a);
  assert.equal(execCount(s.h), calls);
  assert.deepEqual(await s.call("etat-major.status.get"), { version: VERSION, configured: true, lastError: null });
});

test("refresh re-runs only when called explicitly", async () => {
  const s = setup();
  const a = await s.call("etat-major.planning.get");
  const before = execCount(s.h);
  const r = await s.call("etat-major.planning.refresh");
  assert.equal(r.ok, true);
  assert.ok(execCount(s.h) > before);
  assert.notEqual(r.exportedAt, a.exportedAt);
  const after = execCount(s.h);
  const g = await s.call("etat-major.planning.get");
  assert.equal(g.exportedAt, r.exportedAt);
  assert.equal(execCount(s.h), after);
});

test("a settings change is a new cache key and triggers an export", async () => {
  const s = setup();
  await s.call("etat-major.planning.get");
  const before = execCount(s.h);
  s.state.values = { ...GOOD, project: "other" };
  await s.call("etat-major.planning.get");
  assert.ok(execCount(s.h) > before);
});

test("runner error codes map to UI-safe states, are cached, and refresh retries", async () => {
  const s = setup(GOOD, (c) => ({ stdout: c.args[0] === "--version" ? "etat-major 0.1.3\n" : "not json" }));
  assert.deepEqual(await s.call("etat-major.planning.get"), { ok: false, code: "BAD_JSON" });
  assert.equal((await s.call("etat-major.status.get")).lastError, "BAD_JSON");
  const n = execCount(s.h);
  await s.call("etat-major.planning.get");
  assert.equal(execCount(s.h), n);
  await s.call("etat-major.planning.refresh");
  assert.ok(execCount(s.h) > n);
});

test("refresh is rate limited: 20 rapid refreshes start at most one export, then it re-exports after the interval", async () => {
  let exports = 0;
  const runner: Runner = { generateProjectBrief: unused, taskContext: async () => ({ ok: false, code: "unavailable" }), proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: unused, exportPlanning: async () => (exports++, { ok: false, code: "BAD_JSON" }) };
  let t = 1_000_000;
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner, () => t);
  await s.call("etat-major.planning.get");
  assert.equal(exports, 1);
  for (let i = 0; i < 20; i++) await s.call("etat-major.planning.refresh");
  assert.equal(exports, 2, "first refresh exports; the other 19 serve the cache");
  t += 5_000;
  await s.call("etat-major.planning.refresh");
  assert.equal(exports, 3);
});

test("a thrown runner failure becomes EXPORT_FAILED", async () => {
  const runner: Runner = { generateProjectBrief: unused, taskContext: async () => ({ ok: false, code: "unavailable" }), proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: unused, exportPlanning: () => Promise.reject(new Error(`boom ${EXE}`)) };
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner);
  assert.deepEqual(await s.call("etat-major.planning.get"), { ok: false, code: "EXPORT_FAILED" });
});

test("cleanup clears the cache and drops results of exports still in flight", async () => {
  const s = setup();
  await s.call("etat-major.planning.get");
  const before = execCount(s.h);
  s.cleanup();
  assert.deepEqual(await s.call("etat-major.planning.get"), { ok: false, code: "EXPORT_FAILED" });
  assert.equal(execCount(s.h), before, "a get after cleanup starts no export");

  let release: (r: ExportResult) => void = () => {};
  let runs = 0;
  const runner: Runner = { generateProjectBrief: unused, taskContext: async () => ({ ok: false, code: "unavailable" }), proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: unused, exportPlanning: () => (runs++, new Promise<ExportResult>((res) => (release = res))) };
  const t = fakeServer(GOOD);
  const cleanup = createPlugin(t.ctx as never, runner);
  const pending = t.call("etat-major.planning.get");
  await new Promise((r) => setImmediate(r));
  cleanup();
  release({ ok: false, code: "TIMEOUT" });
  await pending;
  await t.call("etat-major.planning.get");
  assert.equal(runs, 1); // closed: no new export is started
});

test("the cache holds a single entry: A, B, A exports three times", async () => {
  let exports = 0;
  const runner: Runner = { generateProjectBrief: unused, taskContext: async () => ({ ok: false, code: "unavailable" }), proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: unused, exportPlanning: async () => (exports++, { ok: false, code: "BAD_JSON" }) };
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner);
  await s.call("etat-major.planning.get");
  s.state.values = { ...GOOD, project: "other" };
  await s.call("etat-major.planning.get");
  s.state.values = GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports, 3);
  await s.call("etat-major.planning.get");
  assert.equal(exports, 3, "same key again is cached");
});

test("a late result for old settings does not overwrite lastError", async () => {
  const releases: Array<(r: ExportResult) => void> = [];
  const runner: Runner = { generateProjectBrief: unused, taskContext: async () => ({ ok: false, code: "unavailable" }), proposeMilestone: async () => ({ ok: false, code: "failed" }), previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }), exportDiscover: unused, exportPlanning: () => new Promise<ExportResult>((res) => releases.push(res)) };
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, runner);
  const slowA = s.call("etat-major.planning.get");
  await new Promise((r) => setImmediate(r));
  s.state.values = { ...GOOD, project: "other" };
  const fastB = s.call("etat-major.planning.get");
  await new Promise((r) => setImmediate(r));
  releases[1]!({ ok: false, code: "BAD_JSON" });
  await fastB;
  releases[0]!({ ok: false, code: "TIMEOUT" });
  await slowA;
  assert.equal((await s.call("etat-major.status.get")).lastError, "BAD_JSON");
});

test("settings schema rejects relative paths, traversal and bad project ids without echoing values", () => {
  assert.ok(SettingsSchema.safeParse(GOOD).success);
  assert.ok(SettingsSchema.safeParse({}).success);
  const bad: unknown[] = [
    { executable: "bin/etat-major" },
    { executable: "/opt/../etc/etat-major" },
    { workspace: "relative/ws" },
    { workspace: "" },
    { project: "../x" },
    { project: "Harbor" },
    { project: "" },
    { project: "a".repeat(65) },
    { executable: 5 },
  ];
  for (const v of bad) {
    const r = SettingsSchema.safeParse(v);
    assert.equal(r.success, false, JSON.stringify(v));
  }
  const r = SettingsSchema.safeParse({ workspace: "secret-relative-value" });
  assert.ok(!r.success && !JSON.stringify(r.error.issues).includes("secret-relative-value"));
});

test("no setting value is logged raw", async () => {
  const logs: unknown[] = [];
  const s = setup(GOOD, (c) => (c.args[0] === "--version" ? { stdout: "etat-major 0.1.3\n" } : { code: 2, stderr: `error: cannot open ${WS}/x for ${EXE}\n` }), logs);
  assert.deepEqual(await s.call("etat-major.planning.get"), { ok: false, code: "EXPORT_FAILED" });
  assert.ok(logs.length > 0);
  const text = JSON.stringify(logs);
  for (const secret of [EXE, WS, "harbor"]) assert.ok(!text.includes(secret), `log leaked ${secret}`);
});

test("settings paths accept 4096 characters and reject 4097, for executable and workspace", () => {
  const exe = (n: number) => "/" + "a".repeat(n - "/etat-major".length - 1) + "/etat-major";
  const ws = (n: number) => "/" + "a".repeat(n - 1);
  assert.equal(exe(4096).length, 4096);
  assert.ok(SettingsSchema.safeParse({ executable: exe(4096) }).success);
  assert.equal(SettingsSchema.safeParse({ executable: exe(4097) }).success, false);
  assert.ok(SettingsSchema.safeParse({ workspace: ws(4096) }).success);
  assert.equal(SettingsSchema.safeParse({ workspace: ws(4097) }).success, false);
});

test("changing only the prs file re-exports with the new argv; an empty value equals unset", async () => {
  const entries = { ...goodEntries(), "/srv/rec/prs.json": { kind: "file" as const } };
  const h = harness(okScript, entries);
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, createRunner(h.deps));
  const exports = () => h.calls.filter((c) => c.args[0] === "export");
  await s.call("etat-major.planning.get");
  s.state.values = { ...GOOD, prs: "" } as typeof GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 1, "empty prs is the same cache key as unset");
  s.state.values = { ...GOOD, prs: "/srv/rec/prs.json" } as typeof GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 2);
  assert.equal(exports()[1]!.args.at(-1), "--prs=/srv/rec/prs.json");
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 2, "same key again is cached");
  s.state.values = GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 3);
  assert.equal(exports()[2]!.args.some((a) => a.startsWith("--prs")), false);
});

for (const key of ["prs", "releases", "repository", "understand"] as const) test(`${key} setting: optional, empty allowed, same length and cleanliness rules as other paths`, () => {
  const path = (n: number) => "/" + "a".repeat(n - 1);
  for (const v of [undefined, "", "/srv/rec/in.json", path(4096)]) {
    const r = SettingsSchema.safeParse({ ...GOOD, [key]: v });
    assert.ok(r.success && r.data[key] === v, String(v).slice(0, 40));
  }
  for (const v of ["rec/in.json", "/srv/../in.json", "/a\0b", " ", path(4097), 5]) {
    assert.equal(SettingsSchema.safeParse({ [key]: v }).success, false, String(v).slice(0, 40));
  }
  const r = SettingsSchema.safeParse({ [key]: "secret-relative-value" });
  assert.ok(!r.success && !JSON.stringify(r.error.issues).includes("secret-relative-value"));
});

test("Planning reads a configured project recording and refresh rechecks it without affecting the board", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "paseo-understand-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "understand.json");
  const s = setup({ ...GOOD, understand: path });
  const missing = await s.call("etat-major.planning.get");
  assert.equal(missing.ok, true);
  assert.deepEqual(missing.architectureEvidence, { status: "missing" });

  const serialized = await readFile(new URL("../fixtures/exports/pilot-understand.json", import.meta.url), "utf8");
  const recording = JSON.parse(serialized);
  await writeFile(path, serialized);
  assert.deepEqual(await readUnderstandRecording(path, GOOD.project), { status: "project-mismatch" });
  await writeFile(path, JSON.stringify({ ...recording, project: GOOD.project, files: ["unprojected value"] }));
  assert.deepEqual(await s.call("etat-major.planning.get"), missing);
  const refreshed = PlanningResult.parse(await s.call("etat-major.planning.refresh"));
  assert.ok(refreshed.ok && refreshed.architectureEvidence?.status === "recorded");
  assert.equal(refreshed.architectureEvidence.data.artifacts[0].digest, recording.artifacts[0].digest);
  assert.ok(!JSON.stringify(refreshed).includes("unprojected value"));

  const link = join(dir, "symlink.json");
  await symlink(path, link);
  assert.deepEqual(await readUnderstandRecording(link, GOOD.project), { status: "invalid" });
  await truncate(path, MAX_INPUT_BYTES + 1);
  assert.deepEqual(await readUnderstandRecording(path, GOOD.project), { status: "invalid" });
  await writeFile(path, "bad JSON");
  assert.deepEqual(await readUnderstandRecording(path, GOOD.project), { status: "invalid" });
});

test("changing only the releases file re-exports; the same path as prs is a different key", async () => {
  const file = "/srv/rec/releases.json";
  const h = harness(okScript, { ...goodEntries(), [file]: { kind: "file" as const } });
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, createRunner(h.deps));
  const exports = () => h.calls.filter((c) => c.args[0] === "export");
  await s.call("etat-major.planning.get");
  s.state.values = { ...GOOD, releases: "" } as typeof GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 1, "empty releases is the same cache key as unset");
  s.state.values = { ...GOOD, releases: file } as typeof GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 2);
  assert.equal(exports()[1]!.args.at(-1), `--releases=${file}`);
  s.state.values = { ...GOOD, prs: file } as typeof GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 3);
  assert.equal(exports()[2]!.args.at(-1), `--prs=${file}`);
});

test("changing only the repository folder re-exports, and a project without one passes no flag", async () => {
  const dir = "/srv/clone";
  const h = harness(okScript, { ...goodEntries(), [dir]: { kind: "dir" as const } });
  const s = fakeServer(GOOD);
  createPlugin(s.ctx as never, createRunner(h.deps));
  const exports = () => h.calls.filter((c) => c.args[0] === "export");
  await s.call("etat-major.planning.get");
  s.state.values = { ...GOOD, repository: "" } as typeof GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 1, "empty is the same cache key as unset");
  assert.equal(exports()[0]!.args.some((a) => a.startsWith("--repo")), false);
  s.state.values = { ...GOOD, repository: dir } as typeof GOOD;
  await s.call("etat-major.planning.get");
  assert.equal(exports().length, 2);
  assert.equal(exports()[1]!.args.at(-1), `--repo=${dir}`);
});

test("milestone moves are unavailable until settings are complete and never spawn an export", async () => {
  const s = setup({});
  assert.deepEqual(await s.call("etat-major.milestone.prepare-move", { milestone: "harbor/m1", horizon: "next" }), { ok: false, code: "unavailable" });
  assert.equal(execCount(s.h), 0);
});

test("a milestone move for an id the export does not list is refused as changed", async () => {
  const s = setup();
  assert.deepEqual(await s.call("etat-major.milestone.prepare-move", { milestone: "harbor/m9", horizon: "next" }), { ok: false, code: "milestone-changed" });
});

test("the project list reads Paseo's projects on the daemon and survives Paseo not answering", async () => {
  const s = fakeServer({ workspace: "/srv/records", project: "harbor" });
  createPlugin(s.ctx as never, {} as never);
  const paseo = { projects: { list: async () => ({ projects: [{ projectRootPath: "/does/not/exist", projectDisplayName: "Gone" }] }) } };
  const listed = await s.call("etat-major.projects.list", {}, { paseo });
  assert.deepEqual(listed, { ok: true, paseoUnavailable: false, choices: [{ project: "harbor", workspace: "/srv/records", name: "harbor", root: null }] });
  const down = await s.call("etat-major.projects.list", {}, { paseo: { projects: { list: async () => { throw new Error("no"); } } } });
  assert.equal(down.paseoUnavailable, true);
});

test("after a switch the new project's export waits for the old one instead of being refused as busy", async () => {
  const s = fakeServer({ executable: "/bin/em", workspace: "/a", project: "harbor" });
  const started: string[] = [];
  let finish!: () => void;
  let held = false;
  const runner = {
    // One export at a time, like the real runner.
    exportPlanning: ({ project }: { project: string }) => {
      if (held) return Promise.resolve({ ok: false, code: "BUSY" });
      started.push(project);
      if (project !== "harbor") return Promise.resolve({ ok: false, code: "TIMEOUT" });
      held = true;
      return new Promise((resolve) => { finish = () => { held = false; resolve({ ok: false, code: "BAD_JSON" }); }; });
    },
  };
  createPlugin(s.ctx as never, runner as never);
  const old = s.call("etat-major.planning.get");
  await new Promise((r) => setImmediate(r));
  s.state.values = { executable: "/bin/em", workspace: "/b", project: "quay" };
  const next = s.call("etat-major.planning.get");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ["harbor"]);
  finish();
  assert.equal((await next).code, "TIMEOUT");
  await old;
  assert.deepEqual(started, ["harbor", "quay"]);
});
