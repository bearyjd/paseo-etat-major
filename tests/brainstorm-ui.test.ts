import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as brainstormModel from "../client/brainstorm-model.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as styles from "../client/styles.ts";
import * as viewModel from "../client/view-model.ts";
import * as contracts from "../shared/contracts.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as previewContract from "../shared/roadmap-preview-contract.ts";
import * as sanitize from "../shared/sanitize.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Node, type Props } from "./ui-harness.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8"));
const envelope = <T>(data: T) => ({ ok: true, data, exportedAt: new Date().toISOString(), version: "0.6.2" });
const PATCH = "diff --git a/features/harbor/0099-roadmap.md b/features/harbor/0099-roadmap.md\n";

const ready = (revision = "1", project = "harbor") => ({ status: "ready", revision, values: { project } });

function walk(preview: (input: { proposal: string; revision: string }) => unknown = () => ({ ok: true, patch: PATCH }), exports?: (name: string) => unknown, clipboard = true) {
  const rt = hookRuntime();
  let settings: unknown = ready();
  const timers: Array<() => void> = [];
  const calls: Array<[string, unknown]> = [];
  const copied: string[] = [];
  const closed: true[] = [];
  const answer = exports ?? ((name: string) => name.startsWith("etat-major.planning")
    ? envelope(PlanningPayload.parse(read("harbor-0.6.json")))
    : envelope(DiscoverPayload.parse(read("harbor-discover.json"))));
  const rn = { Text: "Text", View: "View", TextInput: "TextInput" };
  const ui = clipboard ? { copyText: async (value: string) => void copied.push(value) } : {};
  const controls = load("controls.tsx");
  const steps = load("BrainstormSteps.tsx", {
    "react-native": rn,
    "./controls.tsx": controls,
    "./brainstorm-model.ts": brainstormModel,
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: (p: Props) => ({ type: "BriefStub", props: { revision: p.revision } }) },
    "../shared/roadmap-preview-contract.ts": previewContract,
  });
  const { BrainstormView } = load("BrainstormWalk.tsx", {
    react: rt.react,
    "react-native": rn,
    "@getpaseo/plugin/client": {
      useSettings: () => settings,
      useRpc: (c: { name: string }) => async (input: { proposal: string; revision: string }) => {
        calls.push([c.name, input]);
        return c.name === previewContract.roadmapPreview.name ? preview(input) : answer(c.name);
      },
    },
    "@getpaseo/plugin/client/ui": ui,
    "../shared/contracts.ts": contracts,
    "../shared/roadmap-preview-contract.ts": previewContract,
    "../shared/sanitize.ts": sanitize,
    "./BrainstormSteps.tsx": steps,
    "./brainstorm-model.ts": brainstormModel,
    "./controls.tsx": controls,
    "./settings-def.ts": { clientSettings: {} },
    "./styles.ts": styles,
    "./view-model.ts": viewModel,
    "./discover-view-model.ts": discoverModel,
    "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
  }, { setTimeout: (fn: () => void) => timers.push(fn), clearTimeout: () => {} });
  const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact: true }), onClose: () => closed.push(true) };
  const settle = () => rt.settle(BrainstormView, props);
  const tap = async (label: string) => (press(await settle(), label), settle());
  const type = async (label: string, value: string) => {
    const hit = (await settle()).find((n) => n.type === "TextInput" && n.props.accessibilityLabel === label);
    assert.ok(hit, `no input ${label}`);
    (hit.props.onChangeText as (v: string) => void)(value);
    return settle();
  };
  const goTo = async (step: number) => {
    let tree = await settle();
    for (let i = 0; i < 8; i++) {
      const at = Number(/^Step (\d) of 7/.exec(texts(tree).find((t) => t.startsWith("Step ")) ?? "")![1]);
      if (at === step) return tree;
      tree = await tap(at < step ? "Next" : "Back");
    }
    throw new Error("step not reached");
  };
  const configure = async (next: unknown) => {
    settings = next;
    await settle();
    return settle();
  };
  return { calls, copied, closed, timers, settle, tap, type, goTo, configure };
}

const has = (tree: Node[], text: string) => texts(tree).some((t) => t.includes(text));
const button = (tree: Node[], label: string) => tree.find((n) => n.type === "Pressable" && texts(hosts(n.props.children)).includes(label));
const disabled = (tree: Node[], label: string) => Boolean(button(tree, label)?.props.disabled);
const inputs = (tree: Node[]) => tree.filter((n) => n.type === "TextInput").map((n) => String(n.props.accessibilityLabel));

