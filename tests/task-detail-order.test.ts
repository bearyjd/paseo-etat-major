import { test } from "node:test";
import assert from "node:assert/strict";
import * as contracts from "../shared/contracts.ts";
import * as contextPack from "../shared/context-pack-contract.ts";
import * as review from "../shared/review-contract.ts";
import * as sanitizeModule from "../shared/sanitize.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as links from "../client/links.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, texts, type Props } from "./ui-harness.ts";

// The real task screen, with the real trace, acceptance and review components, for fixtures shaped like the
// live NetLens project. Slice 3: the screen reads why, then evidence, then what still needs a human.
const P = "netlens";
const RUNGS = ["generated", "committed", "tested", "reviewed", "merged", "shipped", "accepted"];
const task = (n: string, state: string, refs: Record<string, string[]> = {}) => ({
  id: `${P}/${n}`, title: `Task ${n}`, state, evidence: Object.fromEntries(RUNGS.map((k) => [k, refs[k] ?? "unverified"])),
});
const planningExport = (tasks: object[]) => ({
  ok: true, exportedAt: new Date().toISOString(), version: "0.7.0",
  data: PlanningPayload.parse({ schema: "etat-major/planning@1", version: 1, project: P, features: [], components: [], tasks, sources: [], issues: [] }),
});
const discoverExport = () => ({
  ok: true, exportedAt: new Date().toISOString(), version: "0.7.0",
  data: DiscoverPayload.parse({ schema: "etat-major/discover@1", version: 1, research: [], decisions: [], omitted_research: 0, omitted_decisions: 0, issue_count: 0, query: "" }),
});
const CRITERIA = ["The scan lists every device", "Unknown devices are flagged"];

