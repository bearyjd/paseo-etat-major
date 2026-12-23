import { test } from "node:test";
import assert from "node:assert/strict";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { CAPS } from "../shared/sanitize.ts";
import { buildDecisionQueue, planningNeedCount, TYPE_LABELS, type ProposalState, type QueueRow } from "../client/decision-queue.ts";
import { buildDiscoverVm, type DiscoverVm } from "../client/discover-view-model.ts";
import { buildPlanningVm, EVIDENCE_KEYS, type PlanningVm } from "../client/view-model.ts";

const AT = "2026-12-17T10:00:00.000Z";
const NOW = Date.parse(AT);
const P = "netlens";

type Rungs = Partial<Record<(typeof EVIDENCE_KEYS)[number], string[]>>;
const task = (n: string, state: string, rungs: Rungs = {}) => ({
  id: `${P}/${n}`,
  title: `Task ${n}`,
  state,
  evidence: Object.fromEntries(EVIDENCE_KEYS.map((k) => [k, rungs[k] ?? "unverified"])),
});
const feature = (n: string, status = "proposed", state = "proposed") => ({
  id: `${P}/${n}`, title: `Feature ${n}`, status, state, outcome: null, tasks: [], architecture: [],
});
const sources = (status: string) => ["a", "b", "c", "d", "e", "f"].map((label) => ({ label, status }));
interface PlanIn { tasks?: object[]; features?: object[]; issues?: object[]; sources?: object[]; roadmap?: object | null }
function planning(i: PlanIn = {}): PlanningVm {
  const data = PlanningPayload.parse({
    schema: "etat-major/planning@1", version: 1, project: P, features: i.features ?? [], components: [],
    tasks: i.tasks ?? [], sources: i.sources ?? [], issues: i.issues ?? [], ...(i.roadmap === undefined ? {} : { roadmap: i.roadmap }),
  });
  return buildPlanningVm({ data, exportedAt: AT, version: "0.7.0" }, () => NOW);
}
const finding = (id: string, sourced: boolean) => ({ id, text: `Finding ${id}`, source: sourced ? "https://example.com/a" : null, source_date: sourced ? "2026-12-01" : null, unsourced: !sourced });
const research = (id: string, status: string, o: object = {}) => ({ id, title: `Research ${id}`, status, provenance: "ai-generated", project: null, findings: [], omitted_findings: 0, features: [], ...o });
const decision = (id: string, status: string, features: string[] = [], o: object = {}) => ({
  id, question: `Question ${id}?`, status, decided_on: status === "approved" ? "2026-12-10" : null, chosen: null, rationale: null,
  alternatives: [], omitted_alternatives: 0, cites: [], omitted_cites: 0, features, ...o,
});
interface DiscIn { research?: object[]; decisions?: object[]; issue_count?: number; omitted_research?: number; omitted_decisions?: number }
function discover(i: DiscIn = {}): DiscoverVm {
  const data = DiscoverPayload.parse({
    schema: "etat-major/discover@1", version: 1, research: i.research ?? [], decisions: i.decisions ?? [],
    omitted_research: i.omitted_research ?? 0, omitted_decisions: i.omitted_decisions ?? 0, issue_count: i.issue_count ?? 0, query: "",
  });
  return buildDiscoverVm({ data, exportedAt: AT, version: "0.7.0" }, () => NOW);
}
const q = (p: PlanIn | null, d: DiscIn | null, proposals: ProposalState[] = []) =>
  buildDecisionQueue(p === null ? null : planning(p), d === null ? null : discover(d), proposals);
const summary = (rows: readonly QueueRow[]) => rows.map((r) => `${r.type}:${r.kind}:${r.id}`);
const merged = { merged: ["pr:1"] };

// The live NetLens shape from the spec, section 3.
const LIVE_PLAN: PlanIn = {
  tasks: [task("0001", "draft"), task("0002", "blocked"), task("0003", "blocked"), task("0004", "blocked"), task("0005", "blocked")],
  features: [feature("0091", "proposed", "approved"), feature("0092"), feature("0093"), feature("0094")],
  sources: sources("missing"),
};
const LIVE_DISC: DiscIn = {
  decisions: [decision("0091", "approved", [`${P}/0091`])],
  research: [research("0091", "unreviewed"), research("0092", "reviewed", { findings: [finding("f1", true), finding("f2", false)] }), research("0093", "unreviewed")],
};