test("the walk has seven counted steps with Back and Next, and loads planning before Discover", async () => {
  const w = walk();
  await w.settle();
  await w.settle();
  let tree = await w.settle();
  assert.deepEqual(w.calls.map(([name]) => name), ["etat-major.planning.get", "etat-major.discover.get"]);
  assert.ok(has(tree, "Step 1 of 7: What exists"));
  assert.equal(disabled(tree, "Back"), true);
  const titles = ["Research brief", "Approaches", "Questions", "Why this order", "Proposals", "Patch"];
  for (const [i, title] of titles.entries()) {
    tree = await w.tap("Next");
    assert.ok(has(tree, `Step ${i + 2} of 7: ${title}`), title);
  }
  assert.equal(button(tree, "Next"), undefined);
  assert.ok(has(await w.tap("Back"), "Step 6 of 7: Proposals"));
});

test("the first step lists features, milestones and every decision including rejected and postponed ones", async () => {
  const w = walk();
  await w.settle();
  await w.settle();
  const tree = await w.settle();
  assert.ok(has(tree, "Flag silent sensors"));
  assert.ok(has(tree, "harbor/m1"));
  assert.ok(has(tree, "Status: Rejected"));
  assert.ok(has(tree, "Status: Postponed"));
  assert.ok(has(tree, "The project vision is not in this list."));
});

test("a failed export is said on the first step and does not stop the walk", async () => {
  const w = walk(undefined, () => ({ ok: false, code: "EXPORT_FAILED" }));
  await w.settle();
  await w.settle();
  const tree = await w.settle();
  assert.ok(has(tree, discoverModel.discoverErrorView("EXPORT_FAILED").sentence));
  assert.ok(button(tree, "Try again"));
  assert.ok(has(await w.tap("Next"), "Step 2 of 7"));
});

test("the brief step reuses the project research brief with the settings revision", async () => {
  const w = walk();
  const tree = await w.goTo(2);
  assert.equal(tree.find((n) => n.type === "BriefStub")?.props.revision, "1");
});

test("two or three approaches, one picked in words, with why not for the others", async () => {
  const w = walk();
  let tree = await w.goTo(3);
  assert.deepEqual(inputs(tree).filter((l) => l.endsWith(" name")), ["Approach 1 name", "Approach 2 name"]);
  assert.equal(button(tree, "Remove approach 1"), undefined);
  tree = await w.tap("Add a third approach");
  assert.equal(inputs(tree).filter((l) => l.endsWith(" name")).length, 3);
  assert.equal(disabled(tree, "Add a third approach"), true);
  assert.equal(inputs(tree).some((l) => l.includes("why not")), false);
  tree = await w.tap("Pick approach 2");
  assert.ok(has(tree, "Picked: this is your approach."));
  assert.ok(has(tree, "Not picked."));
  assert.deepEqual(inputs(tree).filter((l) => l.includes("why not")), ["Approach 1 why not", "Approach 3 why not"]);
  // Removing an earlier approach keeps the pick on the same one.
  tree = await w.tap("Remove approach 1");
  assert.deepEqual(inputs(tree).filter((l) => l.includes("why not")), ["Approach 2 why not"]);
  assert.ok(button(tree, "Pick approach 2"));
  assert.equal(button(tree, "Pick approach 1"), undefined);
});

test("at most five questions, and an unanswered one stays visibly open", async () => {
  const w = walk();
  await w.goTo(4);
  let tree = await w.settle();
  for (let i = 0; i < 5; i++) tree = await w.tap("Add a question");
  assert.equal(inputs(tree).filter((l) => l.startsWith("Question")).length, 5);
  assert.equal(disabled(tree, "Add a question"), true);
  await w.type("Question 1", "Who is it for?");
  tree = await w.type("Answer 1", "Gardeners");
  assert.equal(texts(tree).filter((t) => t === "Open: no answer yet.").length, 4);
});

