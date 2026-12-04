import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { FEATURE_CAP, buildDiscoverVm } from "../client/discover-view-model.ts";
import { findOne, findingId, globalId, localId, researchTarget } from "../client/links.ts";
import { acceptance, allTasks, citingDecisions, decisionDelivery, recordedText, taskTrace } from "../client/trace-view-model.ts";
import { buildPlanningVm } from "../client/view-model.ts";
import { INDEPENDENT_FORBIDDEN } from "./forbidden.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8"));
const rawPlanning = (name = "harbor-prs.json") => PlanningPayload.parse(read(name));
const rawDiscover = (name = "harbor-discover.json") => DiscoverPayload.parse(read(name));
const at = { exportedAt: "2026-11-25T12:00:00Z", version: "0.1.0" };
const planning = (data = rawPlanning()) => buildPlanningVm({ data, ...at });
const discover = (data = rawDiscover()) => buildDiscoverVm({ data, ...at });
const task = (vm: ReturnType<typeof planning>, id: string) => allTasks(vm).find((t) => t.task.id === id)!.task;

test("only ids in the exporter's own format become link ids", () => {
  assert.equal(localId("harbor/0001"), "harbor/0001");
  assert.equal(globalId("0001"), "0001");
  assert.equal(findingId("f1"), "f1");
  assert.deepEqual(researchTarget("research:0001#f1"), { researchId: "0001", findingId: "f1" });
  assert.deepEqual(researchTarget("research:0001"), { researchId: "0001", findingId: null });
  for (const bad of ["", "harbor", "Harbor/1", "harbor/1\n", "harbor/1 ", "harbor/‮1", "../1"]) assert.equal(localId(bad), null, JSON.stringify(bad));
  for (const bad of ["", "1a", "0001\n"]) assert.equal(globalId(bad), null, JSON.stringify(bad));
  for (const bad of ["decision:0001", "research:x#f1", "research:0001#f 1", "research:0001#f1\n"]) assert.equal(researchTarget(bad), null, JSON.stringify(bad));
  assert.deepEqual(findOne(["a", "a"], (s) => s, "a"), { kind: "many" });
  assert.deepEqual(findOne(["a"], (s) => s, "b"), { kind: "none" });
});

test("task to feature to decision to cited finding, from the recorded exports", () => {
  const p = planning();
  const trace = taskTrace(p, task(p, "harbor/0003"), discover());
  assert.equal(trace.emptyLine, null);
  assert.deepEqual(trace.features.map((f) => f.feature.id), ["harbor/0001"]);
  const decisions = trace.features[0]!.decisions!;
  const first = decisions.find((d) => d.row.id === "0001")!;
  assert.equal(first.cites[0]!.ref, "research:0001#f1");
  assert.equal(first.cites[0]!.finding!.text, "Teams look first for sensors that stopped reporting.");
  assert.equal(first.cites[0]!.finding!.sourceUrl, "https://example.org/harbor/notes/1");
  assert.equal(first.cites[0]!.researchTitle, "How do small teams monitor sensor fleets?");
  assert.equal(first.row.alternatives[0]!.option, "Show raw timestamps only");
  assert.deepEqual(decisions.map((d) => d.row.id), ["0001"], "only decisions linked to the feature");
});

test("a rejected decision linked to the feature is part of the trace and reads rejected", () => {
  const data = rawDiscover();
  data.decisions[1]!.features = ["harbor/0001"];
  const p = planning();
  const rejected = taskTrace(p, task(p, "harbor/0003"), discover(data)).features[0]!.decisions![1]!;
  assert.equal(rejected.row.tone, "rejected");
  assert.equal(rejected.row.statusText, "Status: Rejected");
  assert.equal(rejected.cites[1]!.finding!.unsourced, true);
  assert.equal(rejected.cites[1]!.needsCheck, true);
});

test("decision back to its feature and every task, with acceptance on its own line", () => {
  const p = planning();
  const delivery = decisionDelivery(discover().decisions.find((d) => d.id === "0001")!, p);
  assert.equal(delivery.emptyLine, null);
  const [feature] = delivery.features;
  assert.equal(feature!.feature!.title, "Flag silent sensors");
  assert.equal(feature!.tasks.length, 7);
  const done = feature!.tasks.find((t) => t.id === "harbor/0001")!.found!;
  assert.equal(done.acceptance.text, "Human acceptance: recorded");
  assert.equal(done.linkId, "harbor/0001");
  const draft = feature!.tasks.find((t) => t.id === "harbor/0003")!.found!;
  assert.equal(draft.acceptance.text, "Human acceptance: unverified");
  assert.equal(draft.recorded, "No delivery evidence recorded");
});

test("a merged task without acceptance is called out and never reads accepted", () => {
  const data = rawPlanning();
  const target = data.tasks.find((t) => t.id === "harbor/0003")!;
  target.evidence.merged = ["pr:12"];
  const row = task(planning(data), "harbor/0003");
  assert.deepEqual(acceptance(row), {
    accepted: false,
    text: "Human acceptance: unverified",
    warning: "Merged is not accepted: no human acceptance is recorded.",
  });
  assert.equal(recordedText(row), "Recorded evidence: Merged");
  target.evidence.accepted = ["task:harbor/0003"];
  const accepted = task(planning(data), "harbor/0003");
  assert.equal(acceptance(accepted).warning, null);
  assert.equal(recordedText(accepted), "Recorded evidence: Merged", "acceptance is not listed as delivery evidence");
});

