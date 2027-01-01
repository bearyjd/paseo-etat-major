import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import * as model from "../client/advice-model.ts";
import * as store from "../client/advice-store.ts";
import * as send from "../client/research-send.ts";
import { makeStyles } from "../client/styles.ts";
import * as contract from "../shared/advice-contract.ts";
import * as proposal from "../shared/discover-proposal-contract.ts";
import * as review from "../shared/review-contract.ts";
import * as sanitize from "../shared/sanitize.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, type Node } from "./ui-harness.ts";

const recorded = JSON.parse(readFileSync(new URL("../fixtures/exports/0.9-dev-advice-decision-input.json", import.meta.url), "utf8"));
const ADVICE = recorded.advice as contract.Advice;
const { against: _a, changed: _c, would_change: _w, ...FIRST } = ADVICE;
const F1 = "research:0007#f1";
// Objects made in the screen's vm have other prototypes.
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const closed = { ...ADVICE, checks: [{ finding: F1, result: "could-not-open", quote: "" }] } as contract.Advice;
const FEATURE = { id: "netlens/0040", linkId: "netlens/0040", title: "Faster scans", status: "proposed" };
const DISCOVER = { decisionLinksComplete: true, decisions: [], research: [{ linkId: "0007", findings: [{ linkId: "f1", text: "Scans are slow", sourceUrl: "https://example.org/a" }] }] };
const KEY = store.adviceKey("host", "/ws", "netlens", "netlens/0040");
beforeEach(() => store.closeAdvice(KEY));