test("the patch step offers the patch and the notes with their own Copy buttons", async () => {
  const w = walk();
  await w.goTo(3);
  await w.type("Approach 1 name", "Notify by push");
  await w.type("Approach 2 name", "Weekly digest");
  await w.tap("Pick approach 1");
  await w.type("Approach 2 why not", "Too slow");
  await w.goTo(4);
  await w.tap("Add a question");
  await w.type("Question 1", "How fast?");
  await w.goTo(5);
  await w.type("Why this order", "MoSCoW: alerts are a must.");
  await w.goTo(6);
  await w.type("Proposals JSON", "{\"milestones\":[]}");
  let tree = await w.goTo(7);
  assert.ok(has(tree, "becomes a Decision only when you record one"));
  tree = await w.tap("Prepare patch");
  assert.equal(JSON.stringify(w.calls.at(-1)), JSON.stringify(["etat-major.roadmap.preview", { proposal: "{\"milestones\":[]}", revision: "1" }]));
  assert.ok(has(tree, PATCH));
  await w.tap("Copy Git patch");
  await w.tap("Copy notes");
  assert.equal(w.copied[0], PATCH);
  for (const part of ["Notify by push (picked)", "Weekly digest (not picked)", "Why not: Too slow", "How fast?", "Open: no answer yet", "MoSCoW: alerts are a must."]) {
    assert.ok(w.copied[1]!.includes(part), part);
  }
  // Changing the proposals drops the old patch.
  await w.goTo(6);
  await w.type("Proposals JSON", "{}");
  assert.equal(has(await w.goTo(7), PATCH), false);
});

test("a refusal names the field in the user's words and keeps the notes available", async () => {
  const w = walk(() => ({ ok: false, code: "refused", message: "Field 'features.1.id': id already exists" }));
  await w.goTo(6);
  await w.type("Proposals JSON", "{}");
  await w.goTo(7);
  const tree = await w.tap("Prepare patch");
  assert.ok(has(tree, "Field 'features.1.id': id already exists"));
  assert.ok(has(tree, "That is feature 2 in your list."));
  assert.ok(has(tree, "Go back to Proposals"));
  assert.equal(button(tree, "Copy Git patch"), undefined);
  assert.ok(has(tree, "Your notes"));
});

test("a late patch for proposals that have since changed is discarded", async () => {
  let finish!: (value: unknown) => void;
  const w = walk(() => new Promise((resolve) => (finish = resolve)));
  await w.goTo(6);
  await w.type("Proposals JSON", "{}");
  await w.goTo(7);
  await w.tap("Prepare patch");
  await w.goTo(6);
  await w.type("Proposals JSON", "{ }");
  finish({ ok: true, patch: PATCH });
  assert.equal(has(await w.goTo(7), PATCH), false);
});

test("proposals over 64 KiB are refused on screen without a call, and never cut", async () => {
  const w = walk();
  await w.goTo(6);
  const big = "é".repeat(previewContract.PROPOSAL_LIMIT / 2 + 1);
  const tree = await w.type("Proposals JSON", big);
  const box = tree.find((n) => n.props.accessibilityLabel === "Proposals JSON")!;
  assert.equal(box.props.value, big);
  assert.equal(box.props.maxLength, undefined);
  assert.equal(box.props.autoCorrect, false);
  assert.ok(has(tree, "over the 64 KiB limit"));
  assert.equal(disabled(await w.goTo(7), "Prepare patch"), true);
});

test("closing an empty walk is immediate; a draft asks first", async () => {
  const empty = walk();
  await empty.tap("Close brainstorm");
  assert.equal(empty.closed.length, 1);
  const w = walk();
  await w.goTo(5);
  await w.type("Why this order", "because");
  let tree = await w.tap("Close brainstorm");
  assert.equal(w.closed.length, 0);
  assert.ok(has(tree, "Closing discards this draft."));
  tree = await w.tap("Keep working");
  assert.equal(has(tree, "Closing discards this draft."), false);
  await w.tap("Close brainstorm");
  await w.tap("Discard draft");
  assert.equal(w.closed.length, 1);
});

test("every control in the walk is at least 48 high", async () => {
  const w = walk();
  for (let step = 1; step <= 7; step++) {
    const tree = await w.goTo(step);
    for (const n of tree.filter((n) => n.type === "Pressable" || n.type === "TextInput")) {
      const style = Object.assign({}, ...[n.props.style].flat());
      assert.ok(style.minHeight >= 48, `step ${step}: ${String(n.props.accessibilityLabel ?? texts(hosts(n.props.children)))}`);
    }
  }
});

