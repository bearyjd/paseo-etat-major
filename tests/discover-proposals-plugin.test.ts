import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { newFilesDigest, draftDigest } from "../server/github-review.ts";
import { parseNewFiles } from "../server/import-patch.ts";
import { createPlugin } from "../server/plugin.ts";
import { createProposalLinkStore } from "../server/review-links.ts";
import type { Runner } from "../server/runner.ts";
import { decisionCreateDraft, decisionPrepare, researchReviewCreateDraft, researchReviewPrepare, type DecisionInput, type ResearchReviewInput } from "../shared/discover-proposal-contract.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

const ORIGINAL = "---\nid: \"0007\"\ntitle: Timeline\nstatus: unreviewed\nfindings:\n- id: f1\n  text: Users want a timeline.\n---\nBody\n";
const REVIEWED = ORIGINAL.replace("status: unreviewed\n", "status: unreviewed\nreviewed_by: Ada Example\nreviewed_on: 2026-12-18\n").replace("timeline.\n", "timeline.\n  evidence: firsthand\n");
const patchOf = (before: string, after: string, path = "research/0007-x.md") => `diff --git a/${path} b/${path}\n` + createTwoFilesPatch(`a/${path}`, `b/${path}`, before, after, "", "", { headerOptions: FILE_HEADERS_ONLY, context: 2 });
const REVIEW_PATCH = patchOf(ORIGINAL, REVIEWED);
const added = (path: string, lines: string[]) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}\n`).join("")}`;
const DECISION_LINES = ["---", "id: '0003'", "question: Which timeline?", "status: proposed", "chosen: Local", "rationale: Simple", "alternatives:", "  - option: Cloud", "    why_not: Needs credentials", "evidence: [research:0007#f1]", "---"];
const DECISION_PATCH = added("decisions/0003-decision.md", DECISION_LINES);
const REVIEW: ResearchReviewInput = { research: "0007", reviewer: "Ada Example", reviewed_on: "2026-12-18", findings: [{ id: "f1", evidence: "firsthand" }] };
const DECISION: DecisionInput = { question: "Which timeline?", chosen: "Local", rationale: "Simple", alternatives: [{ option: "Cloud", why_not: "Needs credentials" }], evidence: ["research:0007#f1"] };
const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };

async function setup(options: { config?: boolean; review?: unknown; decision?: unknown; publish?: unknown; file?: string } = {}) {
  const root = await mkdtemp(join(tmpdir(), "paseo-discover-"));
  await mkdir(join(root, "research"));
  await writeFile(join(root, "research/0007-x.md"), options.file ?? ORIGINAL);
  const host = fakeServer({ executable: "/test/etat-major", workspace: root, project: "harbor" });
  const state = {
    asked: [] as unknown[], published: [] as unknown[],
    review: options.review ?? { ok: true, patch: REVIEW_PATCH },
    decision: options.decision ?? { ok: true, patch: DECISION_PATCH },
    publish: options.publish ?? { ok: true, number: 41, head: "a".repeat(40) },
  };
  const stop = createPlugin(host.ctx as never, {
    proposeResearchReview: async (s: unknown, i: unknown) => (state.asked.push(["review", s, i]), state.review),
    proposeDecision: async (s: unknown, i: unknown) => (state.asked.push(["decision", s, i]), state.decision),
  } as unknown as Runner, Date.now, {
    readConfig: configFor(host, () => options.config === false ? undefined : config),
    createDraft: async () => ({ ok: false, code: "github-failed" }),
    createResearchReviewDraft: async (c: unknown, id: unknown, change: unknown) => (state.published.push(["review", c, id, change]), state.publish),
    proposalLinks: createProposalLinkStore(join(root, "proposal-links")),
    createDecisionDraft: async (c: unknown, f: unknown, id: unknown) => (state.published.push(["decision", c, f, id]), state.publish),
  } as never);
  return { host, state, root, stop: () => { stop(); return rm(root, { recursive: true, force: true }); } };
}
const change = { path: "research/0007-x.md", original: ORIGINAL, proposed: REVIEWED, patch: REVIEW_PATCH };