function mount(options: { decider?: string; repository?: string; labelled?: number } = {}) {
  const sent: { text: string; messageId: string }[] = [], asked: contract.AdviceRound[] = [], prepared: contract.AdviceDecision[] = [], drafts: string[] = [], saved: unknown[] = [];
  const sdk = { reply: [JSON.stringify(FIRST)] as string[], status: "idle", publish: { ok: true, number: 41, remembered: true } as object, check: { ok: true } as object, place: options.repository, hold: undefined as Promise<void> | undefined, holdSend: undefined as Promise<void> | undefined, limit: 0, tail: [] as object[], crowded: false, lost: false };
  const agent = () => ({ id: "s1", title: "Research desk", labels: { "etat-major-research": "netlens" }, status: sdk.status });
  const agents = {
    list: async () => ({ pageInfo: {}, entries: Array.from({ length: options.labelled ?? 1 }, () => ({ agent: agent() })) }),
    ref: (id: string) => ({
      id, send: async (text: string, o: { messageId: string }) => { sent.push({ text, messageId: o.messageId }); await sdk.holdSend; },
      timeline: { refetch: async ({ limit }: { limit: number }) => (sdk.limit = limit, { agentId: "s1", agent: agent(), entries: sdk.crowded ? Array.from({ length: limit }, (_, i) => ({ turnId: "t", seqStart: i + 2, seqEnd: i + 2, item: { type: "tool_call" } })) : [
        { turnId: "t", seqStart: 1, seqEnd: 1, item: { type: "user_message", clientMessageId: sent.at(-1)!.messageId } },
        ...sdk.reply.flatMap((text, i) => [
          { turnId: "t", seqStart: 2 * i + 2, seqEnd: 2 * i + 2, item: { type: "tool_call" } },
          { turnId: "t", seqStart: 2 * i + 3, seqEnd: 2 * i + 3, item: { type: "assistant_message", text } },
        ]),
        ...sdk.tail,
      ] }) },
    }),
  };
  const rpcs: Record<string, (input: never) => Promise<unknown>> = {
    [contract.advicePrompt.name]: async ({ round }: { round?: contract.AdviceRound }) => {
      if (round) asked.push(plain(round));
      return { ok: true, base: recorded.base, round: round ? 2 : 1, findings: [{ finding: F1, claim: "Scans are slow", source: "https://example.org/a?id=1", access: "open" }], prompt: round?.note ? "REVISE" : round ? "ARGUE" : "RECOMMEND", ...(options.repository ? { repository: options.repository } : {}) };
    },
    [contract.adviceCheck.name]: async () => sdk.check,
    [contract.advicePrepare.name]: async ({ decision }: { decision: contract.AdviceDecision }) => {
      prepared.push(contract.AdviceDecision.parse(decision));
      await sdk.hold;
      return { ok: true, patch: "THE PATCH", ...(sdk.place ? { draft: { repository: sdk.place, digest: "d".repeat(64) } } : {}) };
    },
    [contract.adviceCreateDraft.name]: async ({ digest }: { digest: string }) => { drafts.push(digest); if (sdk.lost) throw new Error("gone"); return sdk.publish; },
  };
  const values = { workspace: "/ws", project: "netlens", ...(options.decider ? { decider: options.decider } : {}) };
  const rt = hookRuntime();
  const native = { Text: "Text", View: "View", Pressable: "Pressable", TextInput: "TextInput" };
  const controls = load("controls.tsx");
  const { AdviceCard } = load("AdviceCard.tsx", {
    react: rt.react, "react-native": native, "./controls.tsx": controls,
    "@getpaseo/plugin/client": { usePaseo: () => ({ agents }), useRpc: (rpc: { name: string }) => rpcs[rpc.name],
      useSettings: () => ({ status: "ready", revision: "1", values, save: async (v: unknown) => void saved.push(plain(v)) }) },
    "@getpaseo/plugin/client/ui": { copyText: async () => {} },
    "../shared/advice-contract.ts": contract, "../shared/discover-proposal-contract.ts": proposal, "../shared/review-contract.ts": review, "../shared/sanitize.ts": sanitize,
    "./advice-model.ts": model, "./advice-store.ts": store, "./research-send.ts": send, "./settings-def.ts": { clientSettings: {} },
    "./planning-features.ts": { usePlanningFeatures: () => [FEATURE] }, "./NextSteps.tsx": load("NextSteps.tsx"),
    "./ProposalPreview.tsx": load("ProposalPreview.tsx", { "./controls.tsx": controls, "../shared/sanitize.ts": sanitize }),
    "./AdvicePage.tsx": load("AdvicePage.tsx", { "react-native": native, "./controls.tsx": controls, "./advice-model.ts": model }),
  }) as { AdviceCard: unknown };
  const props = { styles: makeStyles(sentinelTheme as never, { compact: true }), revision: "1", project: "netlens", discover: DISCOVER, hostId: "host" };
  const draw = () => rt.settle(AdviceCard, props);
  const tap = async (label: string) => { press(await draw(), label); await draw(); return draw(); };
  const type = async (label: string, value: string) => {
    ((await draw()).find((n) => n.type === "TextInput" && n.props.accessibilityLabel === label)!.props.onChangeText as (v: string) => void)(value);
    return draw();
  };
  const toPage = async (final: contract.Advice = ADVICE) => {
    await tap("Get a recommendation"); await tap("Send prompt"); await tap("Check for the answer");
    sdk.reply = [JSON.stringify(final)];
    await tap("Send prompt");
    return tap("Check for the answer");
  };
  return { rt, sdk, sent, asked, prepared, drafts, saved, draw, tap, type, toPage };
}
const disabled = (tree: Node[], label: string) => tree.find((n) => n.type === "Pressable" && texts(load_children(n)).includes(label))?.props.disabled;
const load_children = (n: Node): Node[] => [n.props.children].flat() as Node[];
const has = (tree: Node[], re: RegExp) => texts(tree).some((t) => re.test(t));

test("each prompt is shown with its session and leaves only on its own tap, and the result waits for the case against", async () => {
  const s = mount({ decider: "Ada" });
  let tree = await s.tap("Get a recommendation");
  assert.equal(s.sent.length, 0);
  assert.ok(tree.some((n) => n.type === "TextInput" && n.props.value === "RECOMMEND") && has(tree, /^Goes to: Research desk \(s1\)/));
  await s.tap("Send prompt");
  tree = await s.tap("Check for the answer");
  assert.deepEqual(s.sent.map((x) => x.text), ["RECOMMEND"], "the second prompt is prepared, not sent");
  assert.deepEqual(s.asked, [{ base: recorded.base, answer: FIRST }]);
  assert.ok(has(tree, /argue against it/) && !has(tree, /^Agree$/) && !has(tree, new RegExp(ADVICE.chosen)));
  s.sdk.reply = ["I will open the sources first.", JSON.stringify(ADVICE)];
  await s.tap("Send prompt");
  tree = await s.tap("Check for the answer");
  assert.deepEqual(s.sent.map((x) => x.text), ["RECOMMEND", "ARGUE"]);
  for (const line of [/^AI advice\. No person has reviewed it\./, /^Recommendation: Build a changed version/, /^Case against$/, /^Way ahead$/, /^Sources$/, /^Checked by AI/]) assert.ok(has(tree, line), String(line));
});

