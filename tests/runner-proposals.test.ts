import assert from "node:assert/strict";
import { test } from "node:test";
import { createRunner } from "../server/runner.ts";
import { supportsResearchReview, type DecisionInput, type ResearchReviewInput } from "../shared/discover-proposal-contract.ts";
import { EXE, SETTINGS, WS, goodEntries, harness, type Script } from "./runner-harness.ts";

const REVIEW_PATCH = "diff --git a/research/0007-x.md b/research/0007-x.md\n--- a/research/0007-x.md\n+++ b/research/0007-x.md\n@@ -1,1 +1,2 @@\n a\n+reviewed_by: Ada\n";
const DECISION_PATCH = "diff --git a/decisions/0003-decision.md b/decisions/0003-decision.md\nnew file mode 100644\n--- /dev/null\n+++ b/decisions/0003-decision.md\n@@ -0,0 +1 @@\n+x\n";
const REVIEW: ResearchReviewInput = { research: "0007", reviewer: "Ada Example", reviewed_on: "2026-12-18", findings: [{ id: "f1", evidence: "firsthand" }, { id: "f2", evidence: "author", date: "2026-11-02", kind: "docs" }] };
const DECISION: DecisionInput = { question: "Which timeline?", chosen: "Local", rationale: "Simple", alternatives: [{ option: "Cloud", why_not: "Needs credentials" }], evidence: ["research:0007#f1"] };

type Reply = { stdout?: string; stderr?: string; code?: number };
const script = (version: string, replies: { revision?: Reply; review?: Reply; decision?: Reply } = {}): Script => (c) => {
  if (c.args[0] === "--version") return { stdout: `etat-major ${version}\n` };
  if (c.args[1] === "review" && c.args[2] === "revision") return replies.revision ?? { stdout: "0123456789abcdef\n" };
  if (c.args[1] === "review") return replies.review ?? { stdout: REVIEW_PATCH };
  return replies.decision ?? { stdout: DECISION_PATCH };
};
const setup = (version = "0.8.0", replies = {}) => {
  const h = harness(script(version, replies), { ...goodEntries(), [`${WS}/research`]: { kind: "dir" as const } });
  return { h, runner: createRunner(h.deps) };
};

test("exporters from 0.8.0 have the review and decision proposals", () => {
  for (const [v, ok] of [["0.8.0", true], ["0.9.0", true], ["1.0.0", true], ["0.7.9", false], ["0.6.0", false]] as const) assert.equal(supportsResearchReview(v), ok, v);
});

test("a review reads the current revision, then runs `research review propose FILE --workspace` with the person's own fields", async () => {
  const { h, runner } = setup();
  assert.deepEqual(await runner.proposeResearchReview(SETTINGS, REVIEW), { ok: true, patch: REVIEW_PATCH });
  assert.deepEqual(h.calls.map((c) => c.args.slice(0, 3)), [["--version"], ["research", "review", "revision"], ["research", "review", "propose"]]);
  assert.deepEqual(h.calls[1]!.args, ["research", "review", "revision", "0007", `--workspace=${WS}`]);
  const call = h.calls[2]!;
  const file = Object.keys(h.fs.written)[0]!;
  assert.equal(call.file, EXE);
  assert.deepEqual(call.args, ["research", "review", "propose", file, `--workspace=${WS}`]);
  assert.equal(call.options.shell, false);
  assert.deepEqual(JSON.parse(h.fs.written[file]!), {
    schema: "etat-major/research-review-proposal@1", research: "0007", base: "0123456789abcdef", reviewer: "Ada Example", reviewed_on: "2026-12-18",
    findings: [{ id: "f1", evidence: "firsthand" }, { id: "f2", evidence: "author", date: "2026-11-02", kind: "docs" }],
  });
  assert.deepEqual(h.fs.removed, h.fs.made);
});

