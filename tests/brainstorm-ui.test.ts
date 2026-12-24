import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as findingDraft from "../client/finding-draft.ts";
import * as brainstormModel from "../client/brainstorm-model.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as styles from "../client/styles.ts";
import * as viewModel from "../client/view-model.ts";
import * as contracts from "../shared/contracts.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as importContract from "../shared/research-import-contract.ts";
import * as previewContract from "../shared/roadmap-preview-contract.ts";
import * as researchLinks from "../client/research-links.ts";
import * as sanitize from "../shared/sanitize.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { assertNoReassurance, isBrainstormStep, isCopyStep, isPrStep, steps } from "./next-steps-check.ts";
import { assertActionsBeforePatch, assertPatchSelectable } from "./patch-layout-check.ts";
import { createPlugin } from "../server/plugin.ts";
import { createRunner } from "../server/runner.ts";
import { fakeServer } from "./fake-server.ts";
import { EXE, WS, goodEntries, harness } from "./runner-harness.ts";
import { hookRuntime, hosts, load, press, texts, type Node, type Props } from "./ui-harness.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8"));
const envelope = <T>(data: T) => ({ ok: true, data, exportedAt: new Date().toISOString(), version: "0.6.2" });
const PATCH = "diff --git a/features/harbor/0099-roadmap.md b/features/harbor/0099-roadmap.md\n";

const ready = (revision = "1", project = "harbor") => ({ status: "ready", revision, values: { project } });

function walk(preview: (input: { proposal: string; revision: string }) => unknown = () => ({ ok: true, patch: PATCH }), exports?: (name: string) => unknown, clipboard: boolean | "fails" = true, research: (name: string, input: unknown) => unknown = () => ({ ok: false, code: "unavailable" }), extra: Props = {}, compact = true) {
  const rt = hookRuntime();
  let settings: unknown = ready();
  const timers: Array<() => void> = [];
  const calls: Array<[string, unknown]> = [];
  const copied: string[] = [];
  const closed: true[] = [];
  const opened: string[] = [];
  const answer = exports ?? ((name: string) => name.startsWith("etat-major.planning")
    ? envelope(PlanningPayload.parse(read("harbor-0.6.json")))
    : envelope(DiscoverPayload.parse(read("harbor-discover.json"))));
  const rn = { Text: "Text", View: "View", TextInput: "TextInput" };
  const ui = clipboard === "fails" ? { copyText: async () => { throw new Error("no clipboard"); } } : clipboard ? { copyText: async (value: string) => void copied.push(value) } : {};
  const controls = load("controls.tsx");
  const steps = load("BrainstormSteps.tsx", {
    "react-native": rn,
    "./controls.tsx": controls,
    "./brainstorm-model.ts": brainstormModel,
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: (p: Props) => ({ type: "BriefStub", props: { revision: p.revision } }) },
    "../shared/roadmap-preview-contract.ts": previewContract,
  });
  const researchSteps = load("BrainstormResearch.tsx", {
    "react-native": rn,
    "./controls.tsx": controls,
    "./research-links.ts": researchLinks,
    "../shared/research-import-contract.ts": importContract,
    "../shared/roadmap-preview-contract.ts": previewContract,
    "../shared/sanitize.ts": sanitize,
  });
  const { BrainstormView } = load("BrainstormWalk.tsx", {
    react: rt.react,
    "react-native": rn,
    "@getpaseo/plugin/client": {
      useSettings: () => settings,
      openExternalUrl: async (url: string) => void opened.push(url),
      useRpc: (c: { name: string }) => async (input: { proposal: string; revision: string }) => {
        calls.push([c.name, input]);
        if (c.name === previewContract.roadmapPreview.name) return preview(input);
        return c.name.startsWith("etat-major.research.") ? research(c.name, input) : answer(c.name);
      },
    },
    "@getpaseo/plugin/client/ui": ui,
    "../shared/contracts.ts": contracts,
    "../shared/roadmap-preview-contract.ts": previewContract,
    "../shared/research-import-contract.ts": importContract,
    "../shared/sanitize.ts": sanitize,
    "./BrainstormSteps.tsx": steps,
    "./FindingDraft.tsx": load("FindingDraft.tsx", { "react-native": rn, "./controls.tsx": controls }),
    "./BrainstormResearch.tsx": researchSteps,
    "./research-links.ts": researchLinks,
    "./brainstorm-model.ts": brainstormModel,
    "./NextSteps.tsx": load("NextSteps.tsx"),
    "./controls.tsx": controls,
    "./settings-def.ts": { clientSettings: {} },
    "./styles.ts": styles,
    "./view-model.ts": viewModel,
    "./discover-view-model.ts": discoverModel,
    "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
  }, { setTimeout: (fn: () => void) => timers.push(fn), clearTimeout: () => {} });
  const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact }), onClose: () => closed.push(true), ...extra };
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
    for (let i = 0; i < 10; i++) {
      const at = Number(/^Step (\d) of 9/.exec(texts(tree).find((t) => t.startsWith("Step ")) ?? "")![1]);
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
  return { calls, copied, closed, opened, timers, settle, tap, type, goTo, configure };
}

const has = (tree: Node[], text: string) => texts(tree).some((t) => t.includes(text));
const button = (tree: Node[], label: string) => tree.find((n) => n.type === "Pressable" && texts(hosts(n.props.children)).includes(label));
const disabled = (tree: Node[], label: string) => Boolean(button(tree, label)?.props.disabled);
const inputs = (tree: Node[]) => tree.filter((n) => n.type === "TextInput").map((n) => String(n.props.accessibilityLabel));

test("the walk has nine counted steps with Back and Next, and loads planning before Discover", async () => {
  const w = walk();
  await w.settle();
  await w.settle();
  let tree = await w.settle();
  assert.deepEqual(w.calls.map(([name]) => name), ["etat-major.planning.get", "etat-major.discover.get"]);
  assert.ok(has(tree, "Step 1 of 9: What exists"));
  assert.equal(disabled(tree, "Back"), true);
  const titles = ["Research brief", "Import findings", "Approaches", "Questions", "Why this order", "Proposals", "Link findings", "Patch"];
  for (const [i, title] of titles.entries()) {
    tree = await w.tap("Next");
    assert.ok(has(tree, `Step ${i + 2} of 9: ${title}`), title);
  }
  assert.equal(button(tree, "Next"), undefined);
  assert.ok(has(await w.tap("Back"), "Step 8 of 9: Link findings"));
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
  assert.ok(has(await w.tap("Next"), "Step 2 of 9"));
});