test("a busy session or a last message that is not the answer gives nothing", async () => {
  const s = mount({ decider: "Ada" });
  await s.tap("Get a recommendation"); await s.tap("Send prompt");
  s.sdk.status = "running";
  assert.ok(has(await s.tap("Check for the answer"), /No matching answer yet/));
  s.sdk.status = "idle";
  s.sdk.reply = [JSON.stringify(FIRST), "Anything else?"];
  assert.ok(has(await s.tap("Check for the answer"), /not the one JSON object/));
  assert.equal(s.asked.length, 0);
});

test("without one labelled session nothing can be sent, and pasting works", async () => {
  const s = mount({ decider: "Ada", labelled: 0 });
  const tree = await s.tap("Get a recommendation");
  assert.ok(has(tree, /No research session is labelled/) && !has(tree, /^Send prompt$/));
  await s.tap("Paste an answer");
  await s.type("Paste the answer", JSON.stringify(FIRST));
  assert.ok(has(await s.tap("Use this answer"), /argue against it/));
  assert.equal(s.sent.length, 0);
});

test("Agree asks for a name once, says where it goes, and opens one draft pull request", async () => {
  const s = mount({ repository: "example/project" });
  let tree = await s.toPage();
  assert.ok(has(tree, /draft pull request in example\/project/));
  assert.ok(has(tree, /Settings names that repository for netlens/), "the destination belongs to the project");
  assert.equal(disabled(tree, "Agree"), true, "no name yet");
  tree = await s.type("Your name", "Ada");
  assert.equal(disabled(tree, "Agree"), false);
  press(tree, "Agree"); press(tree, "Agree");
  tree = await s.draw();
  assert.equal(s.prepared.length, 1, "a double tap decides once");
  assert.deepEqual([s.prepared[0]!.answer, s.prepared[0]!.decided_name, s.prepared[0]!.feature], ["agree", "Ada", "netlens/0040"]);
  assert.deepEqual(s.drafts, ["d".repeat(64)]);
  assert.ok(has(tree, /Draft pull request #41 created.*counts when you merge it/) && !has(tree, /^Agree$/));
  assert.deepEqual(s.saved, [{ workspace: "/ws", project: "netlens", decider: "Ada" }]);
});

test("a failed draft can be answered again, and the patch can still be copied", async () => {
  const s = mount({ decider: "Ada", repository: "example/project" });
  await s.toPage();
  s.sdk.publish = { ok: false, code: "github-failed" };
  let tree = await s.tap("Not now");
  assert.ok(has(tree, /did not confirm the draft\. Look for it in example\/project/) && has(tree, /^Copy Git patch$/));
  assert.equal(disabled(tree, "Stop and close"), false);
  s.sdk.publish = { ok: true, number: 42, remembered: true };
  tree = await s.tap("Not now");
  assert.ok(has(tree, /Draft pull request #42 created/));
  assert.equal(disabled(tree, "Done"), false);
});

test("an answer never publishes to a repository that the page did not name", async () => {
  for (const named of [undefined, "example/project"]) {
    store.closeAdvice(KEY);
    const s = mount({ decider: "Ada", ...(named ? { repository: named } : {}) });
    await s.toPage();
    s.sdk.place = "someone/public";
    let tree = await s.tap("Agree");
    assert.deepEqual(s.drafts, []);
    assert.ok(has(tree, /destination is now someone\/public\. Nothing was published/) && has(tree, /draft pull request in someone\/public\.$/));
    tree = await s.tap("Agree");
    assert.equal(s.drafts.length, 1, "the second tap saw the name");
  }
});

test("the page cannot be closed while an answer is recorded, and advice that was closed anyway publishes nothing", async () => {
  const s = mount({ decider: "Ada", repository: "example/project" });
  await s.toPage();
  let release = () => {};
  s.sdk.hold = new Promise<void>((r) => { release = r; });
  const tree = await s.tap("Reject");
  assert.equal(disabled(tree, "Stop and close"), true);
  store.closeAdvice(KEY);
  release();
  await s.draw();
  assert.deepEqual(s.drafts, []);
});

test("an answer that État-major would refuse never reaches the page, and can be corrected", async () => {
  const s = mount({ decider: "Ada" });
  await s.tap("Get a recommendation"); await s.tap("Send prompt"); await s.tap("Check for the answer");
  s.sdk.reply = [JSON.stringify(ADVICE)];
  s.sdk.check = { ok: false, code: "refused", message: "Field 'answer.rationale': redaction check found sensitive content" };
  await s.tap("Send prompt");
  let tree = await s.tap("Check for the answer");
  assert.ok(has(tree, /answer\.rationale.*paste a corrected answer/) && has(tree, /^Send prompt$/) && !has(tree, /^Agree$/));
  s.sdk.check = { ok: true };
  await s.tap("Paste an answer");
  await s.type("Paste the answer", JSON.stringify(ADVICE));
  tree = await s.tap("Use this answer");
  assert.ok(has(tree, /^Agree$/));
});

test("two taps before a redraw do one thing: one send, one answer, one revision", async () => {
  const s = mount({ decider: "Ada", repository: "example/project" });
  let tree = await s.tap("Get a recommendation");
  press(tree, "Send prompt"); press(tree, "Send prompt");
  await s.draw();
  assert.equal(s.sent.length, 1);
  await s.tap("Check for the answer");
  s.sdk.reply = [JSON.stringify(ADVICE)];
  await s.tap("Send prompt"); await s.tap("Check for the answer");
  assert.equal(s.sdk.limit, 100);
  tree = await s.type("What would you change?", "Smaller.");
  press(tree, "Reject"); press(tree, "Get a revised version");
  tree = await s.draw();
  assert.ok(has(tree, /Draft pull request #41 created/));
  assert.equal(s.asked.length, 1, "no revision was prepared");
});

test("a lost connection while publishing keeps the patch, and a taken number says what to do", async () => {
  const s = mount({ decider: "Ada", repository: "example/project" });
  await s.toPage();
  s.sdk.lost = true;
  let tree = await s.tap("Not now");
  assert.ok(has(tree, /did not confirm the draft/) && has(tree, /^Copy Git patch$/));
  s.sdk.lost = false;
  s.sdk.publish = { ok: false, code: "base-changed" };
  tree = await s.tap("Not now");
  assert.ok(has(tree, /already has a decision with this number.*sync the workspace/));
});

test("stale records ask for a new start, not for a corrected answer", async () => {
  const s = mount({ decider: "Ada" });
  s.sdk.check = { ok: false, code: "stale" };
  const tree = await s.toPage();
  assert.ok(has(tree, /Start again\.$/) && !has(tree, /corrected answer/));
});

test("a session that wrote too much says to paste the answer", async () => {
  const s = mount({ decider: "Ada" });
  await s.tap("Get a recommendation"); await s.tap("Send prompt");
  s.sdk.crowded = true;
  assert.ok(has(await s.tap("Check for the answer"), /wrote too much after the prompt/));
});

test("a notice after the answer does not hide it", async () => {
  const s = mount({ decider: "Ada" });
  await s.tap("Get a recommendation"); await s.tap("Send prompt");
  s.sdk.tail = [{ seqStart: 9, seqEnd: 9, item: { type: "notification" } }];
  assert.ok(has(await s.tap("Check for the answer"), /argue against it/));
});

test("work after the last message means there is no answer yet", async () => {
  const s = mount({ decider: "Ada" });
  await s.tap("Get a recommendation"); await s.tap("Send prompt");
  s.sdk.tail = [{ turnId: "t", seqStart: 9, seqEnd: 9, item: { type: "tool_call" } }];
  assert.ok(has(await s.tap("Check for the answer"), /No matching answer yet/));
});

test("an unopened source turns Agree off until the person confirms it", async () => {
  const s = mount({ decider: "Ada" });
  let tree = await s.toPage(closed);
  assert.equal(disabled(tree, "Agree"), true);
  assert.equal(disabled(tree, "Reject"), false);
  tree = await s.tap("I opened it and it supports this");
  assert.equal(disabled(tree, "Agree"), false);
  await s.type("What would you change?", "Smaller.");
  await s.tap("Get a revised version"); await s.tap("Send prompt");
  tree = await s.tap("Check for the answer");
  assert.equal(disabled(tree, "Agree"), true, "a revision is new advice, so a confirmation does not carry over");
  await s.tap("I opened it and it supports this");
  await s.tap("Agree");
  assert.deepEqual(s.prepared[0]!.opened, [F1]);
  assert.equal(s.drafts.length, 0, "publishing is not set up");
});

test("a remark turns Agree off and prepares a revision, or goes with an answer that overrules", async () => {
  const s = mount({ decider: "Ada" });
  await s.toPage();
  let tree = await s.type("What would you change?", "Make it\nsmaller.");
  assert.equal(disabled(tree, "Agree"), true);
  tree = await s.tap("Get a revised version");
  assert.deepEqual(s.asked.at(-1), { base: recorded.base, answer: ADVICE, note: "Make it smaller." });
  assert.equal(s.sent.length, 2, "the revision also waits for a tap");
  assert.ok(has(tree, /^Ask for a revised version$/) && !has(tree, /^Agree$/));
  tree = await s.tap("Back to the current advice");
  assert.ok(has(tree, /^Not now$/));
  const kept = () => tree.find((n) => n.props.accessibilityLabel === "What would you change?")!.props.value;
  assert.equal(kept(), "Make it\nsmaller.", "going back keeps the remark");
  await s.tap("Get a revised version");
  await s.tap("Send prompt");
  s.sdk.reply = ["Sorry, cannot."];
  await s.tap("Check for the answer");
  tree = await s.tap("Back to the current advice");
  assert.equal(store.getAdvice(KEY)!.pending, null);
  assert.ok(has(tree, /^Not now$/) && kept() === "Make it\nsmaller.", "a session that refuses does not cost the advice");
  await s.tap("Get a revised version");
  await s.tap("Send prompt");
  s.sdk.reply = [JSON.stringify(ADVICE)];
  tree = await s.tap("Check for the answer");
  assert.equal(tree.find((n) => n.props.accessibilityLabel === "What would you change?")!.props.value, "", "the remark was used");
  await s.type("What would you change?", "We will drop scanning.");
  await s.tap("Reject");
  assert.deepEqual([s.prepared[0]!.answer, s.prepared[0]!.note], ["reject", "We will drop scanning."]);
});

test("advice survives leaving the screen, and closing it drops a late answer", async () => {
  const s = mount({ decider: "Ada" });
  await s.tap("Get a recommendation"); await s.tap("Send prompt");
  s.rt.unmount();
  assert.ok(store.getAdvice(KEY)?.pending);
  const tree = await s.draw();
  press(tree, "Check for the answer"); press(tree, "Stop and close");
  await s.draw();
  assert.equal(store.getAdvice(KEY), null);
  assert.ok(has(await s.draw(), /^Get a recommendation$/));
});

test("an answer in the wrong form leaves a way to send the prompt again, and that is a new tap", async () => {
  const s = mount({ decider: "Ada" });
  await s.tap("Get a recommendation"); await s.tap("Send prompt");
  s.sdk.reply = ["Not JSON."];
  await s.tap("Check for the answer");
  const tree = await s.tap("Show the prompt to send it again");
  assert.ok(s.sent.length === 1 && has(tree, /^Send prompt$/));
  s.sdk.reply = [JSON.stringify(FIRST)];
  await s.tap("Send prompt");
  assert.ok(has(await s.tap("Check for the answer"), /argue against it/));
  assert.equal(s.sent.length, 2);
});

test("a source confirmed on an earlier day is confirmed again before it is recorded", async () => {
  const s = mount({ decider: "Ada" });
  await s.toPage(closed);
  await s.tap("I opened it and it supports this");
  store.adviceRun(KEY)!.update({ openedOn: "2026-01-01" });
  let tree = await s.tap("Agree");
  assert.ok(has(tree, /earlier day/) && disabled(tree, "Agree") === true && s.prepared.length === 0);
  await s.tap("I opened it and it supports this");
  await s.tap("Agree");
  assert.equal(s.prepared.length, 1);
});
