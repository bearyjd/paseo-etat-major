import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildDiscoverVm } from "../client/discover-view-model.ts";
import * as send from "../client/research-send.ts";
import { makeStyles } from "../client/styles.ts";
import * as contract from "../shared/discover-proposal-contract.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import * as sanitize from "../shared/sanitize.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, type Node } from "./ui-harness.ts";

const feature = (n: number, status = "proposed") => ({
  id: `harbor/000${n}`, linkId: `harbor/000${n}`, title: `Timeline ${n}`, status, outcome: "Find events offline",
});
const ref = "research:0007#f1";
const good = { question: "How to build it?", chosen: "Local", rationale: "Works offline",
  alternatives: [{ option: "Cloud", why_not: "Needs connectivity" }], evidence: [ref] };

function mount(reviewed = true, extraClaims: readonly string[] = [], incomplete?: "records" | "links") {
  const data = DiscoverPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/harbor-discover.json", import.meta.url), "utf8")));
  data.decisions = [{ ...data.decisions[0]!, features: [feature(2).id] }];
  if (incomplete === "records") data.omitted_decisions = 1;
  if (incomplete === "links") data.decisions[0]!.features = Array.from({ length: 20 }, (_, i) => `harbor/${i + 30}`);
  const record = { ...data.research[0]!, id: "0007", features: [feature(1).id],
    findings: [{ ...data.research[0]!.findings[0]!, id: "f1", text: "Needs\u202e offline access" }] };
  record.findings.push(...extraClaims.map((text, index) => ({ ...record.findings[0]!, id: `f${index + 2}`, text })));
  data.research = [
    { ...record, status: reviewed ? "reviewed" : "superseded" },
    { ...record, id: "0008", status: "unreviewed", findings: [{ ...record.findings[0]!, text: "Private" }] },
    { ...record, id: "0009", status: "reviewed", features: ["harbor/00\u202e01", feature(2).id] },
  ];
  const discover = buildDiscoverVm({ data, exportedAt: "2026-12-19T00:00:00Z", version: "1" });
  const rt = hookRuntime();
  const calls: unknown[] = [], copied: string[] = [], sent: unknown[] = [];
  const agents = {
    list: async () => ({ pageInfo: {}, entries: [{ agent: { id: "session", labels: { "etat-major-research": "harbor" } } }] }),
    ref: (id: string) => ({ send: async (...args: unknown[]) => { sent.push([id, ...args]); } }),
  };
  const modules = {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput", Pressable: "Pressable" },
    "@getpaseo/plugin/client": { usePaseo: () => ({ agents }), useRpc: (c: { name: string }) => async (input: unknown) => {
      calls.push([c.name, JSON.parse(JSON.stringify(input))]); return { ok: false, code: "unavailable" };
    } },
    "@getpaseo/plugin/client/ui": { copyText: async (v: string) => void copied.push(v) },
    "../shared/discover-proposal-contract.ts": contract,
    "../shared/sanitize.ts": sanitize, "./research-send.ts": send,
    "./planning-features.ts": { usePlanningFeatures: () => [
      feature(1), feature(2), feature(3, "active"), feature(4), { ...feature(4), title: "Duplicate" },
      { ...feature(5), linkId: null }, { ...feature(6), linkId: "other/0006" },
    ] },
    "./controls.tsx": load("controls.tsx"),
  };
  const { DecisionPropose } = load("DecisionPropose.tsx", {
    ...modules, "./ProposalPreview.tsx": load("ProposalPreview.tsx", modules), "./BriefSend.tsx": load("BriefSend.tsx", modules),
  });
  const props = { styles: makeStyles(sentinelTheme, { compact: true }), revision: "1", discover,
    project: "harbor", send: { project: "harbor", hostId: "host" } };
  return { calls, copied, sent, settle: () => rt.settle(DecisionPropose, props) };
}
const input = (t: Node[], name: string) => t.find(n => n.type === "TextInput" && n.props.accessibilityLabel === name)!.props;
const change = (t: Node[], name: string, value: string) => (input(t, name).onChangeText as (v: string) => void)(value);
const preview = (t: Node[]) => t.find(n => n.type === "Pressable" && JSON.stringify(n.props.children).includes("Preview patch"))!;
const intro = "This makes a patch that adds a proposed decision to the repo. It does not decide anything. You review and merge it, then set approved or rejected yourself.";
function wording(tree: Node[]) {
  assert.ok(texts(tree).includes("Propose a decision"));
  assert.ok(texts(tree).includes(intro));
  assert.ok(texts(tree).includes("Back it with findings from research you have reviewed."));
  assert.doesNotMatch(texts(tree).filter(t => t !== intro).join(" "), /approv|accept|dismiss|recommended/i);
}

