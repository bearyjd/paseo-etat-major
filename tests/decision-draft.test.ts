import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDiscoverVm } from "../client/discover-view-model.ts";
import { buildPlanningVm } from "../client/view-model.ts";
import { makeStyles } from "../client/styles.ts";
import * as contract from "../shared/discover-proposal-contract.ts";
import * as sanitize from "../shared/sanitize.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Node } from "./ui-harness.ts";

const stamp = { exportedAt: "2026-12-18T00:00:00Z", version: "0.8.0" };
const feature = (id: string, title: string, status = "proposed") => ({
  id, title, status, state: status, outcome: "Faster recovery", tasks: [], architecture: [],
});
const { features } = buildPlanningVm({ ...stamp, data: PlanningPayload.parse({
  schema: "etat-major/planning@1", version: 1, project: "app", tasks: [], components: [], sources: [], issues: [],
  features: [feature("app/1", "Time\u202eline"), feature("app/2", "Already listed"), feature("app/3", "Shipped", "accepted")],
}) });
const research = (id: string, status: string, link = "app/1") => ({
  id, title: "Study", status, provenance: "human", project: null, omitted_findings: 0, features: [link],
  findings: ["f1", "f2"].map(f => ({ id: f, text: `Claim ${id} ${f}`, source: null, source_date: null, unsourced: true })),
});
function mount(reviewed = true, sending = false) {
  const discover = buildDiscoverVm({ ...stamp, data: DiscoverPayload.parse({
    schema: "etat-major/discover@1", version: 1, query: "", issue_count: 0, omitted_decisions: 0, omitted_research: 0,
    decisions: [{ id: "0001", question: "Earlier?", status: "approved", features: ["app/2"], decided_on: "2026-12-18",
      chosen: null, rationale: null, alternatives: [], omitted_alternatives: 0, cites: [], omitted_cites: 0 }],
    research: [research("0007", reviewed ? "reviewed" : "unreviewed"), research("0008", "unreviewed"),
      research("0009", "superseded"), research("0010", "reviewed", "app/2"), research("0011", "reviewed", "app/\u202e1")],
  }) });
  const rt = hookRuntime();
  const copied: string[] = [];
  const calls: unknown[] = [];
  const sent: unknown[] = [];
  const modules = {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput", Pressable: "Pressable" },
    "@getpaseo/plugin/client": {
      useRpc: () => async (input: unknown) => { calls.push(JSON.parse(JSON.stringify(input))); return { ok: false, code: "unavailable" }; },
      usePaseo: () => ({ agents: {
        list: async () => ({ entries: [{ agent: { id: "session", labels: { "etat-major-research": "app" } } }], pageInfo: { hasMore: false } }),
        ref: (id: string) => ({ send: async (text: string) => sent.push([id, text]) }),
      } }),
    },
    "@getpaseo/plugin/client/ui": { copyText: async (v: string) => copied.push(v) },
    "../shared/discover-proposal-contract.ts": contract,
    "../shared/sanitize.ts": sanitize,
    "./controls.tsx": load("controls.tsx"),
  };
  const { DecisionPropose } = load("DecisionPropose.tsx", {
    ...modules,
    "./planning-features.ts": { usePlanningFeatures: () => features },
    "./BriefSend.tsx": load("BriefSend.tsx", { ...modules, "./research-send.ts": load("research-send.ts") }),
    "./ProposalPreview.tsx": load("ProposalPreview.tsx", modules),
  });
  const props = { styles: makeStyles(sentinelTheme, { compact: true }), revision: "1", discover,
    send: sending ? { hostId: "host", project: "app", openAgent: () => {} } : null };
  const tree = () => rt.render(DecisionPropose, props);
  const tap = (label: string) => press(tree(), label);
  const field = (label: string) => {
    const n = tree().find(n => n.type === "TextInput" && n.props.accessibilityLabel === label);
    assert.ok(n, label);
    return n.props;
  };
  const type = (label: string, s: string) => (field(label).onChangeText as (s: string) => void)(s);
  const paste = (s: string) => { type("Paste the answer", s); tap("Fill from answer"); };
  return { tree, tap, field, type, paste, copied, calls, sent, settle: () => rt.settle(DecisionPropose, props) };
}
const preview = (tree: Node[]) => tree.find(n => n.type === "Pressable" && texts(hosts(n.props.children)).includes("Preview patch"))!;
const answer = { question: "Which path?", chosen: "Local", rationale: "Fast", alternatives: [{ option: "Remote", why_not: "Slow" }], evidence: ["research:0007#f2"] };