test("the live-shaped fixture yields exactly the rows spec section 3 lists", () => {
  const r = q(LIVE_PLAN, LIVE_DISC);
  assert.deepEqual(summary(r.rows), [
    "6:feature:netlens/0092", "6:feature:netlens/0093", "6:feature:netlens/0094",
    "7:feature:netlens/0091",
    "8:research:0091", "8:research:0093",
    "9:research:0092",
  ]);
  assert.equal(r.rows.filter((x) => x.type === 2).length, 0);
  assert.equal(r.blockedCount, 4);
  assert.equal(r.sourcesMissing, 6);
  assert.equal(r.partial, false);
  assert.equal(r.incomplete, false);
  const row7 = r.rows.find((x) => x.type === 7)!;
  assert.deepEqual(row7.reasons, ["Decision approved; the feature record still says proposed"]);
  assert.equal(row7.linkId, "netlens/0091");
  assert.deepEqual(r.rows.find((x) => x.type === 9)!.reasons, ["Reviewed, but finding f2 has no source"]);
  assert.deepEqual(r.rows.find((x) => x.id === "0091" && x.kind === "research")!.reasons, ["Research not source-reviewed (AI-generated)"]);
});

test("the queue carries no action, verdict, score, dismiss or seen field", () => {
  const r = q(LIVE_PLAN, LIVE_DISC);
  assert.deepEqual(Object.keys(r).sort(), ["blockedCount", "incomplete", "partial", "rows", "sourcesMissing"]);
  const allowed = ["detail", "id", "key", "kind", "kindLabel", "linkId", "proposal", "reasons", "title", "type", "typeLabel", "types", "url"];
  for (const row of r.rows) assert.deepEqual(Object.keys(row).sort(), allowed);
});

test("1 records error: a blocking issue fires, a non-blocking one does not", () => {
  const issue = (blocking: boolean) => ({ path: "tasks/0001.yaml", field: "state", message: "bad state", severity: "error", blocking });
  const hit = q({ issues: [issue(true)] }, null);
  assert.deepEqual(summary(hit.rows), ["1:issue:tasks/0001.yaml"]);
  assert.deepEqual(hit.rows[0]!.reasons, ["Records need fixing: bad state"]);
  assert.equal(hit.rows[0]!.linkId, null);
  assert.equal(q({ issues: [issue(false)] }, null).rows.length, 0);
});

test("2 task in review: names the first missing rungs; a task in another state is not listed", () => {
  const hit = q({ tasks: [task("0001", "review", { generated: ["c:1"], committed: ["c:2"] })] }, null);
  assert.deepEqual(summary(hit.rows), ["2:task:netlens/0001"]);
  assert.deepEqual(hit.rows[0]!.reasons, ["In review. 5 of 7 evidence items unverified: tested, reviewed, merged, and 2 more."]);
  assert.equal(hit.rows[0]!.linkId, "netlens/0001");
  for (const s of ["draft", "ready", "in-progress", "done", "blocked"]) assert.equal(q({ tasks: [task("0001", s)] }, null).rows.length, 0, s);
});

test("3 merged, not accepted: fires on the rule, not when accepted, not when merged is empty", () => {
  const hit = q({ tasks: [task("0001", "done", merged)] }, null);
  assert.deepEqual(summary(hit.rows), ["3:task:netlens/0001"]);
  assert.match(hit.rows[0]!.reasons[0]!, /^Merged, but no human acceptance is recorded\. A merged PR is not human acceptance\.$/);
  assert.equal(q({ tasks: [task("0001", "done", { ...merged, accepted: ["human:ok"] })] }, null).rows.length, 0);
  assert.equal(q({ tasks: [task("0001", "done", { merged: [] })] }, null).rows.length, 0);
});