test("a review preview asks État-major with the person's own fields and offers a draft bound to the preview", async (t) => {
  const { host, state, root, stop } = await setup();
  t.after(stop);
  const result = await host.call(researchReviewPrepare.name, { review: REVIEW, revision: "1" });
  assert.deepEqual(state.asked, [["review", { executable: "/test/etat-major", workspace: root, project: "harbor" }, REVIEW]]);
  assert.deepEqual(result, { ok: true, patch: REVIEW_PATCH, draft: { repository: "example/project", digest: draftDigest(config, root, { ...change, patch: REVIEW_PATCH }) } });
});

test("without a publishing configuration the patch is still returned, with no offer", async (t) => {
  const { host, stop } = await setup({ config: false });
  t.after(stop);
  assert.deepEqual(await host.call(researchReviewPrepare.name, { review: REVIEW, revision: "1" }), { ok: true, patch: REVIEW_PATCH });
  assert.deepEqual(await host.call(decisionPrepare.name, { decision: DECISION, revision: "1" }), { ok: true, patch: DECISION_PATCH });
});

test("a changed settings revision asks nothing, and État-major's answers are passed on", async (t) => {
  const { host, state, stop } = await setup({ review: { ok: false, code: "stale" }, decision: { ok: false, code: "refused", message: "Field 'evidence.0': only reviewed research can back a decision" } });
  t.after(stop);
  assert.deepEqual(await host.call(researchReviewPrepare.name, { review: REVIEW, revision: "0" }), { ok: false, code: "settings-changed" });
  assert.deepEqual(await host.call(decisionPrepare.name, { decision: DECISION, revision: "0" }), { ok: false, code: "settings-changed" });
  assert.equal(state.asked.length, 0);
  assert.deepEqual(await host.call(researchReviewPrepare.name, { review: REVIEW, revision: "1" }), { ok: false, code: "stale" });
  assert.deepEqual(await host.call(decisionPrepare.name, { decision: DECISION, revision: "1" }), state.decision);
});

test("a review patch that does anything but add the review to that one record is dropped", async (t) => {
  const bad = [
    patchOf(ORIGINAL, REVIEWED.replace("status: unreviewed", "status: reviewed")),
    patchOf(ORIGINAL, REVIEWED.replace("Body", "Changed body")),
    patchOf(ORIGINAL, REVIEWED.replace("Ada Example", "Someone Else")),
    patchOf(ORIGINAL, REVIEWED.replace("2026-12-18", "2026-12-19")),
    patchOf(ORIGINAL, REVIEWED.replace("title: Timeline", "title: HACKED")),
    patchOf(ORIGINAL, REVIEWED.replace("Users want a timeline.", "Users hate timelines.")),
    patchOf(ORIGINAL, REVIEWED.replace("evidence: firsthand", "evidence: opinion")),
    patchOf(ORIGINAL, REVIEWED.replace("evidence: firsthand\n", "evidence: firsthand\n  url: https://evil.example\n")),
    patchOf(ORIGINAL, REVIEWED.replace("evidence: firsthand\n", "evidence: firsthand\n  date: 2026-01-01\n")),
    patchOf(ORIGINAL, REVIEWED.replace("  evidence: firsthand\n", "")),
    patchOf(ORIGINAL, REVIEWED.replace("- id: f1\n  text: Users want a timeline.\n", "- id: f1\n").replace("\n  evidence: firsthand", "  evidence: firsthand")),
    patchOf(ORIGINAL, REVIEWED.replace("reviewed_by:", "provenance: human\nreviewed_by:")),
    patchOf(ORIGINAL, REVIEWED, "research/0008-y.md"),
    patchOf(ORIGINAL, REVIEWED, "tasks/harbor/0001-a.md"),
    REVIEW_PATCH + added("decisions/0003-decision.md", ["x"]),
    REVIEW_PATCH.replace("diff --git a/research/0007-x.md", "diff --git a/research/0007-x.md\nrename from a"),
    patchOf(ORIGINAL, ORIGINAL),
    "garbage",
  ];
  for (const patch of bad) {
    const { host, stop } = await setup({ review: { ok: true, patch } });
    t.after(stop);
    assert.deepEqual(await host.call(researchReviewPrepare.name, { review: REVIEW, revision: "1" }), { ok: false, code: "unavailable" }, patch.slice(0, 80));
  }
});

