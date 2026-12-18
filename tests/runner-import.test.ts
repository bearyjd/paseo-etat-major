import assert from "node:assert/strict";
import { test } from "node:test";
import { createRunner } from "../server/runner.ts";
import { ANSWER_LIMIT, supportsResearchImport } from "../shared/research-import-contract.ts";
import { PROPOSAL_LIMIT } from "../shared/roadmap-preview-contract.ts";
import { EXE, SETTINGS, WS, goodEntries, harness, type Script } from "./runner-harness.ts";

const ANSWER = "### F1\nClaim: Users want a timeline.\n";
const body = ["---", "id: 0008", "findings:", "- id: f1", "  text: Users want a timeline.", "- id: f2", "  text: Recovery rows are ordered.", "---"];
const IMPORT_PATCH = `diff --git a/research/0008-chatgpt-research.md b/research/0008-chatgpt-research.md\nnew file mode 100644\n--- /dev/null\n+++ b/research/0008-chatgpt-research.md\n@@ -0,0 +1,${body.length} @@\n${body.map((l) => `+${l}\n`).join("")}`;
const ROADMAP_PATCH = "diff --git a/features/harbor/0099-x.md b/features/harbor/0099-x.md\nnew file mode 100644\n--- /dev/null\n+++ b/features/harbor/0099-x.md\n@@ -0,0 +1 @@\n+x\n";
const PROPOSAL = '{"milestones":[],"features":[{"id":"0099","research":["research:0008#f1"]}]}';

type Reply = { stdout?: string; stderr?: string; code?: number };
const script = (version: string, replies: { import?: Reply; roadmap?: Reply } = {}): Script => (c) => {
  if (c.args[0] === "--version") return { stdout: `etat-major ${version}\n` };
  if (c.args[1] === "import") return replies.import ?? { stdout: IMPORT_PATCH };
  return replies.roadmap ?? { stdout: ROADMAP_PATCH };
};
const entries = () => ({
  ...goodEntries(),
  [`${WS}/research`]: { kind: "dir" as const },
  [`${WS}/research/0007-x.md`]: { kind: "file" as const, content: "old research" },
  [`${WS}/features`]: { kind: "dir" as const },
  [`${WS}/features/harbor`]: { kind: "dir" as const },
  [`${WS}/features/harbor/0031-a.md`]: { kind: "file" as const, content: "feature a" },
});
const setup = (version = "0.8.0", replies = {}, extra: Record<string, never> | Record<string, object> = {}) => {
  const h = harness(script(version, replies), { ...entries(), ...extra } as never);
  return { h, runner: createRunner(h.deps) };
};
const NEW_FILE = (h: ReturnType<typeof harness>) => Object.keys(h.fs.written);

test("exporters from 0.8.0 have the import preview; older ones do not", () => {
  for (const [v, ok] of [["0.8.0", true], ["0.8.3", true], ["0.9.0", true], ["1.0.0", true], ["0.7.9", false], ["0.6.0", false]] as const) assert.equal(supportsResearchImport(v), ok, v);
});

test("the import preview runs `research import FILE --workspace --preview` on the pasted answer, with no project and no shell", async () => {
  const { h, runner } = setup();
  const result = await runner.previewImport(SETTINGS, ANSWER);
  assert.deepEqual(result, { ok: true, patch: IMPORT_PATCH, id: "0008", findings: [{ id: "f1", text: "Users want a timeline." }, { id: "f2", text: "Recovery rows are ordered." }] });
  const call = h.calls.at(-1)!;
  const file = NEW_FILE(h)[0]!;
  assert.equal(call.file, EXE);
  assert.deepEqual(call.args, ["research", "import", file, `--workspace=${WS}`, "--preview"]);
  assert.equal(call.options.shell, false);
  assert.equal(h.fs.written[file], ANSWER);
  assert.ok(file.startsWith(`${h.fs.made[0]}/`));
  assert.deepEqual(h.fs.removed, h.fs.made);
});