test("only a proposed feature without a decision gets Draft decision", () => {
  const p = mount();
  const lines = texts(p.tree());
  assert.deepEqual(lines.filter(t => t.startsWith("Draft for:")), ["Draft for: Timeline (app/1)"]);
  assert.equal(lines.filter(t => t === "Draft decision").length, 1);
  assert.ok(lines.includes("Propose a decision"));
  assert.ok(lines.includes("This makes a patch that adds a proposed decision to the repo. It does not decide anything. You review and merge it, then set approved or rejected yourself."));
  assert.ok(lines.includes("Back it with findings from research you have reviewed."));
  p.tap("Draft decision");
  assert.doesNotMatch([...lines, ...texts(p.tree())].join(" "), /\b(approve|accept|dismiss)\b/i);
});

test("one tap prefills question and linked reviewed findings only, and copies their claims", () => {
  const p = mount();
  p.tap("Draft decision");
  assert.equal(p.field("Question").value, "How should we deliver Timeline?");
  assert.deepEqual(texts(p.tree()).filter(t => t.startsWith("Remove evidence")), ["Remove evidence research:0007#f1", "Remove evidence research:0007#f2"]);
  p.tap("Copy prompt");
  assert.equal(p.copied[0], p.field("Decision prompt").value);
  for (const fact of ["Timeline", "Faster recovery", "Claim 0007 f1", "research:0007#f2", "why_not"]) assert.ok(p.copied[0]!.includes(fact));
  assert.doesNotMatch(p.copied[0]!, /0008|0009|0010|0011|Earlier|\u202e/);
});

test("without reviewed evidence even a completed draft cannot preview", () => {
  const p = mount(false);
  p.tap("Draft decision");
  assert.match(texts(p.tree()).join(" "), /Review the research first/);
  assert.doesNotMatch(texts(p.tree()).join(" "), /research:|Add evidence/);
  for (const label of ["Chosen option", "Rationale", "Alternative option", "Why not"]) p.type(label, "x");
  p.tap("Add alternative");
  assert.equal(preview(p.tree()).props.disabled, true);
  p.tap("Preview patch");
  assert.deepEqual(p.calls, []);
});

test("AI draft is labelled, editable and previewed with only the selected evidence", () => {
  const p = mount();
  p.tap("Draft decision");
  p.paste(JSON.stringify(answer));
  assert.ok(texts(p.tree()).includes("AI draft, not reviewed"));
  assert.equal(p.field("Chosen option").value, "Local");
  assert.equal(p.field("Rationale").value, "Fast");
  assert.ok(texts(p.tree()).includes("Remote: Slow"));
  p.type("Rationale", "Edited");
  p.tap("Add evidence research:0007#f1");
  p.tap("Remove evidence research:0007#f1");
  p.tap("Preview patch");
  assert.deepEqual(p.calls, [{ revision: "1", decision: { ...answer, rationale: "Edited" } }]);
});

test("invalid answers name the field and leave all edits unchanged", () => {
  const p = mount();
  p.tap("Draft decision");
  p.type("Chosen option", "Keep");
  for (const [key, value] of [
    ["Answer", "{"], ["extra", { extra: true }], ["chosen", { chosen: "x".repeat(1001) }],
    ["rationale", { rationale: "hide\u202eme" }], ["why_not", { alternatives: [{ option: "x", why_not: "x\0" }] }],
    ["extra", { alternatives: [{ ...answer.alternatives[0], extra: true }] }],
    ["evidence", { evidence: ["research:0007#f3"] }], ["evidence", { evidence: ["research:0008#f1"] }],
  ] as const) {
    p.paste(typeof value === "string" ? value : JSON.stringify({ ...answer, ...value }));
    assert.equal(p.field("Chosen option").value, "Keep");
    assert.equal(p.field("Rationale").value, "");
    assert.equal(p.field("Question").value, "How should we deliver Timeline?");
    assert.ok(texts(p.tree()).some(t => t.includes(key)), key);
    assert.ok(!texts(p.tree()).includes("AI draft, not reviewed"));
    assert.ok(!texts(p.tree()).includes("Remote: Slow"));
    assert.equal(texts(p.tree()).filter(t => t.startsWith("Remove evidence")).length, 2);
  }
});

test("the labelled session receives the displayed prompt only on confirmation", async () => {
  const p = mount(true, true);
  p.tap("Draft decision");
  const prompt = p.field("Decision prompt").value;
  p.tap("Send to session");
  await p.settle();
  assert.equal(p.field("Brief to send").value, prompt);
  assert.deepEqual(p.sent, []);
  p.tap("Send brief");
  await p.settle();
  assert.deepEqual(p.sent, [["session", prompt]]);
  assert.match(texts(p.tree()).join(" "), /paste it into the decision form/);
});