async function open(tasks: object[], id: string, details: object = { kind: "available", criteria: CRITERIA, omitted: 0 }) {
  const rt = hookRuntime();
  const controls = load("controls.tsx");
  const next = load("NextSteps.tsx");
  const rn = { Text: "Text", View: "View", Pressable: "Pressable", TextInput: "TextInput" };
  const useRpc = (c: { name: string }) => async () => {
    if (c.name.startsWith("etat-major.discover")) return discoverExport();
    if (c.name === "etat-major.review.details") return details;
    if (c.name === "etat-major.review.status") return { kind: "none" };
    return planningExport(tasks);
  };
  const client = { useRpc, useSettings: () => ({ status: "ready", revision: "1", values: {} }), openExternalUrl: async () => {} };
  const taskReview = load("TaskReview.tsx", {
    react: rt.react, "react-native": rn, "@getpaseo/plugin/client": client,
    "@getpaseo/plugin/client/ui": { copyText: async () => {}, Icon: undefined },
    "../shared/review-contract.ts": review, "./controls.tsx": controls, "./NextSteps.tsx": next,
  });
  const workflow = load("TaskReviewWorkflow.tsx", {
    react: rt.react, "react-native": rn, "@getpaseo/plugin/client": client,
    "../shared/review-contract.ts": review, "./controls.tsx": controls, "./NextSteps.tsx": next, "./TaskReview.tsx": taskReview,
  });
  const acceptance = load("TaskAcceptance.tsx", { react: rt.react, "react-native": rn, "@getpaseo/plugin/client": client, "../shared/review-contract.ts": review });
  const boards = load("TraceBoards.tsx", { "./controls.tsx": controls, "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null } });
  const sections = load("TraceSections.tsx", {
    "@getpaseo/plugin/client": client, "../shared/contracts.ts": contracts, "./TraceBoards.tsx": boards, "./controls.tsx": controls,
    "./discover-view-model.ts": discoverModel, "./trace-view-model.ts": traceModel, "./view-model.ts": viewModel,
    "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
  });
  // Drawn in its first state with hooks of its own: the test runtime matches slots by call order, and the review above it mounts late.
  const still = { useState: (init: unknown) => [init, () => {}], useRef: (current: unknown) => ({ current }), useEffect: () => {} };
  const pack = load("TaskContextPack.tsx", {
    react: still, "@getpaseo/plugin/client": client, "@getpaseo/plugin/client/ui": { copyText: async () => {} }, "../shared/context-pack-contract.ts": contextPack,
    "../shared/sanitize.ts": sanitizeModule, "./controls.tsx": controls, "./settings-def.ts": { clientSettings: {} }, "./view-model.ts": viewModel,
  });
  const modules = {
    "./TaskContextPack.tsx": pack,
    react: rt.react, "@getpaseo/plugin/client": client, "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "../shared/contracts.ts": contracts, "./settings-def.ts": { clientSettings: {} },
    "./view-model.ts": viewModel, "./links.ts": links, "./trace-view-model.ts": traceModel, "./controls.tsx": controls,
    "./DiscoverView.tsx": { DiscoverView: () => null },
    "./TraceSections.tsx": sections,
    "./TaskSessionAction.tsx": { TaskSessionAction: () => ({ type: "Text", props: { children: "Open linked session" } }) },
    "./TaskReviewWorkflow.tsx": workflow, "./TaskAcceptance.tsx": acceptance,
    "./BrainstormWalk.tsx": { BrainstormView: () => null }, "./SettingsPage.tsx": { SettingsPage: () => null },
    "./ProjectSwitcher.tsx": { ProjectSwitcher: () => null }, "./project-switch.ts": projectSwitch,
    "./MilestoneView.tsx": { MilestoneView: () => null }, "./FeatureArchitecture.tsx": { FeatureArchitecture: () => null },
    "./styles.ts": styles, "./summary-store.ts": summaryStore,
  };
  const { PlanningScreen } = load("PlanningScreen.tsx", modules, { setInterval: () => 0, clearInterval: () => {} });
  const props: Props = { params: { task: `${P}/${id}` }, host: { id: "h" }, theme: sentinelTheme, layout: { compact: true }, navigation: { openAgent: () => {} } };
  let tree = await rt.settle(PlanningScreen, props);
  for (let i = 0; i < 6; i += 1) { await new Promise((r) => setTimeout(r, 3)); tree = await rt.settle(PlanningScreen, props); }
  return texts(tree);
}
const at = (lines: string[], line: string) => { const i = lines.indexOf(line); assert.ok(i >= 0, `missing: ${line}`); return i; };
const H = ["Why this task", "What the evidence shows", "What still needs a human"] as const;

test("a Review task reads why, then the evidence, then what needs a human, with criteria before the actions", async () => {
  const lines = await open([task("0101", "review")], "0101");
  const [why, evidence, human] = H.map((h) => at(lines, h));
  assert.ok(why! < evidence! && evidence! < human!, "block order");
  assert.ok(at(lines, "Acceptance criteria") > human!);
  for (const c of CRITERIA) assert.ok(at(lines, `• ${c}`) < at(lines, "Approve"), "criteria precede the buttons");
  assert.ok(at(lines, "Review task") > at(lines, "Acceptance criteria"));
  assert.ok(at(lines, "Approve") < at(lines, "Reject") && at(lines, "Reject") < at(lines, "Request rework"));
  assert.ok(at(lines, "Open linked session") > human!, "the linked session stays with the human block");
  for (const rung of ["Generated", "Committed", "Tested", "Reviewed", "Merged", "Shipped", "Accepted"]) {
    assert.ok(at(lines, rung) > evidence! && at(lines, rung) < human!, `${rung} sits in the evidence block`);
  }
  assert.ok(at(lines, "Human acceptance: unverified") > evidence! && at(lines, "Human acceptance: unverified") < human!);
  assert.ok(at(lines, "Back to list") < why!);
  assert.ok(at(lines, "netlens/0101 · Review") < why!);
});

test("the count says what it counts, from the export's own rung names", async () => {
  const none = await open([task("0101", "review")], "0101");
  assert.ok(none.includes("0 of 7 evidence steps verified. Verified: none. Not verified: generated, committed, tested, reviewed, merged, shipped, accepted."));
  const some = await open([task("0102", "review", { generated: ["a"], committed: ["c1"] })], "0102");
  assert.ok(some.includes("2 of 7 evidence steps verified. Verified: generated, committed. Not verified: tested, reviewed, merged, shipped, accepted."));
  assert.ok(some.includes("Not verified: nothing is recorded for this step."));
  assert.ok(some.includes("Verified: recorded in the export."));
});

test("a merged task in the evidence block says merged is not accepted, and the human block says acceptance is a separate record", async () => {
  const lines = await open([task("0103", "done", { merged: ["PR #9"], committed: ["abc"] })], "0103");
  const evidence = at(lines, H[1]);
  const human = at(lines, H[2]);
  const warning = at(lines, "Merged is not accepted: no human acceptance is recorded.");
  assert.ok(warning > evidence && warning < human);
  const separate = lines.findIndex((l) => l.startsWith("Human acceptance is a separate human record"));
  assert.ok(separate > human);
  assert.ok(lines[separate]!.includes("A merged pull request or a delivered state is not human acceptance."));
  assert.ok(!lines.includes("Approve"), "a done task offers no review action, as before");
  assert.ok(at(lines, "Acceptance criteria") > human);
});

test("every section shown before the reorder still renders, and a recorded acceptance reads as recorded", async () => {
  const lines = await open([task("0104", "done", { merged: ["PR #9"], accepted: ["Alex 2026-12-01"] })], "0104", { kind: "available", criteria: CRITERIA, omitted: 1, accepted: { by: "Alex", on: "2026-12-01" } });
  for (const l of ["Back to list", "netlens/0104 · Done", "Human acceptance: recorded", "Acceptance criteria", "1 more criteria unavailable in this view.", "Accepted by Alex · 2026-12-01", "Why this task", "No feature in this planning export lists this task."]) {
    assert.ok(lines.some((t) => t.startsWith(l)), l);
  }
  assert.ok(!lines.includes("Merged is not accepted: no human acceptance is recorded."));
});

const COMMIT = "a".repeat(40);
const accepted = (n: string, review_changes?: object) => ({ ...task(n, "done", { accepted: [`task:${P}/${n}`] }), ...(review_changes ? { review_changes } : {}) });
const changes = (over: object) => ({ state: "unchanged", reason: null, commit: COMMIT, uncommitted: false, diff: [], omitted_lines: 0, ...over });

test("what changed since the acceptance sits beside the recorded acceptance, in the evidence block", async () => {
  const cases: Array<[object | undefined, RegExp]> = [
    [changes({ state: "changed", diff: ["@@ -3 +3 @@", "-title: A", "+title: B"] }), /^Changed since commit a{12} recorded the acceptance\.$/],
    [changes({}), /^Unchanged since commit a{12} recorded the acceptance, as of this export\.$/],
    [changes({ state: "unverified", reason: "incomplete-history", commit: null }), /^Changes since the acceptance: unverified\. /],
    [undefined, /That needs État-major 0\.9\.0 or newer/],
  ];
  for (const [value, expected] of cases) {
    const lines = await open([accepted("0105", value)], "0105", { kind: "available", criteria: CRITERIA, omitted: 0 });
    const i = lines.findIndex((l) => expected.test(l));
    assert.ok(i > at(lines, "Human acceptance: recorded") && i < at(lines, H[2]), String(expected));
    if (value === undefined || "reason" in value && value.reason) assert.equal(lines.some((l) => /unchanged/i.test(l)), false);
  }
  const none = await open([task("0106", "review")], "0106");
  assert.equal(none.some((l) => /since|0\.9\.0/i.test(l)), false, "a task nobody accepted shows nothing about it");
});

test("the context pack comes after the three questions and offers only to prepare it", async () => {
  const lines = await open([task("0101", "review")], "0101");
  assert.ok(at(lines, "Task context pack") > at(lines, "Open linked session"));
  at(lines, "Prepare context pack");
  assert.equal(lines.some((l) => /^(Copy|Send) context pack/.test(l)), false);
});
