import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { makeStyles } from "../client/styles.ts";
import * as contract from "../shared/discover-proposal-contract.ts";
import * as sanitize from "../shared/sanitize.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { assertActionsBeforePatch, assertOnlyCopy, assertPatchSelectable } from "./patch-layout-check.ts";
import { hookRuntime, load, press, texts, type Node, type Props } from "./ui-harness.ts";

const { followNote } = load("NextSteps.tsx") as { followNote: (remembered: boolean) => string };
const DIGEST = "a".repeat(64);
const PATCH = "diff --git a/research/0007-x.md b/research/0007-x.md\n--- a/research/0007-x.md\n+++ b/research/0007-x.md\n@@ -1 +1,2 @@\n a\n+reviewed_by: Ada\n";
const OK = { ok: true, patch: PATCH, draft: { repository: "example/project", digest: DIGEST } };
const styles = makeStyles(sentinelTheme, { compact: true });

function mount(file: string, name: string, props: Props, answers: Record<string, unknown>) {
  const rt = hookRuntime();
  const calls: [string, unknown][] = [];
  const copied: string[] = [];
  const mod = load(file, {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput", Pressable: "Pressable" },
    "@getpaseo/plugin/client": { useRpc: (c: { name: string }) => async (input: unknown) => (calls.push([c.name, JSON.parse(JSON.stringify(input))]), answers[c.name]) },
    "@getpaseo/plugin/client/ui": { copyText: async (v: string) => void copied.push(v) },
    "../shared/discover-proposal-contract.ts": contract,
    "../shared/sanitize.ts": sanitize,
    "./controls.tsx": load("controls.tsx"),
    "./NextSteps.tsx": load("NextSteps.tsx"),
    "./ProposalPreview.tsx": load("ProposalPreview.tsx", { "react-native": { Text: "Text", View: "View" }, "../shared/sanitize.ts": sanitize, "./controls.tsx": load("controls.tsx") }),
  });
  return { calls, copied, settle: () => rt.settle(mod[name], props) };
}
const input = (tree: Node[], label: string) => {
  const node = tree.find((n) => n.type === "TextInput" && n.props.accessibilityLabel === label);
  assert.ok(node, `no field ${label}`);
  return (value: string) => (node.props.onChangeText as (v: string) => void)(value);
};
const has = (tree: Node[], label: string) => tree.some((n) => n.type === "Pressable" && texts(tree.filter((c) => c !== n)).length >= 0 && JSON.stringify(n.props.children).includes(JSON.stringify(label).slice(1, -1)));
const labels = (tree: Node[]) => tree.filter((n) => n.type === "TextInput").map((n) => String(n.props.accessibilityLabel));

const row = {
  key: "r0", id: "0007", linkId: "0007", title: "Timeline", status: "unreviewed", statusText: "Status: Unreviewed", provenanceText: "x", needsCheck: true, project: "harbor",
  findings: [
    { key: "f0", id: "f1", linkId: "f1", text: "Users want a timeline.", unsourced: false, kindText: null, sourceUrl: "https://example.com/a", sourceDate: "2026-11-02" },
    { key: "f1", id: "f2", linkId: "f2", text: "Recovery rows.", unsourced: false, kindText: null, sourceUrl: "https://example.com/b", sourceDate: null },
    { key: "f2", id: "f3", linkId: "f3", text: "No link.", unsourced: true, kindText: null, sourceUrl: null, sourceDate: null },
  ],
  findingsText: "3 findings", features: [], omitted: [],
};
const review = (answers: Record<string, unknown> = { "etat-major.research.review-prepare": OK, "etat-major.research.review-create-draft": { ok: true, number: 41, remembered: true } }, r: unknown = row) =>
  mount("ResearchReview.tsx", "ResearchReview", { styles, row: r, revision: "1" }, answers);

async function fill(p: ReturnType<typeof review>) {
  press(await p.settle(), "Record a source review");
  input(await p.settle(), "Reviewer name")("Ada Example");
  input(await p.settle(), "Review date (YYYY-MM-DD)")("2026-12-18");
  press(await p.settle(), "Finding f1: firsthand");
}

test("the review form is closed until asked, nothing is prefilled and nothing is sent", async () => {
  const p = review();
  const first = await p.settle();
  assert.ok(!first.some((n) => n.type === "TextInput"));
  press(first, "Record a source review");
  const open = await p.settle();
  const name = open.find((n) => n.props.accessibilityLabel === "Reviewer name")!;
  const date = open.find((n) => n.props.accessibilityLabel === "Review date (YYYY-MM-DD)")!;
  assert.equal(name.props.value, "");
  assert.equal(date.props.value, "");
  assert.ok(texts(open).some((t) => t.includes("You type the reviewer name and the date yourself")));
  assert.ok(texts(open).some((t) => t.includes("never sets the record to reviewed")));
  assert.equal(p.calls.length, 0);
});