test("the brief step reuses the project research brief with the settings revision", async () => {
  const w = walk();
  const tree = await w.goTo(2);
  assert.equal(tree.find((n) => n.type === "BriefStub")?.props.revision, "1");
});

test("two or three approaches, one picked in words, with why not for the others", async () => {
  const w = walk();
  let tree = await w.goTo(4);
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
  await w.goTo(5);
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
  await w.goTo(4);
  await w.type("Approach 1 name", "Notify by push");
  await w.type("Approach 2 name", "Weekly digest");
  await w.tap("Pick approach 1");
  await w.type("Approach 2 why not", "Too slow");
  await w.goTo(5);
  await w.tap("Add a question");
  await w.type("Question 1", "How fast?");
  await w.goTo(6);
  await w.type("Why this order", "MoSCoW: alerts are a must.");
  await w.goTo(7);
  await w.type("Proposals JSON", "{\"milestones\":[]}");
  let tree = await w.goTo(9);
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
  await w.goTo(7);
  await w.type("Proposals JSON", "{}");
  assert.equal(has(await w.goTo(9), PATCH), false);
});

test("a refusal names the field in the user's words and keeps the notes available", async () => {
  const w = walk(() => ({ ok: false, code: "refused", message: "Field 'features.1.id': id already exists" }));
  await w.goTo(7);
  await w.type("Proposals JSON", "{}");
  await w.goTo(9);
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
  await w.goTo(7);
  await w.type("Proposals JSON", "{}");
  await w.goTo(9);
  await w.tap("Prepare patch");
  await w.goTo(7);
  await w.type("Proposals JSON", "{ }");
  finish({ ok: true, patch: PATCH });
  assert.equal(has(await w.goTo(9), PATCH), false);
});

test("proposals over 64 KiB are refused on screen without a call, and never cut", async () => {
  const w = walk();
  await w.goTo(7);
  const big = "é".repeat(previewContract.PROPOSAL_LIMIT / 2 + 1);
  const tree = await w.type("Proposals JSON", big);
  const box = tree.find((n) => n.props.accessibilityLabel === "Proposals JSON")!;
  assert.equal(box.props.value, big);
  assert.equal(box.props.maxLength, undefined);
  assert.equal(box.props.autoCorrect, false);
  assert.ok(has(tree, "over the 64 KiB limit"));
  assert.equal(disabled(await w.goTo(9), "Prepare patch"), true);
});