test("a decision runs `decision propose FILE --workspace` and sends no id, status or decider", async () => {
  const { h, runner } = setup();
  assert.deepEqual(await runner.proposeDecision(SETTINGS, DECISION), { ok: true, patch: DECISION_PATCH });
  const call = h.calls.at(-1)!;
  const file = Object.keys(h.fs.written)[0]!;
  assert.deepEqual(call.args, ["decision", "propose", file, `--workspace=${WS}`]);
  assert.deepEqual(JSON.parse(h.fs.written[file]!), { schema: "etat-major/decision-proposal@1", question: "Which timeline?", chosen: "Local", rationale: "Simple", alternatives: [{ option: "Cloud", why_not: "Needs credentials" }], evidence: ["research:0007#f1"] });
  assert.deepEqual(h.fs.removed, h.fs.made);
});

test("an exporter older than 0.8.0 is told apart and nothing but its version is run", async () => {
  for (const version of ["0.7.0", "0.6.3"]) {
    const { h, runner } = setup(version);
    assert.deepEqual(await runner.proposeResearchReview(SETTINGS, REVIEW), { ok: false, code: "exporter-too-old" });
    assert.deepEqual(await runner.proposeDecision(SETTINGS, DECISION), { ok: false, code: "exporter-too-old" });
    assert.deepEqual(h.calls.map((c) => c.args[0]), ["--version"]);
    assert.deepEqual(Object.keys(h.fs.written), []);
  }
});

test("a changed record is stale, a refusal shows the field and reason only, anything else is unavailable", async () => {
  const stale = setup("0.8.0", { review: { code: 1, stderr: "error: /tmp/x/proposal.json: field 'base': stale: the research record changed\n" } });
  assert.deepEqual(await stale.runner.proposeResearchReview(SETTINGS, REVIEW), { ok: false, code: "stale" });
  const refuse = (stderr: string) => setup("0.8.0", { review: { code: 2, stderr }, decision: { code: 2, stderr } });
  const refused = refuse("error: /tmp/etat-major-home-x/proposal.json: field 'evidence.0': only reviewed research can back a decision\n");
  const message = "Field 'evidence.0': only reviewed research can back a decision";
  assert.deepEqual(await refused.runner.proposeResearchReview(SETTINGS, REVIEW), { ok: false, code: "refused", message });
  assert.deepEqual(await refuse("error: /tmp/etat-major-home-x/proposal.json: field 'evidence.0': only reviewed research can back a decision\n").runner.proposeDecision(SETTINGS, DECISION), { ok: false, code: "refused", message });
  assert.deepEqual(await refuse("Traceback: boom\n").runner.proposeDecision(SETTINGS, DECISION), { ok: false, code: "refused" });
  assert.deepEqual(await setup("0.8.0", { review: { code: 70 } }).runner.proposeResearchReview(SETTINGS, REVIEW), { ok: false, code: "unavailable" });
  assert.deepEqual(await setup("0.8.0", { decision: { code: 1, stderr: "stale\n" } }).runner.proposeDecision(SETTINGS, DECISION), { ok: false, code: "unavailable" });
  for (const stdout of ["", "x".repeat(17 * 1024)]) {
    assert.deepEqual(await setup("0.8.0", { review: { stdout } }).runner.proposeResearchReview(SETTINGS, REVIEW), { ok: false, code: "unavailable" });
    assert.deepEqual(await setup("0.8.0", { decision: { stdout } }).runner.proposeDecision(SETTINGS, DECISION), { ok: false, code: "unavailable" });
  }
});

test("an unreadable revision stops the review before any proposal is written", async () => {
  for (const revision of [{ stdout: "not-a-revision\n" }, { stdout: "" }, { code: 2, stderr: "error: research does not resolve to one file\n" }, { code: 70 }]) {
    const { h, runner } = setup("0.8.0", { revision });
    const result = await runner.proposeResearchReview(SETTINGS, REVIEW);
    assert.equal(result.ok, false);
    assert.deepEqual(Object.keys(h.fs.written), []);
    assert.equal(h.calls.some((c) => c.args[2] === "propose"), false);
  }
});

test("incomplete settings run nothing", async () => {
  const { h, runner } = setup();
  assert.deepEqual(await runner.proposeResearchReview({ ...SETTINGS, executable: undefined }, REVIEW), { ok: false, code: "unavailable" });
  assert.deepEqual(await runner.proposeDecision({ ...SETTINGS, workspace: undefined }, DECISION), { ok: false, code: "unavailable" });
  assert.equal(h.calls.length, 0);
});