test("the preview needs the person's name, a real date and a checked finding, and sends exactly what was typed", async () => {
  const p = review();
  press(await p.settle(), "Record a source review");
  let tree = await p.settle();
  const disabled = (t: Node[]) => t.find((n) => n.type === "Pressable" && JSON.stringify(n.props.children).includes("Preview patch"))!.props.disabled;
  assert.equal(disabled(tree), true);
  input(tree, "Reviewer name")("Ada Example");
  input(await p.settle(), "Review date (YYYY-MM-DD)")("2026-13-45");
  press(await p.settle(), "Finding f1: firsthand");
  tree = await p.settle();
  assert.equal(disabled(tree), true);
  input(tree, "Review date (YYYY-MM-DD)")("2026-12-18");
  tree = await p.settle();
  assert.equal(disabled(tree), false);
  press(tree, "Preview patch");
  await p.settle();
  assert.deepEqual(p.calls, [["etat-major.research.review-prepare", { review: { research: "0007", reviewer: "Ada Example", reviewed_on: "2026-12-18", findings: [{ id: "f1", evidence: "firsthand" }] }, revision: "1" }]]);
});

test("a finding with a source URL but no date asks for the date the person found; a dated one and an unsourced one do not", async () => {
  const p = review();
  await fill(p);
  let tree = await p.settle();
  assert.deepEqual(labels(tree).filter((l) => l.startsWith("Source date")), []);
  press(tree, "Finding f2: author");
  tree = await p.settle();
  assert.deepEqual(labels(tree).filter((l) => l.startsWith("Source date")), ["Source date for f2 (YYYY-MM-DD)"]);
  const previewDisabled = tree.find((n) => n.type === "Pressable" && JSON.stringify(n.props.children).includes("Preview patch"))!.props.disabled;
  assert.equal(previewDisabled, true);
  input(tree, "Source date for f2 (YYYY-MM-DD)")("2026-11-20");
  press(await p.settle(), "Preview patch");
  await p.settle();
  assert.deepEqual((p.calls[0]![1] as { review: { findings: unknown } }).review.findings, [{ id: "f1", evidence: "firsthand" }, { id: "f2", evidence: "author", date: "2026-11-20" }]);
  // The unsourced finding offers no evidence class: it stays unverified.
  assert.ok(!has(tree, "Finding f3: firsthand"));
  assert.ok(texts(tree).some((t) => t.includes("f3 has no source URL")));
});

test("choosing unverified sends no date, and choosing the same class again unchecks the finding", async () => {
  const p = review();
  await fill(p);
  press(await p.settle(), "Finding f2: author");
  input(await p.settle(), "Source date for f2 (YYYY-MM-DD)")("2026-11-20");
  press(await p.settle(), "Finding f2: unverified");
  press(await p.settle(), "Finding f1: firsthand");
  const tree = await p.settle();
  assert.deepEqual(labels(tree).filter((l) => l.startsWith("Source date")), []);
  press(tree, "Finding f1: secondhand");
  press(await p.settle(), "Preview patch");
  await p.settle();
  assert.deepEqual((p.calls[0]![1] as { review: { findings: unknown } }).review.findings, [{ id: "f1", evidence: "secondhand" }, { id: "f2", evidence: "unverified" }]);
});

test("the patch is shown as text, copied only on request, and a draft needs its own click on the unchanged preview", async () => {
  const p = review();
  await fill(p);
  press(await p.settle(), "Preview patch");
  const shown = await p.settle();
  assert.ok(texts(shown).includes(PATCH));
  assert.ok(texts(shown).some((t) => t.includes("status stays unreviewed")));
  assert.equal(p.copied.length, 0);
  press(shown, "Copy Git patch");
  await p.settle();
  assert.deepEqual(p.copied, [PATCH]);
  assert.equal(p.calls.length, 1);
  assert.ok(texts(shown).some((t) => t.includes("example/project")));
  press(shown, "Create draft PR");
  const done = await p.settle();
  assert.deepEqual(p.calls[1], ["etat-major.research.review-create-draft", { review: { research: "0007", reviewer: "Ada Example", reviewed_on: "2026-12-18", findings: [{ id: "f1", evidence: "firsthand" }] }, revision: "1", digest: DIGEST }]);
  assert.ok(texts(done).some((t) => t.includes("Draft pull request #41") && t.includes(followNote(true))));
  const unsaved = review({ "etat-major.research.review-prepare": OK, "etat-major.research.review-create-draft": { ok: true, number: 41, remembered: false } });
  await fill(unsaved);
  press(await unsaved.settle(), "Preview patch");
  press(await unsaved.settle(), "Create draft PR");
  assert.ok(texts(await unsaved.settle()).some((t) => t.includes("Draft pull request #41") && t.includes(followNote(false))));
});

