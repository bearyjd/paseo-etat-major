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

function mount(reviewed = true, extraClaims: readonly string[] = [], incomplete?: "records" | "links", changes?: DiscoverPayload["research"][number]["review_changes"]) {
  const data = DiscoverPayload.parse(JSON.parse(readFileSync(new URL("../fixtures/exports/harbor-discover.json", import.meta.url), "utf8")));
  data.decisions = [{ ...data.decisions[0]!, features: [feature(2).id] }];
  if (incomplete === "records") data.omitted_decisions = 1;
  if (incomplete === "links") data.decisions[0]!.features = Array.from({ length: 20 }, (_, i) => `harbor/${i + 30}`);
  const record = { ...data.research[0]!, id: "0007", features: [feature(1).id],
    findings: [{ ...data.research[0]!.findings[0]!, id: "f1", text: "Needs\u202e offline access" }] };
  record.findings.push(...extraClaims.map((text, index) => ({ ...record.findings[0]!, id: `f${index + 2}`, text })));
  data.research = [
    { ...record, status: reviewed ? "reviewed" : "superseded", ...(changes ? { review_changes: changes } : {}) },
    { ...record, id: "0008", status: "unreviewed", findings: [{ ...record.findings[0]!, text: "Private" }] },
    { ...record, id: "0009", status: "reviewed", features: ["harbor/00\u202e01", feature(2).id] },
  ];
  const discover = buildDiscoverVm({ data, exportedAt: "2026-12-19T00:00:00Z", version: "1" });
  const rt = hookRuntime();
  const calls: unknown[] = [], copied: string[] = [], sent: unknown[] = [];
  const reads: unknown[] = [];
  const session = { id: "session", title: "Research\u202e desk", labels: { "etat-major-research": "harbor" } };
  const sdk = {
    matches: [session], messageId: "", agentId: session.id, failSend: false,
    hold: undefined as Promise<void> | undefined,
    snapshot: { ...session, status: "idle" } as null | (typeof session & { status: string; nextTurnPending?: boolean }),
    activeSegmentStartSeq: undefined as number | undefined,
    rows: (messageId: string): unknown[] => [promptRow(messageId), replyRow(JSON.stringify(good))],
  };
  const agents = {
    list: async () => ({ pageInfo: {}, entries: sdk.matches.map(agent => ({ agent })) }),
    ref: (id: string) => ({
      id,
      send: async (text: string, options: { messageId: string }) => {
        await sdk.hold;
        if (sdk.failSend) throw new Error("hidden failure");
        sdk.messageId = options.messageId;
        sent.push([id, text, options]);
      },
      timeline: { refetch: async (options: unknown) => {
        reads.push([id, options]);
        return { agentId: sdk.agentId, agent: sdk.snapshot, activeSegmentStartSeq: sdk.activeSegmentStartSeq, entries: sdk.rows(sdk.messageId) };
      } },
    }),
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
    ...modules, "./ProposalPreview.tsx": load("ProposalPreview.tsx", modules),
  });
  const props = { styles: makeStyles(sentinelTheme, { compact: true }), revision: "1", discover,
    project: "harbor", hostId: "host" };
  return { calls, copied, sent, reads, sdk, session, unmount: rt.unmount, settle: () => rt.settle(DecisionPropose, props) };
}
const input = (t: Node[], name: string) => t.find(n => n.type === "TextInput" && n.props.accessibilityLabel === name)!.props;
const change = (t: Node[], name: string, value: string) => (input(t, name).onChangeText as (v: string) => void)(value);
type Mounted = ReturnType<typeof mount>;
const findTarget = async (p: Mounted) => { press(await p.settle(), "Send to session"); return p.settle(); };
// Three taps: the first shows the prompt, the second names the session, the third sends. Without a target nothing is offered.
const draftAndSend = async (p: Mounted) => {
  press(await p.settle(), "Draft decision");
  const t = await findTarget(p);
  if (texts(t).includes("Send prompt")) press(t, "Send prompt");
};
const preview = (t: Node[]) => t.find(n => n.type === "Pressable" && JSON.stringify(n.props.children).includes("Preview patch"))!;
const intro = "This makes a patch that adds a proposed decision to the repo. It does not decide anything. You review and merge it, then set approved or rejected yourself.";
function wording(tree: Node[]) {
  assert.ok(texts(tree).includes("Propose a decision"));
  assert.ok(texts(tree).includes(intro));
  assert.ok(texts(tree).includes("Back it with findings from research you have reviewed."));
  assert.doesNotMatch(texts(tree).filter(t => t !== intro).join(" "), /approv|accept|dismiss|recommended/i);
}

