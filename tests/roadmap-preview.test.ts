import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlugin } from "../server/plugin.ts";
import { patchCreatesOnly } from "../server/record-patch.ts";
import { createRunner, type Runner } from "../server/runner.ts";
import { PROPOSAL_LIMIT, ROADMAP_PATCH_LIMIT, roadmapPreview, utf8Length } from "../shared/roadmap-preview-contract.ts";
import { fakeServer } from "./fake-server.ts";
import { EXE, SETTINGS, WS, harness, type Script } from "./runner-harness.ts";

const PROPOSAL = '{"milestones":[],"features":[{"id":"0099"}]}';
const added = (path: string) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+x\n`;
const many = (path: string, lines: string[]) => added(path).replace("+1 @@\n+x\n", `+1,${lines.length} @@\n${lines.map((line) => `+${line}\n`).join("")}`);

type Reply = { stdout?: string; stderr?: string; code?: number; hang?: boolean };
async function run(reply: Reply, proposal = PROPOSAL, version = "0.6.2") {
  const script: Script = (c) => (c.args[0] === "--version" ? { stdout: `etat-major ${version}\n` } : reply);
  const h = harness(script);
  const result = await createRunner(h.deps).previewRoadmap(SETTINGS, proposal);
  return { result, h };
}
const refused = (stderr: string) => run({ code: 2, stderr }).then((r) => r.result);

test("the runner passes exactly the roadmap-preview arguments, without a shell, and returns the patch", async () => {
  const { result, h } = await run({ stdout: "PATCH" });
  assert.deepEqual(result, { ok: true, patch: "PATCH" });
  const call = h.calls.at(-1)!;
  const file = Object.keys(h.fs.written)[0]!;
  assert.equal(call.file, EXE);
  assert.deepEqual(call.args, ["research", "roadmap-preview", file, "--project=harbor", `--workspace=${WS}`]);
  assert.equal(call.options.shell, false);
  // The pasted text reaches the builder unchanged, so it sees duplicate keys and line numbers itself.
  assert.equal(h.fs.written[file], PROPOSAL);
});

test("the temporary proposal is private and removed after success, refusal, timeout and a thrown write", async () => {
  for (const reply of [{ stdout: "PATCH" }, { code: 2, stderr: "error: x: field 'json': nope\n" }, { code: 70 }]) {
    const { h } = await run(reply);
    const file = Object.keys(h.fs.written)[0]!;
    assert.ok(file.startsWith(`${h.fs.made[0]}/`));
    assert.deepEqual(h.fs.removed, h.fs.made);
  }
  const h = harness((c) => (c.args[0] === "--version" ? { stdout: "etat-major 0.6.2\n" } : { hang: true }));
  const pending = createRunner(h.deps).previewRoadmap(SETTINGS, PROPOSAL);
  while (h.timers.length < 2) await new Promise((r) => setImmediate(r));
  h.timers[1]!.fn();
  assert.deepEqual(await pending, { ok: false, code: "unavailable" });
  assert.deepEqual(h.fs.removed, h.fs.made);
  const broken = harness((c) => (c.args[0] === "--version" ? { stdout: "etat-major 0.6.2\n" } : {}));
  let mode: number | undefined;
  broken.fs.writeFile = async (_p: string, _d: string, o?: { mode?: number }) => {
    mode = o?.mode;
    throw new Error("disk full");
  };
  assert.deepEqual(await createRunner(broken.deps).previewRoadmap(SETTINGS, PROPOSAL), { ok: false, code: "unavailable" });
  assert.equal(mode, 0o600);
  assert.equal(broken.calls.length, 1);
  assert.deepEqual(broken.fs.removed, broken.fs.made);
});

test("more than 64 KiB is refused before anything is written or run", async () => {
  const over = "é".repeat(PROPOSAL_LIMIT / 2) + "x";
  assert.equal(utf8Length(over), PROPOSAL_LIMIT + 1);
  assert.equal(utf8Length("aé€😀"), Buffer.byteLength("aé€😀"));
  const { result, h } = await run({ stdout: "PATCH" }, over);
  assert.deepEqual(result, { ok: false, code: "too-large" });
  assert.deepEqual([h.calls.length, h.fs.made.length, Object.keys(h.fs.written).length], [0, 0, 0]);
  assert.equal((await run({ stdout: "PATCH" }, "é".repeat(PROPOSAL_LIMIT / 2))).result.ok, true);
});

test("an oversized patch is not returned", async () => {
  assert.deepEqual((await run({ stdout: "x".repeat(ROADMAP_PATCH_LIMIT + 1) })).result, { ok: false, code: "unavailable" });
});

test("a refusal gives the field and reason, never the file path or raw stderr", async () => {
  assert.deepEqual(await refused("error: proposal.json: field 'features.0.id': id already exists\n"), { ok: false, code: "refused", message: "Field 'features.0.id': id already exists" });
  const withPath = await refused("warning at /home/someone/x\nerror: /tmp/etat-major-home-x/proposal.json: field 'json': invalid JSON at line 3\ntrailing /srv/ws\n");
  assert.deepEqual(withPath, { ok: false, code: "refused", message: "Field 'json': invalid JSON at line 3" });
  const inReason = await refused("error: proposal.json: field 'workspace': cannot read /home/someone/ws‮\n");
  assert.ok(inReason.ok === false && inReason.message);
  assert.doesNotMatch(inReason.message, /home|someone|‮/);
  // Anything else on stderr is not shown.
  assert.deepEqual(await refused("Traceback (most recent call last):\n  File \"/home/someone/x.py\"\n"), { ok: false, code: "unavailable" });
});

test("an exporter without the command is reported as unsupported", async () => {
  for (const stderr of [
    "etat-major: error: argument command: invalid choice: 'research' (choose from x)\n",
    "etat-major research: error: argument action: invalid choice: 'roadmap-preview' (choose from x)\n",
  ]) assert.deepEqual(await refused(stderr), { ok: false, code: "unsupported" });
});

test("a preview patch may only add record files of the project", () => {
  const good = added("milestones/harbor/m9-roadmap.md") + added("features/harbor/0099-roadmap.md");
  assert.equal(patchCreatesOnly(good, "harbor"), true);
  assert.equal(patchCreatesOnly("", "harbor"), false);
  assert.equal(patchCreatesOnly(added("decisions/0001-x.md"), "harbor"), false);
  assert.equal(patchCreatesOnly(added("features/other/0099-roadmap.md"), "harbor"), false);
  assert.equal(patchCreatesOnly(added("features/harbor/../0099.md"), "harbor"), false);
  assert.equal(patchCreatesOnly(good.replace("new file mode 100644\n", ""), "harbor"), false);
});

test("the RPC uses the configured project, checks the settings revision and refuses other files", async (t) => {
  const values = { executable: "/test/etat-major", workspace: "/tmp", project: "harbor" };
  const host = fakeServer(values);
  const asked: unknown[] = [];
  let reply: Awaited<ReturnType<Runner["previewRoadmap"]>> = { ok: true, patch: added("features/harbor/0099-roadmap.md") };
  const stop = createPlugin(host.ctx as never, {
    previewRoadmap: async (s: unknown, text: string) => (asked.push([s, text]), reply),
  } as unknown as Runner);
  t.after(stop);
  const call = (revision = "1") => host.call(roadmapPreview.name, { proposal: PROPOSAL, revision });
  assert.deepEqual(await call(), reply);
  assert.deepEqual(asked, [[values, PROPOSAL]]);
  assert.deepEqual(await call("0"), { ok: false, code: "settings-changed" });
  assert.equal(asked.length, 1);
  reply = { ok: false, code: "refused", message: "Field 'json': x" };
  assert.deepEqual(await call(), reply);
  reply = { ok: true, patch: added("decisions/0009-x.md") };
  assert.deepEqual(await call(), { ok: false, code: "unavailable" });
  assert.equal(roadmapPreview.input.safeParse({ proposal: PROPOSAL, revision: "1", project: "other" }).success, false);
});

test("the whole patch is checked, so nothing can ride along with the new records", () => {
  const good = added("milestones/harbor/m9-roadmap.md") + many("features/harbor/0099-roadmap.md", ["---", "title: héllo", "--- a/README.md", "---"]);
  assert.equal(patchCreatesOnly(good, "harbor"), true);
  // Each of these is accepted by git apply alongside a valid section.
  const headerless = "--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-a\n+b\n";
  const quoted = 'diff --git "a/x y.md" "b/x y.md"\ndeleted file mode 100644\n--- "a/x y.md"\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n';
  const spaced = "diff --git a/x y.md b/x y.md\ndeleted file mode 100644\n--- a/x y.md\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n";
  for (const extra of [headerless, quoted, spaced]) {
    assert.equal(patchCreatesOnly(good + extra, "harbor"), false, extra);
    assert.equal(patchCreatesOnly(extra + good, "harbor"), false, extra);
  }
  const one = added("features/harbor/0099-roadmap.md");
  for (const bad of [
    one.replace("--- /dev/null", "--- a/README.md"),
    one.replace("+++ b/features/harbor/0099-roadmap.md", "+++ b/README.md"),
    one.replace("@@ -0,0 +1 @@", "@@ -0,0 +1,2 @@"),
    one.replace("100644", "120000"),
    one + "+extra\n",
    one + "@@ -0,0 +1 @@\n+y\n",
    one + "\n",
    one.slice(0, -1),
    one + one,
    added("features/harbor/a b.md"),
  ]) assert.equal(patchCreatesOnly(bad, "harbor"), false, bad);
});

test("a refused field name holding an apostrophe is still reported", async () => {
  assert.deepEqual(await refused("error: proposal.json: field 'features.0.it's': unsupported field\n"),
    { ok: false, code: "refused", message: "Field 'features.0.it's': unsupported field" });
});

const SCHEMA = "etat-major/roadmap-proposal@1";
const written = (h: { fs: { written: Record<string, string> } }) => Object.values(h.fs.written)[0]!;

test("the schema marker is added only for exporters 0.7.0 and newer", async () => {
  for (const version of ["0.1.0", "0.5.1", "0.6.2"]) {
    const { h } = await run({ stdout: "PATCH" }, PROPOSAL, version);
    assert.equal(written(h), PROPOSAL, version);
  }
  for (const version of ["0.7.0", "0.7.1"]) {
    const { result, h } = await run({ stdout: "PATCH" }, PROPOSAL, version);
    assert.deepEqual(result, { ok: true, patch: "PATCH" });
    assert.equal(written(h), `{"schema":"${SCHEMA}",${PROPOSAL.slice(1)}`, version);
    assert.deepEqual(JSON.parse(written(h)), { schema: SCHEMA, ...JSON.parse(PROPOSAL) });
  }
});

test("only the marker is added: layout, duplicate keys and line numbers are untouched", async () => {
  const pasted = '{\n  "milestones": [],\n  "milestones": [],\n  "features": []\n}\n';
  const { h } = await run({ stdout: "PATCH" }, pasted, "0.7.0");
  assert.equal(written(h), `{"schema":"${SCHEMA}",${pasted.slice(1)}`);
  assert.equal(written(h).split("\n").length, pasted.split("\n").length);
  const lead = "  \n {}";
  assert.equal(written((await run({ stdout: "PATCH" }, lead, "0.7.0")).h), `  \n {"schema":"${SCHEMA}"}`);
});

test("a pasted schema key passes through unchanged, whatever its value", async () => {
  for (const pasted of ['{"schema":"etat-major/roadmap-proposal@1","features":[]}', '{"schema":"other@9","features":[]}', '{"schema":7}', '{"schema":null}', '{"features":[],"schema":""}']) {
    for (const version of ["0.6.2", "0.7.0", "0.7.1"]) {
      assert.equal(written((await run({ stdout: "PATCH" }, pasted, version)).h), pasted);
    }
  }
});

test("arrays, other JSON and invalid text are never rewritten", async () => {
  for (const pasted of ["[]", '[{"schema":1}]', "null", "7", '"x"', "true", "", "{not json", '﻿{"features":[]}', '{"features":[]} trailing']) {
    const { h } = await run({ stdout: "PATCH" }, pasted, "0.7.0");
    assert.equal(written(h), pasted, JSON.stringify(pasted));
  }
});

test("the preview result and temporary file cleanup are the same with the marker", async () => {
  const ok = await run({ stdout: "PATCH" }, PROPOSAL, "0.7.0");
  assert.deepEqual(ok.result, { ok: true, patch: "PATCH" });
  assert.deepEqual(ok.h.fs.removed, ok.h.fs.made);
  const file = Object.keys(ok.h.fs.written)[0]!;
  assert.deepEqual(ok.h.calls.at(-1)!.args, ["research", "roadmap-preview", file, "--project=harbor", `--workspace=${WS}`]);
  const refusal = await run({ code: 2, stderr: "error: p.json: field 'schema': unknown\n" }, PROPOSAL, "0.7.0");
  assert.deepEqual(refusal.result, { ok: false, code: "refused", message: "Field 'schema': unknown" });
  assert.deepEqual(refusal.h.fs.removed, refusal.h.fs.made);
});