test("editing any field after a preview removes the preview and its draft button", async () => {
  const p = review();
  await fill(p);
  press(await p.settle(), "Preview patch");
  assert.ok(has(await p.settle(), "Create draft PR"));
  input(await p.settle(), "Reviewer name")("Ada E.");
  const tree = await p.settle();
  assert.ok(!has(tree, "Create draft PR"));
  assert.ok(!texts(tree).includes(PATCH));
});

test("without a publishing offer there is no draft button", async () => {
  const p = review({ "etat-major.research.review-prepare": { ok: true, patch: PATCH } });
  await fill(p);
  press(await p.settle(), "Preview patch");
  const tree = await p.settle();
  assert.ok(texts(tree).includes(PATCH));
  assert.ok(!has(tree, "Create draft PR"));
});

test("each refusal has its own plain sentence, and an old exporter is told to update", async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ ok: false, code: "exporter-too-old" }, "needs État-major 0.8.0 or newer"],
    [{ ok: false, code: "stale" }, "changed after this export"],
    [{ ok: false, code: "refused", message: "Field 'findings.0.date': a person must supply the source date" }, "Field 'findings.0.date': a person must supply the source date"],
    [{ ok: false, code: "settings-changed" }, "settings changed"],
    [{ ok: false, code: "unavailable" }, "could not be prepared"],
  ];
  for (const [reply, expected] of cases) {
    const p = review({ "etat-major.research.review-prepare": reply });
    await fill(p);
    press(await p.settle(), "Preview patch");
    const tree = await p.settle();
    assert.ok(texts(tree).some((t) => t.includes(expected)), expected);
    assert.ok(!has(tree, "Copy Git patch"));
  }
});

test("a failed draft says why in plain words, and a rejected call is reported", async () => {
  for (const [code, expected] of [["changed", "changed since the preview"], ["base-changed", "default branch changed"], ["pr-closed", "closed"], ["github-failed", "GitHub could not"], ["unavailable", "not configured"]] as const) {
    const p = review({ "etat-major.research.review-prepare": OK, "etat-major.research.review-create-draft": { ok: false, code } });
    await fill(p);
    press(await p.settle(), "Preview patch");
    press(await p.settle(), "Create draft PR");
    assert.ok(texts(await p.settle()).some((t) => t.includes(expected)), code);
  }
});

test("a superseded or ambiguous record offers no review", async () => {
  for (const r of [{ ...row, status: "superseded" }, { ...row, linkId: null }]) {
    const tree = await review(undefined, r).settle();
    assert.ok(!has(tree, "Record a source review"));
    assert.ok(texts(tree).some((t) => t.includes("cannot be reviewed")));
  }
});

const decision = (answers: Record<string, unknown> = { "etat-major.decision.prepare": OK, "etat-major.decision.create-draft": { ok: true, number: 52, remembered: true } }) =>
  mount("DecisionPropose.tsx", "DecisionPropose", { styles, revision: "1", discover: { research: [], decisions: [], decisionLinksComplete: true } }, answers);

async function fillDecision(p: ReturnType<typeof decision>, opened = false) {
  if (!opened) press(await p.settle(), "Write manually");
  input(await p.settle(), "Question")("Which timeline?");
  input(await p.settle(), "Chosen option")("Local");
  input(await p.settle(), "Rationale")("Simple");
  input(await p.settle(), "Alternative option")("Cloud");
  input(await p.settle(), "Why not")("Needs credentials");
  press(await p.settle(), "Add alternative");
  input(await p.settle(), "Research reference, for example research:0007#f1")(" research:0007#f1 ");
  press(await p.settle(), "Add evidence");
}