test("a merged PR never counts as acceptance, and a blank reference is not proof", () => {
  // Merged only: the row stays. Acceptance needs an accepted reference of its own.
  assert.equal(q({ tasks: [task("0001", "done", { merged: ["pr:1"], shipped: ["rel:1"], reviewed: ["r:1"] })] }, null).rows.length, 1);
  // A reference that is blank after cleaning is not acceptance, and not a merge either.
  assert.equal(q({ tasks: [task("0001", "done", { ...merged, accepted: ["‮​"] })] }, null).rows.length, 1);
  assert.equal(q({ tasks: [task("0001", "done", { merged: ["‮"] })] }, null).rows.length, 0);
});

test("one record matching two rules gives one row carrying both reasons, in priority order", () => {
  const r = q({ tasks: [task("0001", "review", merged)] }, null);
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.rows[0]!.types, [2, 3]);
  assert.equal(r.rows[0]!.type, 2);
  assert.equal(r.rows[0]!.reasons.length, 2);
  assert.match(r.rows[0]!.reasons[0]!, /^In review/);
  assert.match(r.rows[0]!.reasons[1]!, /^Merged, but/);
});

test("4 proposal waiting: draft and open fire; merged, closed, unavailable do not; empty list means none", () => {
  const p = (state: ProposalState["state"], number: number | null = 7): ProposalState => ({ state, number, title: "Add milestone" });
  const open = q({}, null, [p("open")]);
  assert.deepEqual(summary(open.rows), ["4:proposal:7"]);
  assert.equal(open.rows[0]!.reasons[0], "Your proposal PR #7 is open. Merge it on GitHub, then pull the workspace on the host");
  assert.match(q({}, null, [p("draft")]).rows[0]!.reasons[0]!, /^Your proposal PR #7 is a draft\./);
  for (const s of ["merged", "closed", "unavailable"] as const) assert.equal(q({}, null, [p(s)]).rows.length, 0, s);
  assert.equal(q({}, null, []).rows.length, 0);
  assert.equal(buildDecisionQueue(null, null).rows.length, 0);
  assert.equal(q({}, null, [p("open", null)]).rows[0]!.reasons[0]!.startsWith("Your proposal PR is open."), true);
});

test("5 decision open: proposed and postponed fire (postponed names the date); approved, rejected, superseded do not", () => {
  const r = q({}, { decisions: [
    decision("0001", "proposed"), decision("0002", "postponed", [], { decided_on: "2026-11-30" }), decision("0003", "postponed"),
    decision("0004", "approved"), decision("0005", "rejected"), decision("0006", "superseded"),
  ] });
  assert.deepEqual(summary(r.rows), ["5:decision:0001", "5:decision:0002", "5:decision:0003"]);
  assert.deepEqual(r.rows.map((x) => x.reasons[0]), [
    "Decision open: Question 0001?", "Decision open: Question 0002? (postponed 2026-11-30)", "Decision open: Question 0003? (postponed)",
  ]);
  assert.equal(r.rows[0]!.linkId, "0001");
});

test("6 feature without a decision: fires when no decision lists it, not when one does (any status)", () => {
  const hit = q({ features: [feature("0001")] }, { decisions: [] });
  assert.deepEqual(summary(hit.rows), ["6:feature:netlens/0001"]);
  assert.deepEqual(hit.rows[0]!.reasons, ["Proposed feature with no decision recorded"]);
  for (const status of ["proposed", "approved", "rejected", "postponed", "superseded"]) {
    assert.equal(q({ features: [feature("0001")] }, { decisions: [decision("0001", status, [`${P}/0001`])] }).rows.some((x) => x.type === 6), false, status);
  }
  assert.equal(q({ features: [feature("0001", "accepted", "accepted")] }, { decisions: [] }).rows.length, 0);
});

test("7 decision approved, feature still proposed: fires; not when the feature is accepted or the decision is not approved", () => {
  const dec = (status: string) => ({ decisions: [decision("0001", status, [`${P}/0001`])] });
  assert.deepEqual(summary(q({ features: [feature("0001")] }, dec("approved")).rows), ["7:feature:netlens/0001"]);
  assert.equal(q({ features: [feature("0001", "accepted", "accepted")] }, dec("approved")).rows.length, 0);
  assert.equal(q({ features: [feature("0001")] }, dec("rejected")).rows.length, 0);
});

test("8 research unreviewed: fires; reviewed and superseded do not; a proposed feature citing it comes first", () => {
  const r = q({ features: [feature("0009")] }, { decisions: [decision("0001", "approved", [`${P}/0009`])], research: [
    research("0001", "unreviewed"), research("0002", "unreviewed", { features: [`${P}/0009`] }), research("0003", "reviewed"), research("0004", "superseded"),
    research("0005", "unreviewed", { features: [`${P}/0001`] }),
  ] });
  assert.deepEqual(summary(r.rows.filter((x) => x.kind === "research")), ["8:research:0002", "8:research:0001", "8:research:0005"]);
});

test("9 unsourced finding: fires on reviewed research with an unsourced finding; not when all are sourced; not when unreviewed", () => {
  const ok = q({}, { research: [research("0001", "reviewed", { findings: [finding("f1", true), finding("f2", true)] })] });
  assert.equal(ok.rows.length, 0);
  const two = q({}, { research: [research("0001", "reviewed", { findings: [finding("f1", false), finding("f2", false)] })] });
  assert.deepEqual(two.rows[0]!.reasons, ["Reviewed, but 2 findings have no source, starting with f1"]);
  const un = q({}, { research: [research("0001", "unreviewed", { findings: [finding("f1", false)] })] });
  assert.deepEqual(un.rows[0]!.types, [8]);
});

test("discover null: partial is true and the planning rows are kept; Discover rows are absent, not guessed", () => {
  const r = q({ ...LIVE_PLAN, tasks: [task("0001", "review")], issues: [] }, null);
  assert.equal(r.partial, true);
  assert.deepEqual(summary(r.rows), ["2:task:netlens/0001"]);
  assert.equal(r.sourcesMissing, 6);
  assert.equal(q(LIVE_PLAN, LIVE_DISC).partial, false);
  const onlyDiscover = buildDecisionQueue(null, discover(LIVE_DISC));
  assert.deepEqual(summary(onlyDiscover.rows), ["8:research:0091", "8:research:0093", "9:research:0092"]);
  assert.equal(onlyDiscover.partial, false);
});

test("sourcesMissing counts only missing sources; incomplete follows the roadmap and the Discover omissions", () => {
  const mixed = q({ sources: [{ label: "a", status: "missing" }, { label: "b", status: "ok" }] }, null);
  assert.equal(mixed.sourcesMissing, 1);
  const roadmap = (complete: boolean, omitted: object = {}) => ({ milestones: [], task_details: [], feature_details: [], complete, omitted });
  assert.equal(q({ roadmap: roadmap(true) }, null).incomplete, false);
  assert.equal(q({ roadmap: roadmap(false) }, null).incomplete, true);
  assert.equal(q({ roadmap: roadmap(true, { task_details: 3 }) }, null).incomplete, true);
  assert.equal(q({ roadmap: null }, null).incomplete, false);
  assert.equal(q({}, { omitted_decisions: 2 }).incomplete, true);
  assert.equal(q({}, { omitted_research: 1 }).incomplete, true);
});

test("ordering is fixed by group then id, and stable across shuffled input", () => {
  const plan = {
    tasks: ["0003", "0001", "0002"].map((n) => task(n, "review")),
    features: ["0094", "0092", "0093"].map((n) => feature(n)),
    issues: [{ path: "b.yaml", field: null, message: "m", severity: "error", blocking: true }, { path: "a.yaml", field: null, message: "m", severity: "error", blocking: true }],
  };
  const disc = {
    decisions: [decision("0003", "proposed"), decision("0001", "postponed"), decision("0002", "proposed")],
    research: [research("0002", "unreviewed"), research("0001", "unreviewed"), research("0003", "reviewed", { findings: [finding("f", false)] })],
  };
  const base = q(plan, disc, [{ state: "open", number: 9, title: "x" }, { state: "draft", number: 3, title: "y" }]);
  const order = summary(base.rows);
  assert.deepEqual(order.map((s) => s.split(":")[0]), ["1", "1", "2", "2", "2", "4", "4", "5", "5", "5", "6", "6", "6", "8", "8", "9"]);
  assert.deepEqual(order.slice(0, 2), ["1:issue:a.yaml", "1:issue:b.yaml"]);
  assert.deepEqual(order.slice(5, 7), ["4:proposal:3", "4:proposal:9"]);
  const rev = <T,>(a: T[]): T[] => [...a].reverse();
  const rot = <T,>(a: T[]): T[] => [...a.slice(1), a[0]!];
  for (const f of [rev, rot]) {
    const shuffled = q(
      { tasks: f(plan.tasks), features: f(plan.features), issues: f(plan.issues) },
      { decisions: f(disc.decisions), research: f(disc.research) },
      f([{ state: "open", number: 9, title: "x" }, { state: "draft", number: 3, title: "y" }] as ProposalState[]),
    );
    assert.deepEqual(shuffled.rows, base.rows);
  }
});

test("duplicate displayed ids keep separate rows with unique keys", () => {
  const r = q({ tasks: [task("0001", "review"), task("0001", "review")] }, null);
  assert.equal(r.rows.length, 2);
  assert.equal(new Set(r.rows.map((x) => x.key)).size, 2);
});

test("a record without a valid link id carries linkId null, never its raw id", () => {
  const r = q({ tasks: [{ ...task("0001", "review"), id: "not a valid/id <x>" }], features: [{ ...feature("0001"), id: "bad id" }] }, { decisions: [{ ...decision("12ab", "proposed") }], research: [research("x-1", "unreviewed")] });
  assert.equal(r.rows.length, 4);
  for (const row of r.rows) assert.equal(row.linkId, null, row.kind);
});

test("hostile text is cleaned and capped in titles and reasons, even from a hand-built view model", () => {
  const evil = `‮AB\u0007C​${"x".repeat(5000)}`;
  const check = (s: string, cap: number) => {
    assert.doesNotMatch(s, /[‮\u0007​]/);
    assert.ok([...s].length <= cap, `${[...s].length} > ${cap}`);
  };
  // Through the real builders.
  const real = q({ tasks: [{ ...task("0001", "review"), title: evil }], issues: [{ path: evil, field: null, message: evil, severity: "e", blocking: true }] },
    { decisions: [decision("0001", "proposed", [], { question: evil })] }, [{ state: "open", number: 1, title: evil }]);
  assert.equal(real.rows.length, 4);
  for (const row of real.rows) { check(row.title, CAPS.title); check(row.id, CAPS.ref); for (const s of row.reasons) check(s, CAPS.prose); }
  // A view model that skipped cleaning is still cleaned here.
  const vm = planning({ tasks: [task("0001", "review")] });
  const dirty = { ...vm, lanes: vm.lanes.map((l) => ({ ...l, tasks: l.tasks.map((t) => ({ ...t, title: evil, id: evil })) })) };
  const out = buildDecisionQueue(dirty, null);
  check(out.rows[0]!.title, CAPS.title);
  check(out.rows[0]!.id, CAPS.ref);
  assert.ok(out.rows[0]!.title.endsWith("…"));
});

test("the discover view model status texts the queue reads still match what it produces", () => {
  const d = discover({
    decisions: ["proposed", "approved", "rejected", "postponed", "superseded"].map((s, i) => decision(`000${i}`, s)),
    research: [research("0001", "unreviewed"), research("0002", "reviewed"), research("0003", "superseded")],
  });
  assert.deepEqual(d.decisions.map((x) => x.statusText), ["Status: Proposed (not decided)", "Status: Approved", "Status: Rejected", "Status: Postponed", "Status: Superseded"]);
  assert.deepEqual(d.research.map((x) => x.statusText), ["Status: Unreviewed", "Status: Reviewed", "Status: Superseded"]);
  assert.equal(d.research[0]!.provenanceText, "Provenance: AI-generated");
  assert.equal(d.decisions[0]!.dateText, "No decision date");
});

test("the module stays pure: no React, no server, no component imports", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../client/decision-queue.ts", import.meta.url), "utf8");
  const specs = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(specs.sort(), ["../shared/sanitize.ts", "./discover-view-model.ts", "./links.ts", "./merged-note.ts", "./view-model.ts"]);
});

