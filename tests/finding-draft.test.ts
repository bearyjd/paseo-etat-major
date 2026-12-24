import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDiscoverVm } from "../client/discover-view-model.ts";
import { citationFor, emptyForm, formProposal, freshWarning, patchCites, proposalCites, recordBlock, staleCitation, suggestedIds, type Citation } from "../client/finding-draft.ts";
import { buildPlanningVm } from "../client/view-model.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";

const read = (name: string) => readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8");
const payload = () => DiscoverPayload.parse(JSON.parse(read("harbor-discover.json")));
type Research = DiscoverPayload["research"][number];
const vmOf = (research = payload().research) => buildDiscoverVm({ data: { ...payload(), research }, exportedAt: new Date().toISOString(), version: "0.8.0" });
const edited = (change: Partial<Research>) => vmOf(payload().research.map((r, i) => (i === 0 ? { ...r, ...change } : r)));
const planning = () => buildPlanningVm({ data: PlanningPayload.parse(JSON.parse(read("harbor-0.6.json"))), exportedAt: new Date().toISOString(), version: "0.6.2" });
const cite = () => {
  const vm = vmOf();
  return citationFor(vm, vm.research[0]!, vm.research[0]!.findings[0]!)!;
};

test("only a finding of a reviewed record with a usable, unique id gives a citation", () => {
  const vm = vmOf();
  assert.deepEqual(vm.research.map((r) => r.status), ["reviewed", "unreviewed", "superseded"]);
  assert.equal(recordBlock(vm, vm.research[0]!), null);
  assert.equal(cite().ref, "research:0001#f1");
  for (const [i, word] of [[1, "unreviewed"], [2, "superseded"]] as const) {
    const row = vm.research[i]!;
    assert.match(recordBlock(vm, row)!, new RegExp(`is ${word}`));
    assert.equal(citationFor(vm, row, row.findings[0]!), null);
  }
  const first = payload().research[0]!;
  const twice = vmOf([first, first]);
  assert.match(recordBlock(twice, twice.research[0]!)!, /not unique/);
  const sameFinding = edited({ findings: [first.findings[0]!, first.findings[0]!] });
  assert.equal(citationFor(sameFinding, sameFinding.research[0]!, sameFinding.research[0]!.findings[0]!), null);
});

test("a citation is stale when its record or finding is gone, lost its review, or reads differently", () => {
  const c = cite();
  const finding = payload().research[0]!.findings[0]!;
  assert.equal(staleCitation(vmOf(), c), null);
  assert.match(staleCitation(vmOf([]), c)!, /no longer a single record/);
  assert.match(staleCitation(edited({ status: "superseded" }), c)!, /now superseded/);
  assert.match(staleCitation(edited({ findings: [] }), c)!, /no longer a single finding/);
  for (const change of [{ text: "x" }, { source: "https://example.org/other" }, { source_date: "2020-01-01" }]) {
    assert.match(staleCitation(edited({ findings: [{ ...finding, ...change }] }), c)!, /changed since you read it/);
  }
});

test("the citation counts only in a research list, in the proposals and in État-major's patch", () => {
  const c: Citation = { ...cite(), ref: "research:0004#f1", researchId: "0004" };
  assert.equal(patchCites(read("0.8-dev-roadmap-with-import.patch"), c), true, "a recorded patch");
  assert.equal(patchCites(read("0.8-dev-roadmap-with-import.patch"), cite()), false);
  assert.equal(patchCites("+outcome: long\n+- research:0004#f1\n", c), false);
  assert.equal(patchCites("+research:\n+- research:0004#f10\n", c), false);
  assert.equal(patchCites("+research:\n+- research:0001#f1\n+  - 'research:0004#f1'\n", c), true);
  assert.equal(proposalCites('{"features":[{"research":["research:0004#f1"]}]}', c), true);
  for (const text of ['{"features":[{"title":"research:0004#f1"}]}', '{"features":[null]}', "null", "{", '{"features":[{"research":["research:0004"]}]}']) assert.equal(proposalCites(text, c), false, text);
});

test("ids are suggested from the Planning export, and stay empty without one", () => {
  assert.deepEqual(suggestedIds(planning()), { feature: "0002", milestone: "m2" });
  assert.deepEqual(suggestedIds(null), { feature: "", milestone: "" });
});

test("the form names what is missing, and joins lines because État-major takes single-line text", () => {
  const ids = { feature: "0002", milestone: "m2" };
  const missing = formProposal({ ...emptyForm, kind: "milestone", featureId: "x1" }, ids, "harbor", cite());
  assert.deepEqual(missing, { ok: false, missing: "Still needed: a milestone title, a milestone outcome, a horizon, a feature ID in digits, a feature title." });
  const built = formProposal({ ...emptyForm, featureId: "0042", title: " A \"b\"\nc ", problem: "p", outcome: "o" }, ids, "harbor", cite());
  assert.ok(built.ok);
  assert.deepEqual(JSON.parse(built.text), { milestones: [], features: [{ id: "0042", title: 'A "b" c', problem: "p", outcome: "o", research: ["research:0001#f1"] }] });
  assert.ok(proposalCites(built.text, cite()));
});

const COMMIT = "a".repeat(40);
const same = { state: "unchanged" as const, reason: null, commit: COMMIT, uncommitted: false, diff: [], omitted_lines: 0 };
const altered = { ...same, state: "changed" as const, diff: ["-a", "+b"] };
const unknown = { ...same, state: "unverified" as const, reason: "not-committed" as const, commit: null };

test("a finding of a record that changed after its review, or that Git cannot vouch for, still gives a citation but warns", () => {
  for (const [changes, expected] of [[altered, /changed after its review/], [unknown, /could not be verified/], [same, null], [undefined, null]] as const) {
    const vm = edited({ review_changes: changes });
    const c = citationFor(vm, vm.research[0]!, vm.research[0]!.findings[0]!)!;
    if (expected === null) assert.equal(c.reviewWarning, null);
    else assert.match(c.reviewWarning!, expected);
    assert.equal(freshWarning(vm, cite()), c.reviewWarning);
    assert.equal(staleCitation(vm, cite()), null, "a warning is not a refusal");
  }
  assert.equal(freshWarning(vmOf([]), cite()), null);
});