test("the decision form says it only proposes, sends the fields as typed, and never sends a status, decider or id", async () => {
  const p = decision();
  press(await p.settle(), "Write manually");
  const open = await p.settle();
  assert.ok(texts(open).some((t) => t.includes("Back it with findings from research you have reviewed.")));
  assert.ok(texts(open).some((t) => t.includes("You review and merge it, then set approved or rejected yourself.")));
  press(open, "Preview patch");
  assert.equal(p.calls.length, 0);
  await fillDecision(p, true);
  press(await p.settle(), "Preview patch");
  const shown = await p.settle();
  assert.deepEqual(p.calls, [["etat-major.decision.prepare", { decision: { question: "Which timeline?", chosen: "Local", rationale: "Simple", alternatives: [{ option: "Cloud", why_not: "Needs credentials" }], evidence: ["research:0007#f1"] }, revision: "1" }]]);
  assert.ok(texts(shown).includes(PATCH));
  press(shown, "Copy Git patch");
  await p.settle();
  assert.deepEqual(p.copied, [PATCH]);
  press(shown, "Create draft PR");
  assert.ok(texts(await p.settle()).some((t) => t.includes("Draft pull request #52") && t.includes(followNote(true))));
  assert.deepEqual(p.calls[1]![0], "etat-major.decision.create-draft");
});

test("an evidence reference that is not a research reference is not added, and an alternative needs both fields", async () => {
  const p = decision();
  press(await p.settle(), "Write manually");
  input(await p.settle(), "Research reference, for example research:0007#f1")("https://example.com");
  press(await p.settle(), "Add evidence");
  const after = await p.settle();
  assert.deepEqual(texts(after).filter((t) => t.includes("example.com")), []);
  assert.equal(after.find((n) => n.type === "Pressable" && JSON.stringify(n.props.children).includes("Add evidence"))!.props.disabled, true);
  input(await p.settle(), "Alternative option")("Cloud");
  const tree = await p.settle();
  assert.equal(tree.find((n) => n.type === "Pressable" && JSON.stringify(n.props.children).includes("Add alternative"))!.props.disabled, true);
});

test("a decision refusal shows État-major's field, and an old exporter is told to update", async () => {
  const refused = decision({ "etat-major.decision.prepare": { ok: false, code: "refused", message: "Field 'evidence.0': only reviewed research can back a decision" } });
  await fillDecision(refused);
  press(await refused.settle(), "Preview patch");
  assert.ok(texts(await refused.settle()).some((t) => t.includes("Field 'evidence.0': only reviewed research can back a decision")));
  const old = decision({ "etat-major.decision.prepare": { ok: false, code: "exporter-too-old" } });
  await fillDecision(old);
  press(await old.settle(), "Preview patch");
  assert.ok(texts(await old.settle()).some((t) => t.includes("0.8.0 or newer")));
});

test("neither screen fills in a name or a date, and neither imports a clock", () => {
  for (const file of ["ResearchReview.tsx", "DecisionPropose.tsx", "ProposalPreview.tsx"]) {
    const src = readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /new Date|Date\.now|toISOString|username|hostname|process\.env/, file);
    assert.doesNotMatch(src, /\bstatus:\s*["']reviewed|decided_by|decided_on/, file);
  }
});

test("the review patch screen puts Create draft PR, Copy and the confirmation before the patch, and only Copy without publishing", async () => {
  const p = review();
  await fill(p);
  press(await p.settle(), "Preview patch");
  const shown = await p.settle();
  assertActionsBeforePatch(shown, { primary: "Create draft PR", patch: PATCH, before: ["Copy Git patch"] });
  assert.ok(texts(shown).indexOf("Create draft PR") < texts(shown).indexOf("Copy Git patch"));
  assertPatchSelectable(shown, PATCH);
  press(shown, "Copy Git patch");
  const copied = await p.settle();
  const confirmation = texts(copied)[texts(copied).indexOf("Copy Git patch") + 1]!;
  assert.ok(/copied/i.test(confirmation), confirmation);
  assertActionsBeforePatch(copied, { primary: "Create draft PR", lastAction: "Copy Git patch", confirmation, patch: PATCH });

  const q = review({ "etat-major.research.review-prepare": { ok: true, patch: PATCH } });
  await fill(q);
  press(await q.settle(), "Preview patch");
  const plain = await q.settle();
  assertOnlyCopy(plain);
  assertActionsBeforePatch(plain, { primary: "Copy Git patch", patch: PATCH });
  press(plain, "Copy Git patch");
  const after = await q.settle();
  const line = texts(after)[texts(after).indexOf("Copy Git patch") + 1]!;
  assertActionsBeforePatch(after, { primary: "Copy Git patch", confirmation: line, patch: PATCH });
  assertPatchSelectable(after, PATCH);
});