// Slice 4: which detail a proposal row opens, and the planning-only count the sidebar uses.
test("4 proposal rows say which record they open; a subject that is not a plain scoped id opens nothing", () => {
  const p = (o: Partial<ProposalState>): ProposalState => ({ state: "open", number: 7, title: "Add milestone", ...o });
  const review = q({}, null, [p({ kind: "review", subject: `${P}/0012` })]).rows[0]!;
  assert.deepEqual([review.proposal, review.linkId], ["review", `${P}/0012`]);
  const move = q({}, null, [p({ kind: "milestone", subject: `${P}/m1` })]).rows[0]!;
  assert.deepEqual([move.proposal, move.linkId], ["milestone", `${P}/m1`]);
  for (const subject of ["../../etc/passwd", "<script>alert(1)</script>", "a/b c", "x".repeat(300), "‮/1", ""]) {
    const hostile = q({}, null, [p({ kind: "review", subject, title: `‮evil\u0007 ${subject}` })]).rows[0]!;
    assert.equal(hostile.linkId, null, subject);
    assert.equal(hostile.proposal, null, subject);
    assert.doesNotMatch(hostile.title, /[‮\u0007]/);
  }
  assert.equal(q({}, null, [p({})]).rows[0]!.proposal, null);
  assert.equal(q({ tasks: [task("0001", "ready")] }, null).rows.length, 0);
});