test("a review of a record that is not in the workspace is unavailable and nothing is asked", async (t) => {
  const { host, state, stop } = await setup();
  t.after(stop);
  assert.deepEqual(await host.call(researchReviewPrepare.name, { review: { ...REVIEW, research: "0099" }, revision: "1" }), { ok: false, code: "unavailable" });
  assert.equal(state.asked.length, 0);
});

test("a decision patch must be exactly one new `proposed` decision with no decider", async (t) => {
  const bad = [
    added("decisions/0003-decision.md", DECISION_LINES.map((l) => l.replace("proposed", "approved"))),
    added("decisions/0003-decision.md", [...DECISION_LINES.slice(0, -1), "decided_by: human", "---"]),
    added("decisions/0003-decision.md", [...DECISION_LINES.slice(0, -1), "decided_on: 2026-12-18", "---"]),
    added("research/0003-decision.md", DECISION_LINES),
    added("decisions/0003-other.md", DECISION_LINES),
    DECISION_PATCH + added("decisions/0004-decision.md", DECISION_LINES),
    DECISION_PATCH + added("features/harbor/0001-x.md", ["a"]),
    patchOf(ORIGINAL, REVIEWED, "decisions/0003-decision.md"),
    added("decisions/0003-decision.md", ["no front matter"]),
    added("decisions/0003-decision.md", DECISION_LINES.map((l) => l.replace("Which timeline?", "Totally different"))),
    added("decisions/0003-decision.md", DECISION_LINES.map((l) => l.replace("chosen: Local", "chosen: Other"))),
    added("decisions/0003-decision.md", DECISION_LINES.map((l) => l.replace("rationale: Simple", "rationale: Because"))),
    added("decisions/0003-decision.md", DECISION_LINES.map((l) => l.replace("Needs credentials", "Fine"))),
    added("decisions/0003-decision.md", DECISION_LINES.map((l) => l.replace("research:0007#f1", "research:0001#f1"))),
  ];
  for (const patch of bad) {
    const { host, stop } = await setup({ decision: { ok: true, patch } });
    t.after(stop);
    assert.deepEqual(await host.call(decisionPrepare.name, { decision: DECISION, revision: "1" }), { ok: false, code: "unavailable" }, patch.slice(0, 120));
  }
});

test("a decision offer binds the destination, the workspace and the new file", async (t) => {
  const { host, root, stop } = await setup();
  t.after(stop);
  const files = parseNewFiles(DECISION_PATCH)!;
  assert.deepEqual(await host.call(decisionPrepare.name, { decision: DECISION, revision: "1" }), { ok: true, patch: DECISION_PATCH, draft: { repository: "example/project", digest: newFilesDigest("decision", config, root, files) } });
});