test("closing an empty walk is immediate; a draft asks first", async () => {
  const empty = walk();
  await empty.tap("Close brainstorm");
  assert.equal(empty.closed.length, 1);
  const w = walk();
  await w.goTo(6);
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
  for (let step = 1; step <= 9; step++) {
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
  await w.goTo(6);
  await w.type("Why this order", "keep me");
  await w.goTo(7);
  await w.type("Proposals JSON", "{}");
  return w.goTo(9);
};

test("a changed settings revision or a loading state keeps the draft, and Prepare patch waits for an acknowledgement", async () => {
  const w = walk();
  await toProposals(w);
  await w.tap("Prepare patch");
  let tree = await w.configure({ status: "loading" });
  assert.ok(has(tree, "Step 9 of 9"));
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
  await w.goTo(7);
  await w.type("Proposals JSON", "{ }");
  await w.goTo(9);
  await w.tap("Prepare patch");
  assert.equal(w.calls.filter(([name]) => name === "etat-major.roadmap.preview").length, 2);
});

test("notes with hidden characters stay selectable, and so does the patch when copying is unavailable", async () => {
  const hidden = "diff --git a/x b/x\u202e\n";
  const w = walk(() => ({ ok: true, patch: hidden }), undefined, false);
  await w.goTo(6);
  await w.type("Why this order", "👩\u200d🌾 co\u00adop \u202e");
  await w.goTo(7);
  await w.type("Proposals JSON", "{}");
  await w.goTo(9);
  const tree = await w.tap("Prepare patch");
  const selectable = tree.filter((n) => n.type === "Text" && n.props.selectable === true);
  assert.equal(selectable.length, 2);
  // Joiners and soft hyphens are ordinary writing; reordering characters are still marked.
  assert.ok(has(tree, "👩\u200d🌾 co\u00adop \ufffd"));
});

test("the generated brief stays mounted, hidden, while the person moves between steps", async () => {
  const w = walk();
  for (const step of [2, 4, 9, 1]) {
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

// ---- Import findings, Link findings and the combined patch ----

const IMPORT_PATCH = "diff --git a/research/0008-chatgpt-research.md b/research/0008-chatgpt-research.md\nnew file mode 100644\n";
const IMPORTED = { ok: true, patch: IMPORT_PATCH, id: "0008", findings: [{ id: "f1", text: "Users want a timeline." }, { id: "f2", text: "Recovery rows are ordered." }] };
const PROPOSALS = JSON.stringify({ milestones: [], features: [{ id: "0098", title: "Local host event timeline" }, { id: "0099", title: "Recovery rows" }] });
const DIGEST = "a".repeat(64);
const { followNote } = load("NextSteps.tsx") as { followNote: (remembered: boolean) => string };
// The walk runs in another realm, so its objects are compared by value.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const COMBINED = { ok: true, patch: PATCH, importPatch: IMPORT_PATCH, draft: { repository: "example/project", digest: DIGEST, files: 3 } };

type Research = (name: string, input: unknown) => unknown;
const withResearch = (extra: Partial<Record<string, unknown>> = {}) => {
  const answers: Record<string, unknown> = { "etat-major.research.import-preview": IMPORTED, "etat-major.research.create-draft": { ok: true, number: 31, remembered: true }, ...extra };
  return walk((input) => (input as { importAnswer?: string }).importAnswer ? COMBINED : { ok: true, patch: PATCH }, undefined, true, ((name: string) => (typeof answers[name] === "function" ? (answers[name] as () => unknown)() : answers[name])) as Research);
};
const importAnswer = async (w: ReturnType<typeof walk>, answer = "### F1\nClaim: x\n") => {
  await w.goTo(3);
  await w.type("Research answer", answer);
  return w.tap("Preview import");
};

test("the import step previews the patch, lists the findings and copies the patch, and nothing is sent anywhere else", async () => {
  const w = withResearch();
  const tree = await importAnswer(w);
  assert.deepEqual(plain(w.calls.at(-1)), ["etat-major.research.import-preview", { answer: "### F1\nClaim: x\n", revision: "1" }]);
  assert.ok(has(tree, "Research 0008 would be created with 2 findings."));
  assert.ok(has(tree, "f1: Users want a timeline."));
  assert.ok(has(tree, "f2: Recovery rows are ordered."));
  assert.ok(has(tree, "ai-generated and unreviewed"));
  assert.ok(has(tree, IMPORT_PATCH));
  await w.tap("Copy import patch");
  assert.deepEqual(plain(w.copied), [IMPORT_PATCH]);
});

test("an exporter older than 0.8.0 gets a plain message and the rest of the walk still works", async () => {
  const w = withResearch({ "etat-major.research.import-preview": { ok: false, code: "exporter-too-old" } });
  let tree = await importAnswer(w);
  assert.ok(has(tree, "Importing findings needs État-major 0.8.0 or newer."));
  assert.ok(has(tree, "The other steps work as they are."));
  assert.equal(button(tree, "Copy import patch"), undefined);
  tree = await w.tap("Next");
  assert.ok(has(tree, "Step 4 of 9: Approaches"));
});

test("a refusal names the field, and an answer over the limit is refused on screen without a call", async () => {
  const w = withResearch({ "etat-major.research.import-preview": { ok: false, code: "refused", message: "Field 'Kind': line 5: Input should be 'reddit'" } });
  const tree = await importAnswer(w);
  assert.ok(has(tree, "État-major did not accept the answer."));
  assert.ok(has(tree, "Field 'Kind': line 5: Input should be 'reddit'"));
  const big = withResearch();
  await big.goTo(3);
  const over = await big.type("Research answer", "é".repeat(importContract.ANSWER_LIMIT / 2 + 1));
  assert.ok(has(over, "over the 128 KiB limit"));
  assert.equal(disabled(over, "Preview import"), true);
  assert.equal(big.calls.some(([name]) => name === "etat-major.research.import-preview"), false);
});

test("the link step lists each proposed feature with the imported findings and ticks them one by one", async () => {
  const w = withResearch();
  await importAnswer(w);
  await w.goTo(7);
  await w.type("Proposals JSON", PROPOSALS);
  let tree = await w.goTo(8);
  assert.ok(has(tree, "Feature 1: Local host event timeline (0098)"));
  assert.ok(has(tree, "Feature 2: Recovery rows (0099)"));
  assert.ok(has(tree, "No findings linked."));
  tree = await w.tap("Link f1 to feature 1");
  tree = await w.tap("Link f2 to feature 1");
  tree = await w.tap("Link f2 to feature 2");
  assert.ok(has(tree, "Linked: f1, f2"));
  assert.ok(has(tree, "Linked: f2"));
  assert.ok(has(tree, "3 links will be added as research:0008#fN."));
  tree = await w.tap("Unlink f1 from feature 1");
  assert.ok(has(tree, "2 links will be added as research:0008#fN."));
  assert.ok(button(tree, "Link f1 to feature 1"));
});

test("the link step says what is missing instead of offering nothing", async () => {
  const w = withResearch();
  assert.ok(has(await w.goTo(8), "Preview the import first."));
  await importAnswer(w);
  await w.goTo(7);
  await w.type("Proposals JSON", "{\"milestones\":[]}");
  assert.ok(has(await w.goTo(8), "There are no features in the proposals yet."));
  await w.goTo(7);
  await w.type("Proposals JSON", '{"features":[{"id":"1"}],"features":[]}');
  assert.ok(has(await w.goTo(8), "repeat a key"));
  await w.goTo(7);
  await w.type("Proposals JSON", "{oops");
  assert.ok(has(await w.goTo(8), "not a JSON object with a features list"));
});

test("Prepare patch with an import sends the answer, the id and the proposals with the links, and shows both patches", async () => {
  const w = withResearch();
  await importAnswer(w);
  await w.goTo(7);
  await w.type("Proposals JSON", PROPOSALS);
  await w.goTo(8);
  await w.tap("Link f1 to feature 1");
  await w.tap("Link f2 to feature 1");
  await w.goTo(9);
  const tree = await w.tap("Prepare patch");
  const [name, input] = w.calls.at(-1) as [string, { proposal: string; revision: string; importAnswer: string; researchId: string }];
  assert.equal(name, "etat-major.roadmap.preview");
  assert.equal(input.importAnswer, "### F1\nClaim: x\n");
  assert.equal(input.researchId, "0008");
  assert.equal(input.revision, "1");
  assert.deepEqual(JSON.parse(input.proposal).features[0].research, ["research:0008#f1", "research:0008#f2"]);
  assert.equal(JSON.parse(input.proposal).features[1].research, undefined);
  assert.ok(has(tree, "Includes research 0008"));
  assert.ok(has(tree, IMPORT_PATCH + PATCH));
  await w.tap("Copy Git patch");
  assert.equal(w.copied[0], IMPORT_PATCH + PATCH);
});

test("changing the answer drops the preview and the links, and changing the proposals drops the links", async () => {
  const w = withResearch();
  await importAnswer(w);
  await w.goTo(7);
  await w.type("Proposals JSON", PROPOSALS);
  await w.goTo(8);
  await w.tap("Link f1 to feature 1");
  await w.goTo(7);
  await w.type("Proposals JSON", PROPOSALS + " ");
  assert.ok(has(await w.goTo(8), "No findings linked."));
  await w.tap("Link f1 to feature 1");
  await w.goTo(3);
  const tree = await w.type("Research answer", "### F1\nClaim: changed\n");
  assert.equal(has(tree, "would be created"), false);
  assert.ok(has(await w.goTo(8), "Preview the import first."));
  await w.goTo(9);
  await w.tap("Prepare patch");
  assert.equal("importAnswer" in (w.calls.at(-1)![1] as object), false);
});

test("without an import the roadmap patch is prepared exactly as before", async () => {
  const w = withResearch();
  await w.goTo(7);
  await w.type("Proposals JSON", PROPOSALS);
  await w.goTo(9);
  const tree = await w.tap("Prepare patch");
  assert.deepEqual(plain(w.calls.at(-1)), ["etat-major.roadmap.preview", { proposal: PROPOSALS, revision: "1" }]);
  assert.equal(has(tree, "Includes research"), false);
  assert.equal(button(tree, "Create draft PR"), undefined);
});

test("links that cannot be written into the proposals block Prepare patch with the reason", async () => {
  const w = withResearch();
  await importAnswer(w);
  await w.goTo(7);
  await w.type("Proposals JSON", '{"features":[{"id":"1","research":"x"}]}');
  await w.goTo(8);
  await w.tap("Link f1 to feature 1");
  const tree = await w.goTo(9);
  assert.ok(has(tree, "The links cannot be added because a feature's research is not a list."));
  assert.equal(disabled(tree, "Prepare patch"), true);
});

test("a combined failure for an older exporter or a moved research id is said plainly", async () => {
  for (const [code, text] of [["exporter-too-old", "needs État-major 0.8.0 or newer"], ["import-changed", "next free research ID changed"]] as const) {
    const w = withResearch();
    await importAnswer(w);
    await w.goTo(7);
    await w.type("Proposals JSON", PROPOSALS);
    const failing = walk(() => ({ ok: false, code }), undefined, true, ((name: string) => (name.endsWith("import-preview") ? IMPORTED : undefined)) as Research);
    await importAnswer(failing);
    await failing.goTo(7);
    await failing.type("Proposals JSON", PROPOSALS);
    await failing.goTo(9);
    assert.ok(has(await failing.tap("Prepare patch"), text), code);
  }
});

const readyToPublish = async (w = withResearch()) => {
  await importAnswer(w);
  await w.goTo(7);
  await w.type("Proposals JSON", PROPOSALS);
  await w.goTo(9);
  return { w, tree: await w.tap("Prepare patch") };
};

test("publishing is offered only with the offer from the preview, before the diff it sends, and sends the same inputs and digest", async () => {
  const { w, tree } = await readyToPublish();
  assert.ok(has(tree, "Publishing sends 3 new files to example/project as a draft pull request. The diff below is what is sent."));
  const done = await w.tap("Create draft PR");
  assert.deepEqual(plain(w.calls.at(-1)), ["etat-major.research.create-draft", { answer: "### F1\nClaim: x\n", proposal: PROPOSALS, researchId: "0008", revision: "1", digest: DIGEST }]);
  assert.ok(has(done, "Draft PR #31 created in example/project."));
  assert.ok(has(done, followNote(true)));
  assert.equal(button(done, "Create draft PR"), undefined);
  await w.tap("Open pull request");
  assert.deepEqual(plain(w.opened), ["https://github.com/example/project/pull/31"]);
  assert.equal(w.calls.filter(([name]) => name === "etat-major.research.create-draft").length, 1);
});

test("a published pull request whose link was not saved says that Needs you will not list it", async () => {
  const { w } = await readyToPublish(withResearch({ "etat-major.research.create-draft": { ok: true, number: 31, remembered: false } }));
  const tree = await w.tap("Create draft PR");
  assert.ok(has(tree, followNote(false)));
  assert.ok(!has(tree, followNote(true)));
});

test("with no publishing configured the patch can only be copied", async () => {
  const w = walk((input) => ((input as { importAnswer?: string }).importAnswer ? { ok: true, patch: PATCH, importPatch: IMPORT_PATCH } : { ok: true, patch: PATCH }), undefined, true, ((name: string) => (name.endsWith("import-preview") ? IMPORTED : undefined)) as Research);
  const { tree } = await readyToPublish(w);
  assert.equal(button(tree, "Create draft PR"), undefined);
  assert.ok(button(tree, "Copy Git patch"));
});

test("each publishing failure says what to do and offers a retry", async () => {
  for (const [code, text] of [
    ["changed", "Prepare the patch again"], ["base-changed", "already exists on GitHub"], ["github-failed", "GitHub did not confirm"], ["unavailable", "unavailable on this daemon"],
  ] as const) {
    const { w } = await readyToPublish(withResearch({ "etat-major.research.create-draft": { ok: false, code } }));
    const tree = await w.tap("Create draft PR");
    assert.ok(has(tree, text), code);
    assert.ok(button(tree, "Create draft PR"), code);
  }
  const { w } = await readyToPublish(withResearch({ "etat-major.research.create-draft": () => { throw new Error("boom"); } }));
  assert.ok(has(await w.tap("Create draft PR"), "GitHub did not confirm"));
});

test("a settings change after the preview hides the publish offer", async () => {
  const { w } = await readyToPublish();
  const tree = await w.configure(ready("2"));
  assert.equal(button(tree, "Create draft PR"), undefined);
});

test("the new steps hold no credential field and the walk calls nothing but the plugin's own RPCs", () => {
  for (const file of ["BrainstormResearch.tsx", "research-links.ts", "BrainstormWalk.tsx"]) {
    const source = readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /secureTextEntry|token|password|api.?key|fetch\(|child_process/i, file);
  }
});

test("an import preview that returns after the answer changed is dropped, and one that returns after other edits is kept", async () => {
  let finish!: (value: unknown) => void;
  const late = walk(undefined, undefined, true, ((name: string) => (name.endsWith("import-preview") ? new Promise((resolve) => (finish = resolve)) : undefined)) as Research);
  await late.goTo(3);
  await late.type("Research answer", "### F1\n");
  await late.tap("Preview import");
  await late.type("Research answer", "### F1\nedited");
  finish(IMPORTED);
  const tree = await late.settle();
  assert.equal(has(tree, "would be created"), false);
  assert.equal(disabled(tree, "Preview import"), false);
  let finish2!: (value: unknown) => void;
  const kept = walk(undefined, undefined, true, ((name: string) => (name.endsWith("import-preview") ? new Promise((resolve) => (finish2 = resolve)) : undefined)) as Research);
  await kept.goTo(3);
  await kept.type("Research answer", "### F1\n");
  await kept.tap("Preview import");
  await kept.goTo(7);
  await kept.type("Proposals JSON", PROPOSALS);
  finish2(IMPORTED);
  assert.ok(has(await kept.goTo(3), "Research 0008 would be created"));
});

test("next steps follow a copied patch or a created draft PR, and appear before neither", async () => {
  const w = walk();
  await w.goTo(7);
  await w.type("Proposals JSON", "{\"milestones\":[]}");
  await w.goTo(9);
  const ready = await w.tap("Prepare patch");
  assert.ok(has(ready, PATCH));
  assert.deepEqual(steps(texts(ready)), []);
  const copied = texts(await w.tap("Copy Git patch"));
  assert.equal(steps(copied).length, 1);
  assert.ok(isBrainstormStep(steps(copied)[0]!));
  assert.ok(copied.some((line) => line.includes("close Brainstorm, then tap Refresh")));
  assertNoReassurance(copied);
  // Changing the proposals drops the patch and its next steps.
  await w.goTo(7);
  await w.type("Proposals JSON", "{\"milestones\":[],\"features\":[]}");
  await w.goTo(9);
  assert.deepEqual(steps(texts(await w.tap("Prepare patch"))), []);

  const { w: publish, tree } = await readyToPublish();
  assert.deepEqual(steps(texts(tree)), []);
  const made = texts(await publish.tap("Create draft PR"));
  assert.ok(made.includes("Draft PR #31 created in example/project."));
  assert.equal(steps(made).length, 1);
  assert.ok(isPrStep(steps(made)[0]!));
  assert.ok(!isCopyStep(steps(made)[0]!));
  assertNoReassurance(made);
});

test("brainstorm patch step: Create draft PR then Copy come before the patch, each confirmation sits under its button, not below Your notes", async () => {
  const { w, tree } = await readyToPublish();
  const patch = IMPORT_PATCH + PATCH;
  assertActionsBeforePatch(tree, { primary: "Create draft PR", patch, before: ["Copy Git patch"] });
  assert.ok(texts(tree).indexOf("Create draft PR") < texts(tree).indexOf("Copy Git patch"));
  assertPatchSelectable(tree, patch);
  const copied = await w.tap("Copy Git patch");
  assertActionsBeforePatch(copied, { primary: "Create draft PR", lastAction: "Copy Git patch", confirmation: "Git patch copied.", patch });
  const lines = texts(copied);
  assert.ok(lines.indexOf("Git patch copied.") < lines.indexOf("Your notes"), "confirmation is not below the notes card");
  const next = lines.filter(isBrainstormStep);
  assert.equal(next.length, 1);
  assert.ok(lines.indexOf(next[0]!) > lines.indexOf("Git patch copied.") && lines.indexOf(next[0]!) < lines.indexOf(patch));
  assert.equal(lines.filter((line) => line === "Git patch copied.").length, 1);
});

test("brainstorm without publishing: Copy is the only action, before the patch, with its confirmation under it", async () => {
  const w = walk((input) => ((input as { importAnswer?: string }).importAnswer ? { ok: true, patch: PATCH, importPatch: IMPORT_PATCH } : { ok: true, patch: PATCH }), undefined, true, ((name: string) => (name.endsWith("import-preview") ? IMPORTED : undefined)) as Research);
  const { tree } = await readyToPublish(w);
  const patch = IMPORT_PATCH + PATCH;
  assert.equal(button(tree, "Create draft PR"), undefined);
  assertActionsBeforePatch(tree, { primary: "Copy Git patch", patch });
  const copied = await w.tap("Copy Git patch");
  assertActionsBeforePatch(copied, { primary: "Copy Git patch", confirmation: "Git patch copied.", patch });
  assertPatchSelectable(copied, patch);
});

test("brainstorm: the notes confirmation sits under Copy notes, and a copy failure sits under the control that failed", async () => {
  const w = walk();
  await w.goTo(4);
  await w.type("Approach 1 name", "Notify by push");
  await w.goTo(7);
  await w.type("Proposals JSON", "{\"milestones\":[]}");
  await w.goTo(9);
  await w.tap("Prepare patch");
  const copied = await w.tap("Copy notes");
  const lines = texts(copied);
  assert.equal(lines[lines.indexOf("Copy notes") + 1], "Notes copied.");
  assert.ok(!lines.slice(0, lines.indexOf("Your notes")).includes("Notes copied."));
});

test("Import findings: Copy import patch comes first, its confirmation under it, then the patch, which stays selectable", async () => {
  const w = withResearch();
  const before = await importAnswer(w);
  assertActionsBeforePatch(before, { primary: "Copy import patch", patch: IMPORT_PATCH });
  assertPatchSelectable(before, IMPORT_PATCH);
  const copied = await w.tap("Copy import patch");
  assertActionsBeforePatch(copied, { primary: "Copy import patch", confirmation: "Import patch copied.", patch: IMPORT_PATCH });
  assertPatchSelectable(copied, IMPORT_PATCH);
  assert.equal(texts(copied).filter((line) => line === "Import patch copied.").length, 1);
});

const UNAVAILABLE = "Copying is unavailable here. Select the text instead.";
const count = (tree: Node[], line: string) => texts(tree).filter((t) => t === line).length;

test("Import findings: a copy failure sits under the button, and still shows once the import preview is gone", async () => {
  const w = walk(undefined, undefined, "fails", ((name: string) => (name.endsWith("import-preview") ? IMPORTED : undefined)) as Research);
  await importAnswer(w);
  const failed = await w.tap("Copy import patch");
  assertActionsBeforePatch(failed, { primary: "Copy import patch", confirmation: UNAVAILABLE, patch: IMPORT_PATCH });
  assert.equal(count(failed, UNAVAILABLE), 1);
  const edited = await w.type("Research answer", "### F1\nClaim: changed\n");
  assert.equal(has(edited, "would be created"), false);
  assert.equal(count(edited, UNAVAILABLE), 1);
});

test("Patch step: a copy failure is still shown after the patch card goes away, and only once while it is there", async () => {
  const w = walk(undefined, undefined, "fails");
  await w.goTo(7);
  await w.type("Proposals JSON", "{\"milestones\":[]}");
  await w.goTo(9);
  await w.tap("Prepare patch");
  const failed = await w.tap("Copy Git patch");
  assertActionsBeforePatch(failed, { primary: "Copy Git patch", confirmation: UNAVAILABLE, patch: PATCH });
  assert.equal(count(failed, UNAVAILABLE), 1);
  const gone = await w.configure(ready("2"));
  assert.equal(has(gone, PATCH), false);
  assert.equal(count(gone, UNAVAILABLE), 1);
  const notes = walk(undefined, undefined, "fails");
  await notes.goTo(4);
  await notes.type("Approach 1 name", "Notify by push");
  await notes.goTo(9);
  const noted = await notes.tap("Copy notes");
  assert.equal(count(noted, UNAVAILABLE), 1);
  assert.equal(texts(noted)[texts(noted).indexOf("Copy notes") + 1], UNAVAILABLE);
});

test("copy then create the draft PR leaves exactly one next-step block, the pull request one", async () => {
  const { w } = await readyToPublish();
  const copied = texts(await w.tap("Copy Git patch"));
  assert.equal(steps(copied).length, 1);
  assert.ok(isBrainstormStep(steps(copied)[0]!));
  const made = texts(await w.tap("Create draft PR"));
  assert.ok(made.includes("Draft PR #31 created in example/project."));
  assert.equal(steps(made).length, 1);
  assert.ok(isPrStep(steps(made)[0]!));
});

// ---- What each step feeds ----

// Every field of every step gets its own marker. What the walk sends to the patch builder (the proposals text and the
// pasted answer) and the notes it shows are then compared with the line each step shows, so a line cannot drift.
const MARK = (name: string) => `MARK_${name}`;
const feedsLine = (tree: Node[]) => {
  const lines = texts(tree);
  return lines[lines.findIndex((t) => t.startsWith("Step ")) + 1]!;
};

test("each step's line says what the patch builder and the notes really receive", async () => {
  const w = withResearch();
  const found: Record<number, string> = {};
  const answer = `### F1\nClaim: ${MARK("answer")}\n`;
  await w.goTo(3);
  await w.type("Research answer", answer);
  await w.tap("Preview import");
  await w.goTo(4);
  await w.type("Approach 1 name", MARK("a1name"));
  await w.type("Approach 1 summary", MARK("a1summary"));
  await w.type("Approach 1 trade-offs", MARK("a1tradeoffs"));
  await w.tap("Pick approach 1");
  await w.type("Approach 2 name", MARK("a2name"));
  await w.type("Approach 2 why not", MARK("a2whynot"));
  await w.goTo(5);
  await w.tap("Add a question");
  await w.type("Question 1", MARK("question"));
  await w.type("Answer 1", MARK("answerq"));
  await w.goTo(6);
  await w.type("Why this order", MARK("rationale"));
  await w.goTo(7);
  const proposal = JSON.stringify({ milestones: [], features: [{ id: "0098", title: MARK("proposal") }, { id: "0099", title: "Recovery rows" }] });
  await w.type("Proposals JSON", proposal);
  await w.goTo(8);
  await w.tap("Link f1 to feature 1");
  for (let i = 0; i < 9; i++) found[i] = feedsLine(await w.goTo(i + 1));
  const patchTree = await w.tap("Prepare patch");
  const sent = JSON.stringify(plain(w.calls.filter(([name]) => name === previewContract.roadmapPreview.name || name.endsWith("import-preview"))));
  const notes = texts(patchTree).join("\n");
  const fields: Record<number, string[]> = {
    2: [MARK("answer")], 3: ["a1name", "a1summary", "a1tradeoffs", "a2name", "a2whynot"].map(MARK),
    4: [MARK("question"), MARK("answerq")], 5: [MARK("rationale")], 6: [MARK("proposal")], 7: ["research:0008#f1"],
  };
  const patchStep = /^Goes into the patch/, notesStep = /^Notes only, not in the patch/, reference = /^Reference only\. Not in the patch or the notes\./;
  for (let step = 0; step < 8; step++) {
    const marks = fields[step] ?? [];
    const inPatch = marks.length > 0 && marks.every((m) => sent.includes(m));
    const inNotes = marks.length > 0 && marks.every((m) => notes.includes(m));
    assert.ok(marks.every((m) => sent.includes(m)) || marks.every((m) => !sent.includes(m)), `step ${step + 1} fields go together`);
    const line = found[step]!;
    assert.equal(patchStep.test(line), inPatch, `step ${step + 1}: ${line}`);
    assert.equal(notesStep.test(line), !inPatch && inNotes, `step ${step + 1}: ${line}`);
    assert.equal(reference.test(line), !inPatch && !inNotes, `step ${step + 1}: ${line}`);
  }
  assert.ok(found[8]!.includes("Import findings, Proposals and Link findings"));
  assert.ok(found[8]!.includes("Approaches, Questions and Why this order"));
});

test("steps marked Optional can be skipped and the patch still prepares; the step marked Needed is needed", async () => {
  const w = walk();
  await w.settle();
  let tree = await w.settle();
  const optional: number[] = [];
  const needed: number[] = [];
  for (let step = 0; step < 8; step++) {
    const line = feedsLine(tree);
    if (line.endsWith("Optional.")) optional.push(step);
    if (line.includes("Needed to prepare it")) needed.push(step);
    tree = await w.tap("Next");
  }
  assert.deepEqual(optional, [2, 3, 4, 5, 7]);
  assert.deepEqual(needed, [6]);
  // None of the optional steps was touched: only the proposals were typed.
  await w.goTo(7);
  await w.type("Proposals JSON", "{\"milestones\":[]}");
  await w.goTo(9);
  const patch = await w.tap("Prepare patch");
  assert.ok(has(patch, PATCH));
  assert.deepEqual(plain(w.calls.at(-1)), ["etat-major.roadmap.preview", { proposal: "{\"milestones\":[]}", revision: "1" }]);
  // And with everything else filled, an empty proposals text still cannot be prepared.
  const empty = walk();
  await empty.goTo(4);
  await empty.type("Approach 1 name", "x");
  assert.equal(disabled(await empty.goTo(9), "Prepare patch"), true);
});

// Starting from a reviewed finding (client/finding-draft.ts).

const discoverData = () => DiscoverPayload.parse(read("harbor-discover.json"));
const CITE = (() => {
  const vm = discoverModel.buildDiscoverVm(envelope(discoverData()));
  return findingDraft.citationFor(vm, vm.research[0]!, vm.research[0]!.findings[0]!)!;
})();
const CITED = `${PATCH}+research:\n+- ${CITE.ref}\n+milestones: []\n`;
const proposalText = (tree: Node[]) => String(tree.find((n) => n.props.accessibilityLabel === "Proposals JSON")!.props.value);

// A walk started from the finding. `data` is what a fresh Discover export returns, and can be changed by the test.
function fromFinding(patch: () => unknown = () => ({ ok: true, patch: CITED }), research?: (name: string) => unknown, compact = true, check?: () => unknown) {
  const state = { data: discoverData() as DiscoverPayload | null };
  const live = check ?? (() => (state.data ? envelope(state.data) : { ok: false, code: "BUSY" }));
  const w = walk(patch, (name) => name.startsWith("etat-major.planning") ? envelope(PlanningPayload.parse(read("harbor-0.6.json")))
    : name === "etat-major.discover.check" ? live() : envelope(discoverData()), true, research, { cite: CITE }, compact);
  const load3 = async () => { await w.settle(); await w.settle(); return w.settle(); };
  const place = async () => { await load3(); await w.type("Feature title", "Silent sensor list"); return w.tap("Put this draft in Proposals"); };
  return { ...w, state, load3, place };
}

test("a walk from a finding opens on Proposals with the citation in full, and the form writes it into the proposals", async () => {
  const w = fromFinding();
  let tree = await w.load3();
  assert.ok(has(tree, "Step 7 of 9: Proposals"));
  for (const text of [`Cites ${CITE.ref}`, CITE.text, CITE.sourceUrl!, `Source date ${CITE.sourceDate}`]) assert.ok(texts(tree).includes(text), text);
  assert.equal(disabled(tree, "Put this draft in Proposals"), true);
  assert.ok(has(tree, "Still needed: a feature title."));
  tree = await w.place();
  assert.deepEqual(JSON.parse(proposalText(tree)), { milestones: [], features: [{ id: "0002", title: "Silent sensor list", research: [CITE.ref] }] });
  assert.ok(!w.calls.some(([name]) => /preview|create|refresh/.test(name)), "placing the draft sends nothing");
  await w.goTo(9);
  tree = await w.tap("Prepare patch");
  const sent = w.calls.find(([name]) => name === previewContract.roadmapPreview.name)![1] as { proposal: string };
  assert.ok(sent.proposal.includes(CITE.ref), "État-major builds the patch from the cited proposal");
  assert.ok(texts(tree).includes(`This patch cites ${CITE.ref}.`));
  assert.ok(texts(tree).includes(CITE.text), "the finding is readable beside the patch");
  assert.ok(texts(tree).includes(CITED));
});

test("a milestone draft carries the citation on its first feature, and says why", async () => {
  const w = fromFinding();
  await w.load3();
  let tree = await w.tap("Draft a milestone instead");
  assert.ok(has(tree, "A milestone record holds no research links, so the citation goes on the feature."));
  await w.type("Milestone title", "Trust the readings");
  await w.type("Milestone outcome", "Operators\nsee silent sensors");
  await w.type("Feature title", "Silent sensor list");
  assert.ok(has(await w.settle(), "Still needed: a horizon."));
  await w.tap("Pick horizon next");
  tree = await w.tap("Put this draft in Proposals");
  assert.deepEqual(JSON.parse(proposalText(tree)), {
    milestones: [{ id: "m2", title: "Trust the readings", horizon: "next", outcome: "Operators see silent sensors" }],
    features: [{ id: "0002", title: "Silent sensor list", research: [CITE.ref], milestones: ["milestone:harbor/m2"] }],
  });
});

test("text already in Proposals is replaced only after a yes, and a draft the form put there is updated without asking", async () => {
  const w = fromFinding();
  await w.load3();
  await w.type("Proposals JSON", "my own words");
  let tree = await w.place();
  assert.equal(proposalText(tree), "my own words");
  tree = await w.tap("Keep my text");
  assert.equal(proposalText(tree), "my own words");
  await w.tap("Put this draft in Proposals");
  tree = await w.tap("Replace proposals");
  assert.ok(proposalText(tree).includes("Silent sensor list"));
  await w.type("Feature title", "Silent sensors");
  tree = await w.tap("Put this draft in Proposals");
  assert.ok(proposalText(tree).includes('"Silent sensors"'));
  // Edited by hand after it was placed: it is the person's text again.
  await w.type("Proposals JSON", `${proposalText(tree)} `);
  await w.type("Feature title", "Third title");
  tree = await w.tap("Put this draft in Proposals");
  assert.ok(button(tree, "Replace proposals"));
  assert.ok(!proposalText(tree).includes("Third title"));
});

test("a finding that changed, lost its review or cannot be checked gives no patch and says why", async () => {
  const cases: Array<[(d: DiscoverPayload) => DiscoverPayload | null, string]> = [
    [(d) => ({ ...d, research: d.research.map((r) => ({ ...r, status: "unreviewed" as const })) }), "is now unreviewed, not reviewed."],
    [(d) => ({ ...d, research: d.research.map((r) => ({ ...r, findings: r.findings.map((f) => ({ ...f, text: "Other words." })) })) }), "changed since you read it."],
    [(d) => ({ ...d, research: [] }), "is no longer a single record in the workspace."],
    [() => null, "could not be checked against the workspace."],
  ];
  for (const [change, reason] of cases) {
    const w = fromFinding();
    await w.place();
    w.state.data = change(discoverData());
    await w.goTo(9);
    const tree = await w.tap("Prepare patch");
    assert.ok(has(tree, reason), reason);
    assert.equal(button(tree, "Copy Git patch"), undefined);
    assert.ok(!w.calls.some(([name]) => name === previewContract.roadmapPreview.name), "État-major is not asked");
    // The draft is kept, and a finding that stands again gives the patch.
    w.state.data = discoverData();
    assert.ok(texts(await w.tap("Prepare patch")).includes(CITED));
  }
});

test("a patch without the citation is never shown, and proposals without it wait for the person", async () => {
  const lost = fromFinding(() => ({ ok: true, patch: `${PATCH}+outcome: ${CITE.ref}\n` }));
  await lost.place();
  await lost.goTo(9);
  let tree = await lost.tap("Prepare patch");
  assert.ok(has(tree, `does not cite ${CITE.ref}`));
  assert.equal(button(tree, "Copy Git patch"), undefined);

  const w = fromFinding(() => ({ ok: true, patch: PATCH }));
  await w.load3();
  await w.type("Proposals JSON", '{"milestones":[],"features":[{"id":"0099","title":"T"}]}');
  tree = await w.goTo(9);
  assert.equal(disabled(tree, "Prepare patch"), true);
  await w.tap("Go on without the citation");
  tree = await w.tap("Prepare patch");
  assert.ok(texts(tree).includes(PATCH));
  assert.ok(!has(tree, "This patch cites"));
});

test("publishing checks the finding once more, after its own tap", async () => {
  const w = fromFinding(() => ({ ok: true, patch: CITED, importPatch: IMPORT_PATCH, draft: COMBINED.draft }),
    (name) => name === importContract.researchImportPreview.name ? IMPORTED : { ok: true, number: 7, remembered: true });
  await w.load3();
  await w.goTo(3);
  await w.type("Research answer", "### F1");
  await w.tap("Preview import");
  await w.goTo(7);
  await w.place();
  await w.goTo(9);
  await w.tap("Prepare patch");
  const published = () => w.calls.filter(([name]) => name === importContract.researchCreateDraft.name).length;
  assert.equal(published(), 0);
  w.state.data = { ...discoverData(), research: [] };
  const tree = await w.tap("Create draft PR");
  assert.ok(has(tree, "Nothing was published."));
  assert.equal(published(), 0);
  w.state.data = discoverData();
  await w.tap("Create draft PR");
  assert.equal(published(), 1);
});

const editedAfterReview = (): DiscoverPayload => ({ ...discoverData(), research: discoverData().research.map((r) => ({ ...r,
  review_changes: { state: "changed" as const, reason: null, commit: "a".repeat(40), uncommitted: false, diff: ["-a", "+b"], omitted_lines: 0 } })) });

test("a record edited after its review while the draft is written puts a warning beside the patch, and the patch is still shown", async () => {
  const w = fromFinding();
  const before = await w.place();
  assert.ok(!has(before, "changed after its review"));
  w.state.data = editedAfterReview();
  await w.goTo(9);
  const tree = await w.tap("Prepare patch");
  assert.ok(texts(tree).includes(CITED));
  assert.ok(has(tree, "changed after its review"));
});

test("an edit after the review that is first seen when publishing stops that tap, and the next one publishes", async () => {
  const w = fromFinding(() => ({ ok: true, patch: CITED, importPatch: IMPORT_PATCH, draft: COMBINED.draft }),
    (name) => name === importContract.researchImportPreview.name ? IMPORTED : { ok: true, number: 7, remembered: true });
  await w.load3();
  await w.goTo(3);
  await w.type("Research answer", "### F1");
  await w.tap("Preview import");
  await w.goTo(7);
  await w.place();
  await w.goTo(9);
  await w.tap("Prepare patch");
  const published = () => w.calls.filter(([name]) => name === importContract.researchCreateDraft.name).length;
  w.state.data = editedAfterReview();
  const tree = await w.tap("Create draft PR");
  assert.ok(has(tree, "tap Create draft PR again to go on. Nothing was published."));
  assert.equal(published(), 0);
  await w.tap("Create draft PR");
  assert.equal(published(), 1);
});

test("links ticked for a placed draft are dropped only after a yes", async () => {
  const w = fromFinding(undefined, () => IMPORTED);
  await w.load3();
  await w.goTo(3);
  await w.type("Research answer", "### F1");
  await w.tap("Preview import");
  await w.goTo(7);
  await w.place();
  await w.goTo(8);
  assert.ok(has(await w.tap("Link f1 to feature 1"), "1 link will be added"));
  await w.goTo(7);
  // The same text keeps the links, so there is nothing to ask.
  assert.equal(button(await w.tap("Put this draft in Proposals"), "Replace proposals"), undefined);
  await w.type("Feature title", "Silent sensors");
  let tree = await w.tap("Put this draft in Proposals");
  assert.ok(button(tree, "Replace proposals"));
  assert.ok(has(tree, "any links ticked for it"));
  assert.ok(!has(tree, "The draft is in Proposals JSON below"), "not said while the newer draft is not");
  tree = await w.tap("Keep my text");
  assert.ok(proposalText(tree).includes("Silent sensor list"));
  assert.ok(has(await w.goTo(8), "1 link will be added"));
  await w.goTo(7);
  await w.tap("Put this draft in Proposals");
  assert.ok(proposalText(await w.tap("Replace proposals")).includes('"Silent sensors"'));
  assert.ok(has(await w.goTo(8), "0 links will be added"));
});

test("through the real server, a review lost seconds after Prepare patch stops the draft PR, and one lost after a Refresh stops the patch", async () => {
  for (const at of ["publish", "prepare"]) {
    let data = discoverData();
    let t = 1_000_000;
    const h = harness((c) => ({ stdout: c.args[0] === "--version" ? "etat-major 0.8.0\n" : JSON.stringify(data) }), goodEntries());
    const server = fakeServer({ executable: EXE, workspace: WS, project: "harbor" });
    createPlugin(server.ctx as never, createRunner(h.deps), () => t);
    const w = fromFinding(() => ({ ok: true, patch: CITED, importPatch: IMPORT_PATCH, draft: COMBINED.draft }),
      (name) => (name === importContract.researchImportPreview.name ? IMPORTED : { ok: true, number: 7, remembered: true }), true,
      () => server.call(contracts.discoverCheck.name));
    await w.load3();
    await w.goTo(3);
    await w.type("Research answer", "### F1");
    await w.tap("Preview import");
    await w.goTo(7);
    await w.place();
    await w.goTo(9);
    const lose = () => { data = { ...data, research: data.research.map((r) => ({ ...r, status: "unreviewed" as const })) }; t += 3_000; };
    if (at === "prepare") {
      await server.call(contracts.discoverRefresh.name);
      lose();
    }
    let tree = await w.tap("Prepare patch");
    if (at === "publish") {
      assert.ok(button(tree, "Create draft PR"));
      lose();
      tree = await w.tap("Create draft PR");
      assert.ok(has(tree, "Nothing was published."));
    } else assert.equal(button(tree, "Create draft PR"), undefined);
    assert.ok(has(tree, "is now unreviewed, not reviewed."));
    assert.ok(!w.calls.some(([name]) => name === importContract.researchCreateDraft.name));
  }
});

test("closing asks first once the form holds text", async () => {
  const w = fromFinding();
  await w.load3();
  await w.type("Problem (optional)", "Nobody notices");
  await w.tap("Close brainstorm");
  assert.equal(w.closed.length, 0);
  await w.tap("Discard draft");
  assert.equal(w.closed.length, 1);
});

test("the finding form is stacked and tall enough at 360 and desktop widths", async () => {
  for (const compact of [true, false]) {
    const w = fromFinding(undefined, undefined, compact);
    await w.load3();
    await w.type("Proposals JSON", "mine");
    await w.tap("Draft a milestone instead");
    await w.type("Milestone title", "a");
    await w.type("Milestone outcome", "b");
    await w.type("Feature title", "c");
    await w.tap("Pick horizon now");
    const tree = await w.tap("Put this draft in Proposals");
    const card = tree.find((n) => n.type === "View" && n.props.accessibilityRole === undefined && texts(hosts(n.props.children))[0] === "Draft from this finding")!;
    const inside = hosts(card);
    assert.ok(button(inside, "Replace proposals"));
    for (const n of inside) {
      const style = Object.assign({}, ...[n.props.style].flat()) as { flexDirection?: string; width?: number; height?: number; minHeight?: number };
      assert.notEqual(style.flexDirection, "row");
      assert.equal(style.width ?? style.height, undefined, "nothing has a fixed size that large text could overflow");
      if (n.type === "Pressable" || n.type === "TextInput") assert.ok(style.minHeight! >= 48);
      assert.equal(n.props.numberOfLines, undefined);
    }
  }
});