test("merged, closed and unavailable proposals never become rows, whatever record they name", () => {
  for (const state of ["merged", "closed", "unavailable"] as const) {
    assert.equal(q({}, null, [{ state, number: 3, title: "x", kind: "review", subject: `${P}/0012` }]).rows.length, 0, state);
  }
});

// Proposals that no detail screen follows: their row opens the pull request.
const PULL = "https://github.com/example/project/pull/7";
const FOLLOWED: [ProposalState["kind"] & string, readonly ("acceptance" | "depends_on")[] | undefined, string][] = [
  ["decision", undefined, "decision proposal"], ["source-review", undefined, "source review"], ["brainstorm", undefined, "Brainstorm proposal"],
  ["task", ["acceptance"], "acceptance list edit"], ["task", ["depends_on"], "dependency edit"], ["task", ["acceptance", "depends_on"], "acceptance list and dependency edit"], ["feature", ["acceptance"], "acceptance list edit"],
];
test("4 followed proposals: each kind is named, opens its pull request, and never reads as accepted", () => {
  for (const [kind, fields, name] of FOLLOWED) {
    const p = (state: ProposalState["state"]): ProposalState => ({ state, number: 7, title: "T", kind, subject: "0003", url: PULL, ...(fields ? { fields } : {}) });
    const row = q({}, null, [p("draft")]).rows[0]!;
    assert.deepEqual([row.type, row.kindLabel, row.url, row.linkId, row.proposal], [4, "Proposal", PULL, null, null], name);
    assert.deepEqual(row.reasons, [`Your ${name} PR #7 is a draft. Merge it on GitHub, then pull the workspace on the host. A merged PR is not human acceptance`]);
    assert.match(q({}, null, [p("open")]).rows[0]!.reasons[0]!, / PR #7 is open\./);
    for (const state of ["merged", "closed"] as const) assert.equal(q({}, null, [p(state)]).rows.length, 0, state);
    const unknown = q({}, null, [p("unavailable")]).rows[0]!.reasons;
    assert.deepEqual(unknown, [`The status of your ${name} PR #7 could not be read. Open it on GitHub to check`]);
    assert.doesNotMatch(unknown[0]!, /merged|closed|open\.|draft/i);
  }
});

test("4 followed proposals: only a plain GitHub pull request address is ever opened", () => {
  for (const url of [undefined, "", "javascript:alert(1)", "http://github.com/a/b/pull/1", "https://github.com.evil.example/a/b/pull/1", "https://github.com/a/b/pull/1?x=1", "https://github.com/a/b/pull/0", `${PULL}\n`, "https://github.com/a/../pull/1"]) {
    assert.equal(q({}, null, [{ state: "open", number: 7, title: "T", kind: "decision", subject: "0003", ...(url === undefined ? {} : { url }) }]).rows[0]!.url, null, url);
  }
});

test("planningNeedCount counts rows of types 1 to 3 only, from the Planning export alone", () => {
  const issue = { path: "tasks/0001.yaml", field: "state", message: "bad", severity: "error", blocking: true };
  const plan = planning({ tasks: [task("0001", "review"), task("0002", "done", merged), task("0003", "ready")], issues: [issue], features: [feature("0092")] });
  assert.equal(planningNeedCount(plan), 3);
  assert.equal(planningNeedCount(null), 0);
  // The same number as the card's types 1 to 3, with Discover rows and a proposal PR added.
  const full = buildDecisionQueue(plan, discover({ decisions: [decision("0050", "proposed")], research: [research("0091", "unreviewed")] }),
    [{ state: "open", number: 4, title: "t", kind: "review", subject: `${P}/0003` }]);
  assert.equal(full.rows.length, 3 + 1 + 1 + 1 + 1);
  assert.equal(full.rows.filter((r) => r.type <= 3).length, planningNeedCount(plan));
});

test("every row carries its record id, a kind label that is not the reason, and the date or finding count the view model has", () => {
  const r = q(LIVE_PLAN, LIVE_DISC, [{ kind: "review", subject: `${P}/0003`, number: 17, state: "open", title: "Review 0003" }]);
  assert.deepEqual(r.rows.map((x) => `${x.kindLabel}|${x.id}|${x.detail}`), [
    "Proposal|17|",
    "Feature|netlens/0092|", "Feature|netlens/0093|", "Feature|netlens/0094|", "Feature|netlens/0091|",
    "Research|0091|0 findings", "Research|0093|0 findings", "Research|0092|2 findings, 1 unsourced",
  ]);
  for (const x of r.rows) {
    assert.ok(!Object.values(TYPE_LABELS).includes(x.kindLabel));
    assert.equal(x.typeLabel, TYPE_LABELS[x.type], "typeLabel keeps its meaning");
  }
  const d = q({}, { decisions: [decision("0050", "proposed")] });
  assert.equal(d.rows[0]!.kindLabel, "Decision");
  assert.equal(d.rows[0]!.id, "0050");
  assert.equal(d.rows[0]!.detail, "No decision date");
  const t = q({ tasks: [task("0001", "review")] }, null);
  assert.deepEqual([t.rows[0]!.kindLabel, t.rows[0]!.id], ["Task", "netlens/0001"]);
  const issue = q({ issues: [{ path: "tasks/0001.yaml", field: "state", message: "bad", severity: "error", blocking: true }] }, null);
  assert.deepEqual([issue.rows[0]!.kindLabel, issue.rows[0]!.id], ["Records error", "tasks/0001.yaml"]);
});

test("rows with identical titles stay distinguishable by id, and a hostile or long id, title or detail is sanitized and capped", () => {
  const same = q({}, { research: [research("0091", "unreviewed", { title: "ChatGPT research" }), research("0093", "unreviewed", { title: "ChatGPT research" })] });
  assert.deepEqual(same.rows.map((x) => [x.title, x.id]), [["ChatGPT research", "0091"], ["ChatGPT research", "0093"]]);
  const evil = q({}, { research: [research("00\u202e91\u0007" + "9".repeat(400), "unreviewed", { title: "T\u202e" + "t".repeat(500) })] }).rows[0]!;
  assert.doesNotMatch(evil.id + evil.title, /[\u202e\u0007]/u);
  assert.ok(evil.id.length <= CAPS.ref && evil.title.length <= CAPS.title);
});