test("only the undecided proposal opens a prefilled question and reviewed evidence, with a confirmed send", async () => {
  const p = mount();
  const first = await p.settle();
  wording(first);
  assert.deepEqual(texts(first).filter(t => t.startsWith("Draft for:")), ["Draft for: Timeline 1 (harbor/0001)"]);
  assert.equal(texts(first).filter(t => t === "Draft decision").length, 1);
  press(first, "Draft decision");
  const t = await p.settle();
  wording(t);
  assert.equal(input(t, "Question").value, "How should we deliver Timeline 1?");
  assert.deepEqual(texts(t).filter(t => t.startsWith("Remove evidence")), [`Remove evidence ${ref}`]);
  const prompt = String(input(t, "Decision prompt").value);
  for (const fact of ["Timeline 1", "Find events offline", "Needs offline access", ref, "why_not"]) assert.ok(prompt.includes(fact));
  assert.doesNotMatch(prompt, /Private|0008|0009|\u202e/);
  press(t, "Copy prompt");
  press(t, "Send to session");
  const confirm = await p.settle();
  assert.deepEqual(p.copied, [prompt]);
  assert.deepEqual(p.sent, []);
  assert.equal(input(confirm, "Prompt to send").value, prompt);
  press(confirm, "Send prompt");
  await p.settle();
  assert.equal(JSON.stringify(p.sent), JSON.stringify([["session", prompt, { activeTurnBehavior: "queue" }]]));
});

test("without reviewed findings preview stays disabled even with all text filled", async () => {
  const p = mount(false);
  press(await p.settle(), "Draft decision");
  const t = await p.settle();
  assert.ok(texts(t).some(s => s.includes("Review research first")));
  assert.ok(input(t, "Question").value);
  for (const name of ["Chosen option", "Rationale", "Alternative option", "Why not"]) change(t, name, "text");
  press(await p.settle(), "Add alternative");
  const full = await p.settle();
  assert.equal(preview(full).props.disabled, true);
  press(full, "Preview patch");
  assert.deepEqual(p.calls, []);
});

test("a valid answer fills editable fields with attribution and the existing preview input", async () => {
  const p = mount();
  press(await p.settle(), "Draft decision");
  change(await p.settle(), "Paste the answer", JSON.stringify(good));
  press(await p.settle(), "Fill from answer");
  const t = await p.settle();
  wording(t);
  assert.ok(texts(t).includes("AI draft, not reviewed"));
  assert.equal(input(t, "Chosen option").value, good.chosen);
  assert.ok(texts(t).includes("Cloud: Needs connectivity"));
  change(t, "Rationale", "Changed");
  press(await p.settle(), "Preview patch");
  assert.deepEqual(p.calls, [["etat-major.decision.prepare", { decision: { ...good, rationale: "Changed" }, revision: "1" }]]);
});

test("invalid answers name the problem and preserve edits, alternatives and evidence", async () => {
  const p = mount();
  press(await p.settle(), "Draft decision");
  change(await p.settle(), "Chosen option", "Mine");
  for (const [field, value] of [
    ["answer", "{"], ["extra", { ...good, extra: 1 }], ["why_not", { ...good, alternatives: [{ option: "a", why_not: "\u202e" }] }],
    ["chosen", { ...good, chosen: "x".repeat(1001) }], ["rationale", { ...good, rationale: "hi\u0000" }],
    ["evidence", { ...good, evidence: ["research:0007#f9"] }], ["evidence", { ...good, evidence: ["research:0008#f1"] }],
    ["answer", '{"question":"x",' + JSON.stringify(good).slice(1)],
  ] as const) {
    change(await p.settle(), "Paste the answer", typeof value === "string" ? value : JSON.stringify(value));
    press(await p.settle(), "Fill from answer");
    const t = await p.settle();
    assert.equal(input(t, "Chosen option").value, "Mine");
    assert.equal(input(t, "Rationale").value, "");
    assert.equal(input(t, "Question").value, "How should we deliver Timeline 1?");
    assert.ok(texts(t).includes(`Remove evidence ${ref}`));
    assert.ok(!texts(t).includes("AI draft, not reviewed") && !texts(t).includes("Remove alternative 1"));
    assert.ok(t.some(n => n.props.accessibilityRole === "alert" && String(n.props.children).includes(field)), field);
  }
  assert.deepEqual(p.calls, []);
});

test("drafting reuses loaded features and tells the user when it includes only the first 20 findings", async () => {
  const p = mount(true, Array.from({ length: 20 }, (_, i) => `Claim ${i + 2}`));
  press(await p.settle(), "Draft decision");
  const t = await p.settle();
  assert.equal(texts(t).filter(s => s.startsWith("Remove evidence")).length, 20);
  assert.ok(texts(t).includes("Only the first 20 reviewed findings are included."));
  assert.ok(!String(input(t, "Decision prompt").value).includes("research:0007#f21"));
  assert.deepEqual(p.calls, []);
});

test("an oversized UTF-8 prompt is unavailable even when it fits the character limit", async () => {
  const p = mount(true, Array(19).fill("𠮷".repeat(2000)));
  press(await p.settle(), "Draft decision");
  const t = await p.settle();
  assert.ok(texts(t).some(s => s.includes("The prompt exceeds the sending limit")));
  assert.equal(t.some(n => n.props.accessibilityLabel === "Decision prompt"), false);
  assert.equal(texts(t).filter(s => s.startsWith("Remove evidence")).length, 20);
  assert.deepEqual([p.calls, p.sent], [[], []]);
});


test("partial decision exports cannot offer a feature as undecided", async () => {
  for (const incomplete of ["records", "links"] as const) {
    const p = mount(true, [], incomplete);
    const t = await p.settle();
    assert.ok(texts(t).some(s => s.includes("cannot show all decision links")));
    assert.ok(!texts(t).includes("Draft decision"));
    assert.ok(texts(t).includes("Write manually"));
  }
});