test("missing, omitted and unrecognised citations are named and flagged", () => {
  const data = rawDiscover();
  const cite = { state: "ok" as const, status: "reviewed", provenance: "human" };
  data.decisions[0]!.cites = [
    { ref: "research:0009#f1", state: "missing", status: "", provenance: "" },
    { ...cite, ref: "research:0008#f1" },
    { ...cite, ref: "research:0001#f9" },
    { ...cite, ref: "somewhere else" },
    { ...cite, ref: "research:0001" },
  ];
  const p = planning();
  const traced = taskTrace(p, task(p, "harbor/0003"), discover(data)).features[0]!.decisions!.find((d) => d.row.id === "0001")!;
  assert.deepEqual(traced.cites.map((c) => c.note), [
    "The cited record is missing from the workspace.",
    "Research 0008 is not in this export.",
    "Finding f9 is not in this export.",
    "This citation is not in a recognised form, so it cannot be followed.",
    "The whole research record is cited, not one finding.",
  ]);
  assert.deepEqual(traced.cites.map((c) => c.needsCheck), [true, true, true, true, false]);
  assert.ok(traced.cites.every((c) => c.finding === null));
});

test("an unsourced finding needs checking even when the citation says ok", () => {
  const data = rawDiscover();
  data.research[0]!.findings[0]!.source = null;
  const p = planning();
  const traced = taskTrace(p, task(p, "harbor/0003"), discover(data)).features[0]!.decisions!.find((d) => d.row.id === "0001")!;
  assert.equal(traced.cites[0]!.finding!.unsourced, true);
  assert.equal(traced.cites[0]!.needsCheck, true);
});

test("without the Discover export, decisions are unknown rather than none", () => {
  const p = planning();
  const trace = taskTrace(p, task(p, "harbor/0003"), null);
  assert.equal(trace.features[0]!.decisions, null);
  assert.equal(trace.features[0]!.note, null);
  assert.deepEqual(trace.notices, []);
});

test("omitted records and a full feature list mark the trace as possibly incomplete", () => {
  const data = rawDiscover();
  data.omitted_decisions = 1;
  data.decisions[0]!.features = Array.from({ length: FEATURE_CAP }, (_, i) => `harbor/${i + 1}`);
  const p = planning();
  const trace = taskTrace(p, task(p, "harbor/0003"), discover(data));
  assert.ok(trace.notices.includes("1 decision is not included in this export."));
  assert.ok(trace.notices.some((n) => n.startsWith("Some decision or research records")));
  assert.ok(trace.notices.some((n) => n.startsWith("A decision lists more features")));
  const delivery = decisionDelivery(discover(data).decisions[0]!, p);
  assert.ok(delivery.notices.some((n) => n.startsWith("The export carries a limited number of features")));
  assert.ok(delivery.features.some((f) => f.note === "Not in the planning export for project harbor."));
});

test("missing links say so in both directions", () => {
  const data = rawPlanning();
  data.features[0]!.tasks = ["harbor/0001", "harbor/0099"];
  const p = planning(data);
  assert.equal(taskTrace(p, task(p, "harbor/0003"), discover()).emptyLine, "No feature in this planning export lists this task.");
  const records = rawDiscover();
  const delivery = decisionDelivery(discover(records).decisions[0]!, p);
  assert.equal(delivery.features[0]!.tasks[1]!.note, "Not in this planning export.");
  records.decisions = [];
  assert.equal(taskTrace(p, task(p, "harbor/0001"), discover(records)).features[0]!.note, "No decision in this export is linked to this feature.");
  const unlinked = rawDiscover();
  unlinked.decisions[0]!.features = [];
  assert.equal(decisionDelivery(discover(unlinked).decisions[0]!, p).emptyLine, "No feature is linked to this decision in this export.");
});

test("duplicate ids are never guessed between", () => {
  const data = rawPlanning();
  data.tasks.push({ ...data.tasks.find((t) => t.id === "harbor/0003")! });
  const p = planning(data);
  assert.match(taskTrace(p, task(p, "harbor/0003"), discover()).emptyLine!, /More than one task/);
  const records = rawDiscover();
  records.research.push({ ...records.research[0]! });
  const clean = planning();
  const traced = taskTrace(clean, task(clean, "harbor/0003"), discover(records)).features[0]!.decisions!.find((d) => d.row.id === "0001")!;
  assert.match(traced.cites[0]!.note!, /More than one research record/);
  assert.deepEqual(citingDecisions(discover(records), discover(records).research[0]!), []);
});

test("research lists the decisions that cite it", () => {
  const d = discover();
  const citing = citingDecisions(d, d.research.find((r) => r.id === "0001")!);
  assert.ok(citing.some((c) => c.row.id === "0001" && c.citedText === "Cites f1"));
});

test("hostile exports: joins stay clean and nothing hostile becomes a link", () => {
  const p = planning(rawPlanning("hostile.handcrafted.json"));
  const d = discover(rawDiscover("discover-hostile.handcrafted.json"));
  const results = [
    ...allTasks(p).map((t) => taskTrace(p, t.task, d)),
    ...d.decisions.map((row) => decisionDelivery(row, p)),
    ...d.research.map((row) => citingDecisions(d, row)),
  ];
  const walk = (x: unknown): void => {
    if (typeof x === "string") assert.doesNotMatch(x.replaceAll("\n", ""), INDEPENDENT_FORBIDDEN);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk([p, d, results]);
});