test("a review draft is published only for the unchanged preview, with the rebuilt file change", async (t) => {
  const { host, state, root, stop } = await setup();
  t.after(stop);
  const digest = draftDigest(config, root, change);
  assert.deepEqual(await host.call(researchReviewCreateDraft.name, { review: REVIEW, revision: "1", digest }), { ok: true, number: 41, remembered: true });
  assert.deepEqual(state.published, [["review", config, "0007", change]]);
  assert.deepEqual(await host.call(researchReviewCreateDraft.name, { review: REVIEW, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "changed" });
  assert.deepEqual(await host.call(researchReviewCreateDraft.name, { review: REVIEW, revision: "0", digest }), { ok: false, code: "changed" });
  assert.equal(state.published.length, 1);
});

test("a decision draft is published only for the unchanged preview", async (t) => {
  const { host, state, root, stop } = await setup();
  t.after(stop);
  const files = parseNewFiles(DECISION_PATCH)!;
  const digest = newFilesDigest("decision", config, root, files);
  assert.deepEqual(await host.call(decisionCreateDraft.name, { decision: DECISION, revision: "1", digest }), { ok: true, number: 41, remembered: true });
  assert.deepEqual(state.published, [["decision", config, files, "0003"]]);
  assert.deepEqual(await host.call(decisionCreateDraft.name, { decision: DECISION, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "changed" });
  // A digest made for a research import or review does not open a decision draft.
  assert.deepEqual(await host.call(decisionCreateDraft.name, { decision: DECISION, revision: "1", digest: newFilesDigest("research", config, root, files) }), { ok: false, code: "changed" });
  assert.equal(state.published.length, 1);
});

test("publishing is unavailable without a configuration, a failed preview publishes nothing, and failures use no GitHub wording", async (t) => {
  const none = await setup({ config: false });
  t.after(none.stop);
  assert.deepEqual(await none.host.call(decisionCreateDraft.name, { decision: DECISION, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "unavailable" });
  assert.deepEqual(await none.host.call(researchReviewCreateDraft.name, { review: REVIEW, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "unavailable" });
  assert.equal(none.state.asked.length, 0);
  const failed = await setup({ review: { ok: false, code: "stale" } });
  t.after(failed.stop);
  assert.deepEqual(await failed.host.call(researchReviewCreateDraft.name, { review: REVIEW, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "changed" });
  assert.equal(failed.state.published.length, 0);
  for (const [publish, expected] of [[{ ok: false, code: "base-changed" }, "base-changed"], [{ ok: false, code: "pr-closed" }, "pr-closed"], [{ ok: false, code: "github-failed" }, "github-failed"]] as const) {
    const s = await setup({ publish });
    t.after(s.stop);
    const files = parseNewFiles(DECISION_PATCH)!;
    assert.deepEqual(await s.host.call(decisionCreateDraft.name, { decision: DECISION, revision: "1", digest: newFilesDigest("decision", config, s.root, files) }), { ok: false, code: expected });
  }
});

test("the inputs are closed: no status, decider, id or extra key is accepted", () => {
  assert.equal(researchReviewPrepare.input.safeParse({ review: REVIEW, revision: "1" }).success, true);
  for (const extra of [{ status: "reviewed" }, { reviewed_by: "x" }]) assert.equal(researchReviewPrepare.input.safeParse({ review: { ...REVIEW, ...extra }, revision: "1" }).success, false);
  for (const extra of [{ status: "approved" }, { decided_by: "human" }, { decided_on: "2026-12-18" }, { id: "0003" }]) assert.equal(decisionPrepare.input.safeParse({ decision: { ...DECISION, ...extra }, revision: "1" }).success, false);
  const { reviewer: _reviewer, ...noReviewer } = REVIEW;
  const { reviewed_on: _on, ...noDate } = REVIEW;
  assert.equal(researchReviewPrepare.input.safeParse({ review: noReviewer, revision: "1" }).success, false);
  assert.equal(researchReviewPrepare.input.safeParse({ review: noDate, revision: "1" }).success, false);
  assert.equal(researchReviewPrepare.input.safeParse({ review: { ...REVIEW, reviewed_on: "2026-13-40" }, revision: "1" }).success, false);
  assert.equal(researchReviewPrepare.input.safeParse({ review: { ...REVIEW, findings: [] }, revision: "1" }).success, false);
  assert.equal(decisionPrepare.input.safeParse({ decision: { ...DECISION, evidence: ["research:7"] }, revision: "1" }).success, false);
  assert.equal(decisionPrepare.input.safeParse({ decision: { ...DECISION, alternatives: [] }, revision: "1" }).success, false);
});