test("no walk input takes a credential", () => {
  const source = readFileSync(new URL("../client/BrainstormSteps.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /secureTextEntry|token|password|api.?key/i);
});

const toProposals = async (w: ReturnType<typeof walk>) => {
  await w.goTo(5);
  await w.type("Why this order", "keep me");
  await w.goTo(6);
  await w.type("Proposals JSON", "{}");
  return w.goTo(7);
};

test("a changed settings revision or a loading state keeps the draft, and Prepare patch waits for an acknowledgement", async () => {
  const w = walk();
  await toProposals(w);
  await w.tap("Prepare patch");
  let tree = await w.configure({ status: "loading" });
  assert.ok(has(tree, "Step 7 of 7"));
  assert.ok(has(tree, "keep me"));
  assert.equal(disabled(tree, "Prepare patch"), true);
  const loadsBefore = w.calls.filter(([name]) => name === "etat-major.planning.get").length;
  tree = await w.configure(ready("2"));
  assert.ok(has(tree, "keep me"));
  assert.ok(has(tree, "The settings changed while this draft was open."));
  assert.equal(has(tree, "The configured project changed"), false);
  assert.equal(disabled(tree, "Prepare patch"), true);
  // The patch prepared under the old settings is no longer offered.
  assert.equal(has(tree, PATCH), false);
  // The context lists are read again for the new settings.
  assert.equal(w.calls.filter(([name]) => name === "etat-major.planning.get").length, loadsBefore + 1);
  tree = await w.tap("Keep this draft");
  assert.equal(has(tree, "The settings changed"), false);
  assert.equal(disabled(tree, "Prepare patch"), false);
  await w.tap("Prepare patch");
  assert.equal((w.calls.at(-1)![1] as { revision: string }).revision, "2");
});

test("a changed project is named, and the notes stay copyable under the project they were written for", async () => {
  const w = walk();
  await toProposals(w);
  let tree = await w.configure(ready("2", "netlens"));
  assert.ok(has(tree, "The configured project changed from harbor to netlens."));
  assert.equal(disabled(tree, "Prepare patch"), true);
  await w.tap("Copy notes");
  assert.ok(w.copied.at(-1)!.startsWith("Brainstorm notes: harbor"));
  tree = await w.tap("Use this draft for netlens");
  assert.equal(disabled(tree, "Prepare patch"), false);
  await w.tap("Copy notes");
  assert.ok(w.copied.at(-1)!.startsWith("Brainstorm notes: netlens"));
});

test("a second tap on Prepare patch before the screen redraws starts nothing", async () => {
  const w = walk(() => new Promise(() => {}));
  const tree = await toProposals(w);
  press(tree, "Prepare patch");
  press(tree, "Prepare patch");
  assert.equal(w.calls.filter(([name]) => name === "etat-major.roadmap.preview").length, 1);
  // Edited proposals are different input and may be prepared while the old call still runs.
  await w.goTo(6);
  await w.type("Proposals JSON", "{ }");
  await w.goTo(7);
  await w.tap("Prepare patch");
  assert.equal(w.calls.filter(([name]) => name === "etat-major.roadmap.preview").length, 2);
});

test("notes with hidden characters stay selectable, and so does the patch when copying is unavailable", async () => {
  const hidden = "diff --git a/x b/x\u202e\n";
  const w = walk(() => ({ ok: true, patch: hidden }), undefined, false);
  await w.goTo(5);
  await w.type("Why this order", "👩\u200d🌾 co\u00adop \u202e");
  await w.goTo(6);
  await w.type("Proposals JSON", "{}");
  await w.goTo(7);
  const tree = await w.tap("Prepare patch");
  const selectable = tree.filter((n) => n.type === "Text" && n.props.selectable === true);
  assert.equal(selectable.length, 2);
  // Joiners and soft hyphens are ordinary writing; reordering characters are still marked.
  assert.ok(has(tree, "👩\u200d🌾 co\u00adop \ufffd"));
});

test("the generated brief stays mounted, hidden, while the person moves between steps", async () => {
  const w = walk();
  for (const step of [2, 3, 7, 1]) {
    const tree = await w.goTo(step);
    const holder = tree.find((n) => n.type === "View" && hosts(n.props.children).some((c) => c.type === "BriefStub") && (n.props.style as { display?: string }).display === "none");
    assert.ok(tree.some((n) => n.type === "BriefStub"), `step ${step}`);
    assert.equal(Boolean(holder), step !== 2, `step ${step}`);
  }
});

test("a first load told the exporter is busy is tried again", async () => {
  let busy = 1;
  const w = walk(undefined, (name) => {
    if (!name.startsWith("etat-major.planning")) return envelope(DiscoverPayload.parse(read("harbor-discover.json")));
    return busy-- > 0 ? { ok: false, code: "BUSY" } : envelope(PlanningPayload.parse(read("harbor-0.6.json")));
  });
  await w.settle();
  await w.settle();
  assert.ok(w.timers.length > 0);
  w.timers.at(-1)!();
  await w.settle();
  const tree = await w.settle();
  assert.ok(has(tree, "Flag silent sensors"));
});
