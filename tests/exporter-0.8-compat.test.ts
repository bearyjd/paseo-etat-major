import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner } from "../server/runner.ts";
import { parseDecisionPatch, prepareResearchReviewChange } from "../server/discover-proposals.ts";
import { parseImportPatch } from "../server/import-patch.ts";
import { supportsResearchReview } from "../shared/discover-proposal-contract.ts";
import { supportsResearchImport } from "../shared/research-import-contract.ts";
import { supportsProjectBrief } from "../shared/project-brief.ts";
import { SETTINGS, WS, goodEntries, harness, type Script } from "./runner-harness.ts";

// Real output of a DEVELOPMENT build of the État-major exporter, not a tagged release (see fixtures/README.md). It was
// recorded from a development build of État-major that precedes any 0.8.0 tag, so that build still reported 0.7.0 itself. The
// plugin's own tests below fake only the version string.
const load = (name: string): string => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const PATCHES = ["import", "roadmap-with-import", "review", "decision"].map((k) => `exports/0.8-dev-${k}.patch`);

test("the import preview patch of the development build is accepted and lists both findings", () => {
  const parsed = parseImportPatch(load("exports/0.8-dev-import.patch"));
  assert.ok(parsed);
  assert.equal(parsed.id, "0004");
  assert.deepEqual(parsed.findings.map((f) => f.id), ["f1", "f2"]);
  assert.match(parsed.file.content, /^status: unreviewed$/m);
  assert.match(parsed.file.content, /^provenance: ai-generated$/m);
  assert.doesNotMatch(parsed.file.content, /^reviewed_(?:by|on):/m);
});

test("the source review patch of the development build changes only the review keys of the one research file", async () => {
  const parsed = parseImportPatch(load("exports/0.8-dev-import.patch"))!;
  const ws = mkdtempSync(join(tmpdir(), "pem-compat-"));
  try {
    mkdirSync(join(ws, "research"), { recursive: true });
    writeFileSync(join(ws, parsed.file.path), parsed.file.content);
    const review = { research: "0004", reviewer: "Test Reviewer", reviewed_on: "2026-12-18", findings: [{ id: "f1", evidence: "firsthand" as const }, { id: "f2", evidence: "author" as const }] };
    const change = await prepareResearchReviewChange(ws, review, load("exports/0.8-dev-review.patch"));
    assert.ok(change);
    assert.match(change.proposed, /^status: unreviewed$/m);
    assert.match(change.proposed, /^reviewed_by: Test Reviewer$/m);
    // The same patch is refused when the typed reviewer differs, so the check is not vacuous.
    assert.equal(await prepareResearchReviewChange(ws, { ...review, reviewer: "Someone Else" }, load("exports/0.8-dev-review.patch")), undefined);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("the decision patch of the development build is one new proposed file with no decider", () => {
  const decision = { question: "Should Harbor show an alert timeline?", chosen: "Yes, a timeline", rationale: "Operators asked for it.", alternatives: [{ option: "No timeline", why_not: "Alerts are hard to trace" }], evidence: ["research:0001#f1"] };
  const parsed = parseDecisionPatch(load("exports/0.8-dev-decision.patch"), decision);
  assert.ok(parsed);
  assert.equal(parsed.id, "0005");
  assert.equal(parseDecisionPatch(load("exports/0.8-dev-decision.patch"), { ...decision, chosen: "No" }), undefined);
});

test("the combined roadmap patch of the development build adds one proposed feature that links the imported finding", () => {
  const patch = load("exports/0.8-dev-roadmap-with-import.patch");
  assert.match(patch, /^\+\+\+ b\/features\/harbor\/0099-roadmap\.md$/m);
  assert.match(patch, /^\+status: proposed$/m);
  assert.match(patch, /^\+- research:0004#f1$/m);
});

test("development-build recordings carry no absolute paths", () => {
  for (const f of [...PATCHES, "inputs/research-answer.md"]) assert.doesNotMatch(load(f), /(?:^|[^\w])\/(?:home|tmp|Users|srv|opt)\//, f);
});

// The plugin's gates agree with its accepted range: 0.8.0 works for every feature, older exporters get the plain message,
// and 0.10.0 and newer are refused before anything runs.
const ANSWER = load("inputs/research-answer.md");
const script = (version: string): Script => (c) => {
  if (c.args[0] === "--version") return { stdout: `etat-major ${version}\n` };
  if (c.args[1] === "import") return { stdout: load("exports/0.8-dev-import.patch") };
  if (c.args[1] === "review" && c.args[2] === "revision") return { stdout: "0123456789abcdef\n" };
  if (c.args[1] === "review") return { stdout: load("exports/0.8-dev-review.patch") };
  if (c.args[0] === "decision") return { stdout: load("exports/0.8-dev-decision.patch") };
  return { stdout: load("exports/0.8-dev-roadmap-with-import.patch") };
};
const REVIEW = { research: "0004", reviewer: "Test Reviewer", reviewed_on: "2026-12-18", findings: [{ id: "f1", evidence: "firsthand" as const }] };
const DECISION = { question: "Q", chosen: "C", rationale: "R", alternatives: [{ option: "O", why_not: "W" }], evidence: ["research:0001#f1"] };
const run = (version: string) => {
  const h = harness(script(version), { ...goodEntries(), [`${WS}/research`]: { kind: "dir" as const } });
  return { h, runner: createRunner(h.deps) };
};

test("a 0.8.0 exporter runs every 0.8.0 feature", async () => {
  const { runner } = run("0.8.0");
  assert.equal((await runner.previewImport(SETTINGS, ANSWER)).ok, true);
  assert.equal((await runner.proposeResearchReview(SETTINGS, REVIEW)).ok, true);
  assert.equal((await runner.proposeDecision(SETTINGS, DECISION)).ok, true);
  assert.equal(supportsProjectBrief("0.8.0") && supportsResearchImport("0.8.0") && supportsResearchReview("0.8.0"), true);
});

test("a 0.7.x exporter gets the plain message for every 0.8.0 feature and nothing else runs", async () => {
  const { h, runner } = run("0.7.9");
  assert.deepEqual(await runner.previewImport(SETTINGS, ANSWER), { ok: false, code: "exporter-too-old" });
  assert.deepEqual(await runner.proposeResearchReview(SETTINGS, REVIEW), { ok: false, code: "exporter-too-old" });
  assert.deepEqual(await runner.proposeDecision(SETTINGS, DECISION), { ok: false, code: "exporter-too-old" });
  assert.deepEqual(h.calls.map((c) => c.args[0]), ["--version"]);
});

test("0.10.0 and 1.0.0 exporters are refused before any command runs", async () => {
  for (const version of ["0.10.0", "1.0.0"]) {
    const { h, runner } = run(version);
    assert.equal((await runner.previewImport(SETTINGS, ANSWER)).ok, false, version);
    assert.equal((await runner.proposeResearchReview(SETTINGS, REVIEW)).ok, false, version);
    assert.equal((await runner.proposeDecision(SETTINGS, DECISION)).ok, false, version);
    assert.equal(h.calls.some((c) => c.args[0] !== "--version"), false, version);
  }
});