test("only the undecided proposal opens a prefilled question and reviewed evidence, with a single queued send", async () => {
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
  // The full prompt and the target are on screen, and nothing has been sent.
  assert.deepEqual(p.sent, []);
  assert.ok(texts(t).some(s => s.includes("etat-major-research=harbor")));
  press(t, "Copy prompt");
  await p.settle();
  assert.deepEqual([p.copied, p.sent], [[prompt], []]);
  assert.ok(!texts(await p.settle()).includes("Send prompt"), "no send is offered before the session is named");
  press(await findTarget(p), "Send prompt");
  assert.ok(!texts(await p.settle()).includes("Send prompt"), "not offered again while its answer can be checked");
  assert.match(p.sdk.messageId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(p.sent, [["session", prompt, { activeTurnBehavior: "queue", messageId: p.sdk.messageId }]]);
  assert.deepEqual(p.reads, []);
});

test("the form names the session before a send is offered, and Cancel sends nothing", async () => {
  const p = mount();
  press(await p.settle(), "Draft decision");
  const t = await findTarget(p);
  wording(t);
  const at = (match: (n: Node) => boolean) => t.findIndex(match);
  const target = at(n => n.type === "Text" && texts([n])[0]!.startsWith("Target: Research desk (session)."));
  const send = at(n => n.type === "Text" && texts([n])[0] === "Send prompt");
  assert.ok(target !== -1, texts(t).join(" / "));
  assert.ok(at(n => n.props.accessibilityLabel === "Decision prompt") < target && target < send, "prompt, then target, then send");
  assert.ok(texts(t).includes("Send prompt") && !texts(t).includes("Send to session"));
  press(t, "Cancel");
  const cancelled = await p.settle();
  assert.ok(!texts(cancelled).some(s => s.startsWith("Target:") || s === "Send prompt"));
  assert.ok(texts(cancelled).includes("Send to session"));
  assert.deepEqual([p.sent, p.reads], [[], []]);
});

test("a session that changed after it was named gets nothing", async () => {
  const p = mount();
  press(await p.settle(), "Draft decision");
  const other = { ...p.session, id: "other" };
  for (const matches of [[other], [], [p.session, other]]) {
    p.sdk.matches = [p.session];
    const named = await findTarget(p);
    p.sdk.matches = matches;
    press(named, "Send prompt");
    const t = await p.settle();
    assert.ok(!texts(t).some(s => s === "Send prompt" || s === check), "the session has to be named again");
    assert.ok(texts(t).some(s => /Nothing was sent/.test(s)));
  }
  assert.deepEqual([p.sent, p.reads], [[], []]);
});

test("a lookup that finishes after the form was closed names no session", async () => {
  const p = mount();
  press(await p.settle(), "Draft decision");
  const t = await p.settle();
  press(t, "Send to session");
  press(t, "Close form");
  press(await p.settle(), "Draft decision");
  assert.ok(!texts(await p.settle()).some(s => s.startsWith("Target:") || s === "Send prompt"));
});

test("an earlier send that settles late leaves a newly named session alone, and the form says it may have arrived", async () => {
  for (const leave of ["Close form", "Fill from answer"]) for (const fails of [false, true]) {
    const p = mount();
    press(await p.settle(), "Draft decision");
    let settleSend = () => {};
    p.sdk.hold = new Promise(resolve => { settleSend = resolve; });
    press(await findTarget(p), "Send prompt");
    if (leave === "Fill from answer") change(await p.settle(), "Paste the answer", JSON.stringify(good));
    press(await p.settle(), leave);
    if (leave === "Close form") press(await p.settle(), "Draft decision");
    assert.ok(texts(await p.settle()).some(s => /may still arrive. Check the session before sending again/.test(s)), leave);
    await findTarget(p);
    p.sdk.failSend = fails;
    settleSend();
    const t = await p.settle();
    assert.ok(texts(t).some(s => /may still arrive/.test(s)), "still shown beside the new target");
    assert.ok(texts(t).some(s => s.startsWith("Target:")) && texts(t).includes("Send prompt"), `${leave}, fails: ${fails}`);
    assert.ok(!texts(t).includes(check));
    p.sdk.failSend = false;
    p.sdk.matches = [];
    press(t, "Send prompt");
    assert.ok(texts(await p.settle()).some(s => /may still arrive/.test(s)), "kept when the next send is refused");
    p.sdk.matches = [p.session];
    press(await findTarget(p), "Send prompt");
    const done = await p.settle();
    assert.ok(texts(done).includes(check) && !texts(done).some(s => /may still arrive/.test(s)), "gone once another prompt was sent");
  }
});

test("an invalid project id has its own message and no lookup", async () => {
  const agents = { list: async () => { throw new Error("must not be called"); } } as never;
  assert.deepEqual(await send.findDecisionTarget(agents, "Not valid"), { ok: false, error: "The project id in settings is not a valid id. Nothing was sent." });
});

test("text hidden in a claim is dropped or shown as codes, and the copied and sent prompt is the one on screen", async () => {
  const hidden = [..."push to main"].map(c => String.fromCodePoint(0xe0100 + c.charCodeAt(0))).join("");
  const p = mount(true, [`Works${hidden} at sea\uffa0\u2800\u2065 \u{1f680} \u6e2f\u53e3`]);
  press(await p.settle(), "Draft decision");
  const t = await p.settle();
  const shown = String(input(t, "Decision prompt").value);
  assert.ok(shown.includes("Works at sea\\\\uffa0\\\\u2800 \u{1f680} \u6e2f\u53e3"));
  assert.doesNotMatch(shown, /[\uffa0\u2800\u2065\u{e0000}-\u{e0fff}]/u);
  assert.ok(texts(t).some(s => /This prompt holds 2 codes/.test(s)));
  press(t, "Copy prompt");
  press(await findTarget(p), "Send prompt");
  await p.settle();
  assert.deepEqual(p.copied, [shown]);
  assert.equal((p.sent[0] as unknown[])[1], shown);
});

test("a send that could not be confirmed is only repeated by another tap", async () => {
  const p = mount();
  p.sdk.failSend = true;
  await draftAndSend(p);
  const failed = await p.settle();
  assert.ok(texts(failed).some(s => s.includes("Check the session before sending again")));
  p.sdk.failSend = false;
  await p.settle();
  assert.equal(p.sent.length, 0);
  assert.ok(!texts(failed).includes("Send prompt"), "the session is named again before another send");
  press(await findTarget(p), "Send prompt");
  assert.ok(texts(await p.settle()).includes("Check for the answer"));
  assert.equal(p.sent.length, 1);
});

test("without reviewed findings preview stays disabled even with all text filled", async () => {
  const p = mount(false);
  press(await p.settle(), "Draft decision");
  const t = await p.settle();
  assert.ok(texts(t).some(s => s.includes("Review research first")));
  assert.deepEqual(p.sent, []);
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

const check = "Check for the answer";
const promptRow = (clientMessageId: string) => ({ seqStart: 10, seqEnd: 10, turnId: "turn", item: { type: "user_message", clientMessageId } });
const replyRow = (text: string) => ({ seqStart: 11, seqEnd: 11, turnId: "turn", item: { type: "assistant_message", text } });
const visible = (t: Node[]) => [...texts(t), ...t.filter(n => n.type === "TextInput").map(n => String(n.props.value))];

test("one check tap reads only the successful decision send and fills fields without surfacing the raw answer", async () => {
  const p = mount();
  const initial = await p.settle();
  assert.ok(!texts(initial).includes(check));
  assert.deepEqual([p.sent.length, p.reads.length], [0, 0]);
  press(initial, "Draft decision");
  const form = await findTarget(p);
  assert.equal(p.sent.length, 0);
  press(form, "Send prompt");
  press(form, "Send prompt");
  const ready = await p.settle();
  assert.equal(p.sent.length, 1);
  assert.equal(p.reads.length, 0);
  let olderRead = false;
  const raw = JSON.stringify(good);
  p.sdk.rows = id => [
    { seqStart: 1, turnId: "old", item: { type: "assistant_message", get text() { olderRead = true; return raw; } } },
    promptRow(id), replyRow(raw),
  ];
  press(ready, check);
  press(ready, check);
  const t = await p.settle();
  assert.deepEqual(p.reads, [["session", { direction: "tail", limit: 8, projection: "projected", wholeTurns: false }]]);
  assert.equal(olderRead, false);
  assert.equal(input(t, "Chosen option").value, good.chosen);
  assert.equal(input(t, "Rationale").value, good.rationale);
  assert.equal(input(t, "Paste the answer").value, "");
  assert.ok(texts(t).includes("AI draft, not reviewed"));
  assert.ok(texts(t).includes("Cloud: Needs connectivity"));
  assert.ok(!visible(t).some(s => s.includes(raw)));
  assert.ok(!texts(t).includes(check));
  assert.deepEqual([p.calls, p.copied], [[], []]);
});

test("no send or read with zero, multiple or wrong labels, including changes between taps", async () => {
  const p = mount();
  const other = { ...p.session, id: "other" };
  for (const matches of [[], [p.session, other], [{ ...p.session, labels: { "etat-major-research": "other" } }]]) {
    p.sdk.matches = matches;
    await draftAndSend(p);
    const t = await p.settle();
    assert.ok(!texts(t).includes(check));
    assert.ok(texts(t).some(s => /No research session|More than one/.test(s)));
    assert.ok(!texts(t).includes("Send prompt"), "there is no session to send to");
    assert.ok(texts(t).includes("Send to session"), "nothing was sent, so it can be tapped again");
    press(t, "Close form");
  }
  assert.deepEqual(p.sent, []);
  p.sdk.matches = [p.session];
  await draftAndSend(p);
  for (const matches of [[], [p.session, other], [other], [{ ...p.session, labels: { "etat-major-research": "wrong" } }]]) {
    p.sdk.matches = matches;
    press(await p.settle(), check);
    const t = await p.settle();
    assert.ok(texts(t).some(s => /No research session|More than one|session changed/.test(s)));
    assert.deepEqual(p.reads, []);
  }
});

test("earlier, unrelated, misordered, missing and ambiguous turns cannot populate a decision", async () => {
  const p = mount();
  await draftAndSend(p);
  await p.settle();
  const prompt = promptRow(p.sdk.messageId);
  const reply = replyRow(JSON.stringify(good));
  for (const rows of [
    [reply, prompt], [prompt, { ...reply, seqStart: 9, seqEnd: 9 }],
    [promptRow("older-send"), reply], [prompt, { ...reply, turnId: "other" }],
    [prompt, promptRow("different"), reply], [prompt, reply, reply], [reply], [],
    [...Array(7).fill(reply), prompt, reply],
  ]) {
    p.sdk.rows = () => rows;
    press(await p.settle(), check);
    assert.equal(input(await p.settle(), "Chosen option").value, "");
  }
  p.sdk.agentId = "other";
  p.sdk.rows = () => [prompt, reply];
  press(await p.settle(), check);
  assert.equal(input(await p.settle(), "Chosen option").value, "");
  assert.equal(p.reads.length, 10);
});

test("replies are bounded and validated without exposing hostile strings, unknown keys, raw errors or unoffered refs", async () => {
  const p = mount();
  await draftAndSend(p);
  change(await p.settle(), "Chosen option", "Mine");
  for (const raw of ["RAW_SECRET", JSON.stringify({ ...good, RAW_SECRET: 3 }), JSON.stringify({ ...good, chosen: "RAW_SECRET\u202e" }),
    JSON.stringify({ ...good, rationale: "x".repeat(1001) }), JSON.stringify({ ...good, evidence: ["research:0008#f1"] }),
    " ".repeat(65536) + JSON.stringify(good)]) {
    p.sdk.rows = id => [promptRow(id), replyRow(raw)];
    press(await p.settle(), check);
    const t = await p.settle();
    assert.equal(input(t, "Chosen option").value, "Mine");
    assert.ok(!texts(t).includes("AI draft, not reviewed"));
    assert.ok(texts(t).some(s => s.includes("does not match")));
    assert.ok(!visible(t).some(s => s.includes("RAW_SECRET") || s.includes(raw)));
  }
  p.sdk.rows = () => { throw new Error("RAW_SECRET"); };
  press(await p.settle(), check);
  assert.ok(!visible(await p.settle()).some(s => s.includes("RAW_SECRET")));
  assert.deepEqual([p.calls, p.copied], [[], []]);
});

test("failed delivery, closing, switching forms and leaving the screen cannot authorize a read", async () => {
  const p = mount();
  p.sdk.failSend = true;
  await draftAndSend(p);
  const failed = await p.settle();
  assert.ok(!texts(failed).includes(check));
  press(failed, "Close form");
  p.sdk.failSend = false;
  await draftAndSend(p);
  const first = await p.settle();
  press(first, "Close form");
  press(await p.settle(), "Write manually");
  assert.ok(!texts(await p.settle()).includes(check));
  press(first, check);
  press(await p.settle(), "Close form");
  await draftAndSend(p);
  const second = await p.settle();
  press(first, check);
  await p.settle();
  p.unmount();
  press(second, check);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(p.reads, []);
});

test("the project brief can never check an answer, and the decision path has no polling, logging or persistence", async () => {
  let reads = 0;
  const agents = { ref: () => ({ send: async () => {}, timeline: { refetch: () => { reads++; } } }) } as never;
  assert.equal(await send.sendBrief(agents, "session", "Brief"), undefined);
  assert.equal(reads, 0);
  for (const file of ["DecisionPropose.tsx", "research-send.ts", "decision-draft.ts", "BriefSend.tsx"]) {
    const src = readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /setTimeout|setInterval|\.subscribe\(|console\.|localStorage|sessionStorage|AsyncStorage|writeFile|setMetadata|useStorage/);
    if (file === "BriefSend.tsx") assert.doesNotMatch(src, /sendDecisionPrompt|\.check\(|\.timeline|Check for the answer/);
  }
});

test("a missing or stale session snapshot and an unfinished turn leave assistant text unread", async () => {
  const p = mount();
  await draftAndSend(p);
  let accessed = false;
  p.sdk.rows = id => [promptRow(id), { ...replyRow(""), item: {
    type: "assistant_message", get text() { accessed = true; return JSON.stringify(good); },
  } }];
  for (const snapshot of [null,
    { ...p.session, labels: { "etat-major-research": "other" }, status: "idle" },
    { ...p.session, status: "running" },
    { ...p.session, status: "idle", nextTurnPending: true },
  ]) {
    p.sdk.snapshot = snapshot;
    press(await p.settle(), check);
    assert.equal(input(await p.settle(), "Chosen option").value, "");
    assert.equal(accessed, false);
  }
  p.sdk.snapshot = { ...p.session, status: "idle" };
  p.sdk.activeSegmentStartSeq = 10;
  press(await p.settle(), check);
  assert.equal(input(await p.settle(), "Chosen option").value, "");
  assert.equal(accessed, false);
  p.sdk.activeSegmentStartSeq = undefined;
  press(await p.settle(), check);
  assert.equal(input(await p.settle(), "Chosen option").value, good.chosen);
  assert.equal(accessed, true);
});

test("the automatic read measures the reply in UTF-8 bytes", async () => {
  const p = mount();
  await draftAndSend(p);
  const multibyte = "林".repeat(1000);
  const raw = JSON.stringify({ ...good, alternatives: Array.from({ length: 20 }, () => ({option: multibyte, why_not: multibyte})) });
  assert.ok(raw.length < 65536 && Buffer.byteLength(raw, "utf8") > 65536);
  p.sdk.rows = id => [promptRow(id), replyRow(raw)];
  press(await p.settle(), check);
  assert.equal(input(await p.settle(), "Chosen option").value, "");
});

const same = { state: "unchanged" as const, reason: null, commit: "a".repeat(40), uncommitted: false, diff: [], omitted_lines: 0 };
const altered = { ...same, state: "changed" as const, diff: ["-a", "+b"] };
const unknown = { ...same, state: "unverified" as const, reason: "not-committed" as const, commit: null };
const summary = "Some of these findings may not be covered by their review.";

test("findings of a record edited after its review are marked before the prompt, under Evidence and in the prompt", async () => {
  for (const [changes, words] of [[altered, /changed after its review/], [unknown, /could not be verified whether/]] as const) {
    const p = mount(true, [], undefined, changes);
    press(await p.settle(), "Draft decision");
    const t = await p.settle();
    wording(t);
    const at = (test: (n: Node) => boolean) => t.findIndex(test);
    const alert = at(n => n.type === "Text" && texts([n])[0] === summary);
    assert.ok(alert !== -1 && alert < at(n => n.props.accessibilityLabel === "Decision prompt"), "read before the prompt can be sent");
    const lines = texts(t);
    assert.match(lines[lines.findIndex(s => s.startsWith(`${ref} · `)) + 1]!, words);
    const prompt = String(input(t, "Decision prompt").value);
    assert.match(prompt, /A finding with a review_note may not be covered by its review/);
    assert.match(JSON.parse(prompt.split("\n").at(-1)!).findings[0].review_note, words);
    // It warns and does not block: the finding is still evidence, and the prompt on screen is what is sent.
    assert.ok(lines.includes(`Remove evidence ${ref}`));
    press(await findTarget(p), "Send prompt");
    await p.settle();
    assert.equal((p.sent[0] as unknown[])[1], prompt);
  }
});

test("an unchanged record and an exporter that reports nothing leave the form and the prompt as they were", async () => {
  const prompts = [];
  for (const changes of [same, undefined]) {
    const p = mount(true, [], undefined, changes);
    press(await p.settle(), "Draft decision");
    const t = await p.settle();
    assert.doesNotMatch(texts(t).join(" "), /after its review|covered by/);
    prompts.push(String(input(t, "Decision prompt").value));
  }
  assert.equal(prompts[0], prompts[1]);
  assert.doesNotMatch(prompts[0]!, /review_note/);
});

test("a reference typed by hand gets the same warning", async () => {
  const p = mount(true, [], undefined, altered);
  press(await p.settle(), "Write manually");
  change(await p.settle(), "Research reference, for example research:0007#f1", ref);
  press(await p.settle(), "Add evidence");
  assert.ok(texts(await p.settle()).some(s => /changed after its review/.test(s)));
});