test("an exporter older than 0.8.0 is told apart and nothing but its version is run", async () => {
  for (const version of ["0.7.0", "0.6.3"]) {
    const { h, runner } = setup(version);
    assert.deepEqual(await runner.previewImport(SETTINGS, ANSWER), { ok: false, code: "exporter-too-old" });
    assert.deepEqual(await runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0008", proposal: PROPOSAL }), { ok: false, code: "exporter-too-old" });
    assert.deepEqual(h.calls.map((c) => c.args[0]), ["--version"]);
    assert.deepEqual(NEW_FILE(h), []);
    assert.deepEqual(h.fs.removed, h.fs.made);
  }
});

test("a refusal shows the field and reason only; anything else is unavailable", async () => {
  const refuse = (stderr: string) => setup("0.8.0", { import: { code: 2, stderr } }).runner.previewImport(SETTINGS, ANSWER);
  assert.deepEqual(await refuse("error: /tmp/etat-major-home-x/proposal.json: field 'Kind': line 5: Input should be 'reddit'\n"), { ok: false, code: "refused", message: "Field 'Kind': line 5: Input should be 'reddit'" });
  assert.deepEqual(await refuse("Traceback: boom\n"), { ok: false, code: "unavailable" });
  assert.deepEqual(await setup("0.8.0", { import: { code: 70 } }).runner.previewImport(SETTINGS, ANSWER), { ok: false, code: "unavailable" });
  for (const stdout of ["", "PATCH", ROADMAP_PATCH, IMPORT_PATCH + ROADMAP_PATCH]) {
    assert.deepEqual(await setup("0.8.0", { import: { stdout } }).runner.previewImport(SETTINGS, ANSWER), { ok: false, code: "unavailable" }, stdout.slice(0, 20));
  }
});

test("an answer over the limit is refused before anything is written or run", async () => {
  const { h, runner } = setup();
  assert.deepEqual(await runner.previewImport(SETTINGS, "é".repeat(ANSWER_LIMIT / 2 + 1)), { ok: false, code: "too-large" });
  assert.deepEqual(await runner.previewRoadmapWithImport(SETTINGS, { answer: "é".repeat(ANSWER_LIMIT / 2 + 1), researchId: "0008", proposal: PROPOSAL }), { ok: false, code: "too-large" });
  assert.deepEqual(await runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0008", proposal: "x".repeat(PROPOSAL_LIMIT + 1) }), { ok: false, code: "too-large" });
  assert.equal(h.calls.length, 0);
});

test("the combined preview checks the roadmap against a private copy that already holds the research, and never writes the workspace", async () => {
  const { h, runner } = setup();
  const result = await runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0008", proposal: PROPOSAL });
  assert.deepEqual(result, { ok: true, patch: ROADMAP_PATCH, importPatch: IMPORT_PATCH });
  assert.deepEqual(h.calls.map((c) => c.args.slice(0, 2).join(" ")), ["--version", "research import", "research roadmap-preview"]);
  const roadmap = h.calls.at(-1)!;
  const copy = `${h.fs.made[0]}/workspace`;
  assert.deepEqual(roadmap.args.slice(3), ["--project=harbor", `--workspace=${copy}`]);
  assert.equal(h.calls[1]!.args.includes(`--workspace=${WS}`), true);
  // The copy holds the existing records and the new research, and nothing is written outside the private directory.
  assert.equal(h.fs.written[`${copy}/research/0007-x.md`], "old research");
  assert.equal(h.fs.written[`${copy}/features/harbor/0031-a.md`], "feature a");
  assert.equal(h.fs.written[`${copy}/research/0008-chatgpt-research.md`], `${body.join("\n")}\n`);
  assert.deepEqual(NEW_FILE(h).filter((p) => !p.startsWith(`${h.fs.made[0]}/`)), []);
  assert.ok(h.fs.dirs.every((d) => d.startsWith(`${h.fs.made[0]}/`)));
  assert.deepEqual(h.fs.removed, h.fs.made);
  // The proposal reaches the builder as pasted (the schema marker is added for 0.7.0 and newer).
  assert.ok(Object.values(h.fs.written).some((text) => text.includes('"features":[{"id":"0099"')));
});

test("the combined preview stops when the next free research id is no longer the one the person linked to", async () => {
  const { h, runner } = setup();
  assert.deepEqual(await runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0009", proposal: PROPOSAL }), { ok: false, code: "import-changed" });
  assert.deepEqual(h.calls.map((c) => c.args[1]), [undefined, "import"]);
  assert.deepEqual(h.fs.removed, h.fs.made);
});

test("a roadmap refusal in the combined preview is the field and reason only", async () => {
  const { runner } = setup("0.8.0", { roadmap: { code: 2, stderr: "error: /tmp/x/proposal.json: field 'features.0.research': research does not resolve\n" } });
  assert.deepEqual(await runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0008", proposal: PROPOSAL }), { ok: false, code: "refused", message: "Field 'features.0.research': research does not resolve" });
  const old = setup("0.8.0", { roadmap: { code: 2, stderr: "etat-major research: error: argument action: invalid choice: 'roadmap-preview'\n" } });
  assert.deepEqual(await old.runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0008", proposal: PROPOSAL }), { ok: false, code: "unsupported" });
});

test("a workspace that cannot be copied safely gives no preview and the roadmap check is not run", async () => {
  const cases: Array<[string, Record<string, object>]> = [
    ["symbolic link", { [`${WS}/features/harbor/link.md`]: { kind: "link", target: "/etc/passwd" } }],
    ["unreadable file", { [`${WS}/features/harbor/odd.md`]: { kind: "file", size: 9 * 1024 * 1024 } }],
    ["too many files", Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`${WS}/many/${i}.md`, { kind: "file" }]))],
  ];
  for (const [name, extra] of cases) {
    const { h, runner } = setup("0.8.0", {}, extra);
    assert.deepEqual(await runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0008", proposal: PROPOSAL }), { ok: false, code: "workspace-too-large" }, name);
    assert.equal(h.calls.some((c) => c.args[1] === "roadmap-preview"), false, name);
    assert.deepEqual(h.fs.removed, h.fs.made, name);
  }
});

test("hidden entries such as .git are not copied", async () => {
  const { h, runner } = setup("0.8.0", {}, { [`${WS}/.git/config`]: { kind: "file" }, [`${WS}/.env`]: { kind: "file" } });
  await runner.previewRoadmapWithImport(SETTINGS, { answer: ANSWER, researchId: "0008", proposal: PROPOSAL });
  const copy = `${h.fs.made[0]}/workspace`;
  assert.deepEqual(NEW_FILE(h).filter((p) => p.startsWith(`${copy}/.`)), []);
});

test("an executable inside the workspace or a changed setting still gives nothing", async () => {
  const { h, runner } = setup();
  assert.deepEqual(await runner.previewImport({ ...SETTINGS, project: "Bad Project" }, ANSWER), { ok: false, code: "unavailable" });
  assert.deepEqual(await runner.previewImport({}, ANSWER), { ok: false, code: "unavailable" });
  assert.equal(h.calls.length, 0);
});
