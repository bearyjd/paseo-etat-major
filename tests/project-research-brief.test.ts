import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectBriefGenerate } from "../shared/contracts.ts";
import { PROJECT_BRIEF_KINDS, PROJECT_BRIEF_LIMIT } from "../shared/project-brief.ts";
import { readProjectBrief } from "../server/project-brief-file.ts";
import { createRunner } from "../server/runner.ts";
import { createPlugin } from "../server/plugin.ts";
import { fakeServer } from "./fake-server.ts";
import { SETTINGS, WS, harness } from "./runner-harness.ts";

const RPC = "etat-major.research-brief.generate";
const brief = "# Project competitor research and roadmap brief\n\nProject: harbor\n\nCompare related products.\n";

test("project brief uses the fixed CLI command and reads only the private output path", async () => {
  const h = harness((call) => ({ stdout: call.args[0] === "--version" ? "etat-major 0.5.1\n" : "" }));
  const reads: string[] = [];
  const runner = createRunner({ ...h.deps, readBrief: async (path) => (reads.push(path), { ok: true, data: brief }) });
  const result = await runner.generateProjectBrief({ ...SETTINGS, prs: "/ignored-prs.json" });
  assert(result.ok);
  assert.equal(result.data, brief);
  const command = h.calls[1]!;
  const out = command.options.env.HOME + "/brief.md";
  assert.deepEqual(command.args, ["research", "brief", "project:harbor", `--workspace=${WS}`, `--out=${out}`]);
  assert.deepEqual(reads, [out]);
  assert.deepEqual(h.fs.removed, [command.options.env.HOME]);
});

test("project brief refuses exporter versions before the reviewed v0.5.1 release", async () => {
  const h = harness(() => ({ stdout: "etat-major 0.5.0\n" }));
  const result = await createRunner(h.deps).generateProjectBrief(SETTINGS);
  assert.deepEqual(result, { ok: false, code: "VERSION_UNSUPPORTED" });
  assert.deepEqual(h.calls.map((call) => call.args), [["--version"]]);
});

test("project brief accepts 0.6.x to 0.10.x exporters and refuses 0.11.0 and 1.0.0", async () => {
  for (const [version, ok] of [["0.6.0", true], ["0.6.3", true], ["0.7.0", true], ["0.7.9", true], ["0.8.0", true], ["0.8.9", true], ["0.9.0", true], ["0.9.9", true], ["0.5.0", false], ["0.10.0", true], ["0.10.9", true], ["0.11.0", false], ["1.0.0", false]] as const) {
    const h = harness((call) => ({ stdout: call.args[0] === "--version" ? `etat-major ${version}\n` : "" }));
    const result = await createRunner(h.deps).generateProjectBrief(SETTINGS);
    if (ok) assert.notEqual((result as { code?: string }).code, "VERSION_UNSUPPORTED", version);
    else assert.deepEqual(result, { ok: false, code: "VERSION_UNSUPPORTED" }, version);
  }
});

const briefFor = (heading: string) => `# Project ${heading} brief\n\nProject: harbor\n\nVision: v\n`;
const HEADINGS = { competitor: "competitor research and roadmap", comparison: "feature comparison", market: "market research" } as const;

test("each brief kind passes its one fixed argument, and the default kind passes none", async () => {
  for (const [kind, extra] of [["competitor", []], ["comparison", ["--type=comparison"]], ["market", ["--type=market"]]] as const) {
    const h = harness((call) => ({ stdout: call.args[0] === "--version" ? "etat-major 0.9.0\n" : "" }));
    const text = briefFor(HEADINGS[kind]);
    const result = await createRunner({ ...h.deps, readBrief: async () => ({ ok: true, data: text }) }).generateProjectBrief(SETTINGS, kind);
    assert.ok(result.ok, kind);
    assert.equal(result.data, text);
    const command = h.calls[1]!;
    assert.deepEqual(command.args, ["research", "brief", "project:harbor", `--workspace=${WS}`, `--out=${command.options.env.HOME}/brief.md`, ...extra]);
  }
});

test("0.8.x keeps the current brief, refuses the new kinds before running a brief, 0.10.0 runs every kind, and 0.11.0 refuses every kind", async () => {
  for (const [version, kind, ok] of [
    ["0.8.0", "competitor", true], ["0.8.0", "comparison", false], ["0.8.9", "market", false],
    ["0.9.0", "comparison", true], ["0.9.0", "market", true],
    ["0.10.0", "competitor", true], ["0.10.0", "comparison", true], ["0.10.0", "market", true],
    ["0.11.0", "competitor", false], ["0.11.0", "comparison", false], ["0.11.0", "market", false],
  ] as const) {
    const h = harness((call) => ({ stdout: call.args[0] === "--version" ? `etat-major ${version}\n` : "" }));
    const runner = createRunner({ ...h.deps, readBrief: async () => ({ ok: true, data: briefFor(HEADINGS[kind]) }) });
    const result = await runner.generateProjectBrief(SETTINGS, kind);
    assert.equal(result.ok, ok, `${version} ${kind}`);
    if (!ok) {
      assert.deepEqual(result, { ok: false, code: "VERSION_UNSUPPORTED" });
      assert.deepEqual(h.calls.map((call) => call.args), [["--version"]]);
    }
  }
});

test("a brief of another kind than the one asked for is refused", async () => {
  for (const [asked, got] of [["comparison", "competitor"], ["competitor", "market"], ["market", "comparison"]] as const) {
    const h = harness((call) => ({ stdout: call.args[0] === "--version" ? "etat-major 0.9.0\n" : "" }));
    const runner = createRunner({ ...h.deps, readBrief: async () => ({ ok: true, data: briefFor(HEADINGS[got]) }) });
    assert.deepEqual(await runner.generateProjectBrief(SETTINGS, asked), { ok: false, code: "EXPORT_FAILED" });
  }
});

test("the brief kind is a closed set at the RPC and again in the runner, so no text reaches the command line", async () => {
  for (const kind of PROJECT_BRIEF_KINDS) assert.equal(projectBriefGenerate.input.safeParse({ revision: "1", kind }).success, true, kind);
  for (const kind of ["", "Market", "market ", "--out=/x", "market\n", "toString", "__proto__", null, ["market"], 1]) {
    assert.equal(projectBriefGenerate.input.safeParse({ revision: "1", kind }).success, false, JSON.stringify(kind));
    const h = harness((call) => ({ stdout: call.args[0] === "--version" ? "etat-major 0.9.0\n" : "" }));
    assert.deepEqual(await createRunner(h.deps).generateProjectBrief(SETTINGS, kind as never), { ok: false, code: "EXPORT_FAILED" });
    assert.equal(h.calls.length, 0, JSON.stringify(kind));
  }
});

test("two kinds asked at once never share one result", async () => {
  const h = harness((call) => (call.args[0] === "--version" ? { stdout: "etat-major 0.9.0\n" } : { hang: true }));
  const runner = createRunner({ ...h.deps, readBrief: async () => ({ ok: true, data: briefFor(HEADINGS.market) }) });
  const first = runner.generateProjectBrief(SETTINGS, "market");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(await runner.generateProjectBrief(SETTINGS, "comparison"), { ok: false, code: "BUSY" });
  h.calls.at(-1)!.cb(null, "", "");
  assert.equal((await first).ok, true);
});

test("the brief RPC hands the asked kind to the runner, and no kind means the current brief", async () => {
  const seen: unknown[] = [];
  const plugin = fakeServer(SETTINGS);
  const runner = { ...createRunner(harness().deps), generateProjectBrief: async (_s: unknown, kind: unknown) => (seen.push(kind), { ok: false, code: "EXPORT_FAILED" } as const) };
  createPlugin(plugin.ctx as never, runner);
  await plugin.call(RPC, { revision: "1", kind: "market" });
  await plugin.call(RPC, { revision: "1" });
  assert.deepEqual(seen, ["market", "competitor"]);
});

test("the brief RPC uses host settings, runs on demand and does not return a stale project", async () => {
  const h = harness((call) => ({ stdout: call.args[0] === "--version" ? "etat-major 0.5.1\n" : "" }));
  const plugin = fakeServer(SETTINGS);
  let switchProject = false;
  const readBrief = async () => {
    if (switchProject) plugin.state.values = { ...SETTINGS, project: "other" };
    return { ok: true, data: brief } as const;
  };
  createPlugin(plugin.ctx as never, createRunner({ ...h.deps, readBrief }));
  assert.equal(h.calls.length, 0);
  assert.deepEqual(await plugin.call(RPC, { revision: "stale" }), { ok: false, code: "BUSY" });
  assert.equal(h.calls.length, 0);
  assert.equal((await plugin.call(RPC, { revision: "1" })).data, brief);
  switchProject = true;
  assert.deepEqual(await plugin.call(RPC, { revision: "1" }), { ok: false, code: "BUSY" });
});


test("brief request only accepts a settings revision and bad output cannot become a preview", async () => {
  assert.equal(projectBriefGenerate.input.safeParse({ revision: "1", project: "other" }).success, false);
  assert.equal(projectBriefGenerate.input.safeParse({}).success, false);
  for (const text of [brief.replace("Project: harbor", "Project: other"), brief + "\u001b", brief + "\u202e"]) {
    const h = harness((call) => ({ stdout: call.args[0] === "--version" ? "etat-major 0.5.1\n" : "" }));
    const runner = createRunner({ ...h.deps, readBrief: async () => ({ ok: true, data: text }) });
    assert.deepEqual(await runner.generateProjectBrief(SETTINGS), { ok: false, code: "EXPORT_FAILED" });
    assert.equal(h.fs.removed.length, 1);
  }
});

test("failed generation does not read the output or log its diagnostic", async () => {
  const h = harness((call) => call.args[0] === "--version"
    ? { stdout: "etat-major 0.5.1\n" }
    : { code: 2, stderr: "private diagnostic" });
  const runner = createRunner({ ...h.deps, readBrief: async () => assert.fail("unexpected read") });
  assert.deepEqual(await runner.generateProjectBrief(SETTINGS), { ok: false, code: "EXPORT_FAILED" });
  assert.deepEqual(h.logs, []);
  assert.equal(h.fs.removed.length, 1);
});

test("brief reader requires a private regular file with valid bounded UTF-8", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "project-brief-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "brief.md");
  await writeFile(path, brief, { mode: 0o600 });
  assert.deepEqual(await readProjectBrief(path), { ok: true, data: brief });
  const link = join(root, "link.md");
  await symlink(path, link);
  assert.deepEqual(await readProjectBrief(link), { ok: false, code: "EXPORT_FAILED" });
  const publicPath = join(root, "public.md");
  await writeFile(publicPath, brief, { mode: 0o644 });
  assert.deepEqual(await readProjectBrief(publicPath), { ok: false, code: "EXPORT_FAILED" });
  await writeFile(path, "a".repeat(PROJECT_BRIEF_LIMIT + 1));
  assert.deepEqual(await readProjectBrief(path), { ok: false, code: "OUTPUT_TOO_LARGE" });
  await writeFile(path, Buffer.from([0xff]));
  assert.deepEqual(await readProjectBrief(path), { ok: false, code: "EXPORT_FAILED" });
});
