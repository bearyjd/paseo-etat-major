import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as contracts from "../shared/contracts.ts";
import { parseDiscoverJson } from "../shared/discover-schema.ts";
import { parsePlanningJson } from "../shared/planning-schema.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as links from "../client/links.ts";
import * as projectSwitch from "../client/project-switch.ts";
import * as reviewChangesModel from "../client/review-changes-model.ts";
import * as styles from "../client/styles.ts";
import * as summaryStore from "../client/summary-store.ts";
import * as traceModel from "../client/trace-view-model.ts";
import * as viewModel from "../client/view-model.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Node, type Props } from "./ui-harness.ts";

// The real Planning and Discover screens over the development build's recordings (fixtures/README.md): what makes them
// say that a comparison may be out of date, for each place it is shown.
const { OUTDATED } = reviewChangesModel;
const recorded = (name: string) => readFileSync(new URL(`../fixtures/exports/${name}.json`, import.meta.url), "utf8");
const planning = parsePlanningJson(recorded("0.9-dev-changes-planning"));
const discover = parseDiscoverJson(recorded("0.9-dev-changes-discover"));
assert.ok(planning.ok && discover.ok);
const exported = (data: unknown, ageMin: number) => ({ ok: true, data, exportedAt: new Date(Date.now() - ageMin * 60_000).toISOString(), version: "0.8.0" });
const nothing = () => null;

interface Case { readonly ageMin?: number; readonly refreshFails?: boolean; readonly changed?: number }

function common(c: Case) {
  const rt = hookRuntime();
  const useRpc = ({ name }: { name: string }) => async () => {
    if (name === "etat-major.planning.changes") return { ok: true, changed: c.changed ?? 0 };
    if (name.endsWith(".refresh") && c.refreshFails) return { ok: false, code: "BUSY" };
    if (name.startsWith("etat-major.discover.")) return exported(discover.ok && discover.data, c.ageMin ?? 0);
    if (name.startsWith("etat-major.planning.")) return exported(planning.ok && planning.data, c.ageMin ?? 0);
    return { ok: false };
  };
  const controls = load("controls.tsx");
  const modules = {
    react: rt.react, "./controls.tsx": controls, "./FixTemplate.tsx": { FixTemplate: nothing },
    "@getpaseo/plugin/client": { useRpc, useSettings: () => ({ status: "ready", revision: "1", values: {} }), openExternalUrl: async () => {} },
    "../shared/contracts.ts": contracts, "./settings-def.ts": { clientSettings: {} }, "./view-model.ts": viewModel,
    "./links.ts": links, "./trace-view-model.ts": traceModel,
    // The real block in its first state: the test runtime matches hooks by call order, and blocks come and go.
    "./ReviewChangesBlock.tsx": load("ReviewChangesBlock.tsx", { react: { useState: (init: unknown) => [init, nothing] }, "./controls.tsx": controls, "./review-changes-model.ts": reviewChangesModel }),
  };
  return { rt, modules };
}

async function drawn(c: Case, component: unknown, props: Props, rt: ReturnType<typeof hookRuntime>) {
  const settle = async () => { let tree: Node[] = []; for (let i = 0; i < 4; i += 1) tree = await rt.settle(component, props); return tree; };
  let tree = await settle();
  if (c.refreshFails) { press(tree, "Refresh"); tree = await settle(); }
  return { tree, settle };
}

async function board(c: Case, task?: string): Promise<Node[]> {
  const { rt, modules } = common(c);
  const { PlanningScreen } = load("PlanningScreen.tsx", {
    ...modules,
    "@getpaseo/plugin/client/ui": { ScrollView: "ScrollView" },
    "./NeedsYouCard.tsx": { NeedsYouCard: nothing }, "./DiscoverView.tsx": { DiscoverView: nothing }, "./TraceSections.tsx": { TaskTraceSection: nothing },
    "./TaskSessionAction.tsx": { TaskSessionAction: nothing }, "./TaskReviewWorkflow.tsx": { TaskReviewWorkflow: nothing }, "./TaskAcceptance.tsx": { TaskAcceptance: nothing },
    "./BrainstormWalk.tsx": { BrainstormView: nothing }, "./SettingsPage.tsx": { SettingsPage: nothing }, "./ProjectSwitcher.tsx": { ProjectSwitcher: nothing },
    "./project-switch.ts": projectSwitch, "./MilestoneView.tsx": { MilestoneView: nothing }, "./FeatureArchitecture.tsx": { FeatureArchitecture: nothing },
    "./styles.ts": styles, "./summary-store.ts": summaryStore,
  }, { setInterval: () => 0, clearInterval: nothing });
  const props: Props = { params: task ? { task } : {}, host: { id: "h" }, theme: sentinelTheme, layout: { compact: true } };
  return (await drawn(c, PlanningScreen, props, rt)).tree;
}

async function record(c: Case, section: "decisions" | "research", extra: Props = {}): Promise<Node[]> {
  const { rt, modules } = common(c);
  const { DiscoverView } = load("DiscoverView.tsx", {
    ...modules,
    "./discover-view-model.ts": discoverModel, "./use-export.ts": load("use-export.ts", { react: rt.react, "./view-model.ts": viewModel }),
    "./DiscoverBoard.tsx": load("DiscoverBoard.tsx", { "./controls.tsx": modules["./controls.tsx"], "./trace-view-model.ts": traceModel, "./ReviewChangesBlock.tsx": modules["./ReviewChangesBlock.tsx"] }),
    "./ProjectResearchBrief.tsx": { ProjectResearchBrief: nothing }, "./DecisionPropose.tsx": { DecisionPropose: nothing },
    "./ResearchReview.tsx": { ResearchReview: nothing }, "./TraceSections.tsx": { DeliverySection: nothing },
  });
  const props: Props = { styles: styles.makeStyles(sentinelTheme, { compact: true }), nowMs: Date.now(), onOpenSettings: nothing, onOpenTask: nothing,
    ...(section === "decisions" ? { focusDecision: "0001" } : { focusResearch: "0001" }), ...extra };
  return (await drawn(c, DiscoverView, props, rt)).tree;
}

const count = (tree: Node[], line: string) => texts(tree).filter((t) => t === line).length;
const COMMIT = "97db561f91fd";
const places: ReadonlyArray<readonly [string, string, (c: Case) => Promise<Node[]>]> = [
  ["a feature card on the Board", `Changed since commit ${COMMIT} recorded the acceptance.`, (c) => board(c)],
  ["an open task", `Unchanged since commit ${COMMIT} recorded the acceptance, as of this export.`, (c) => board(c, "harbor/0008")],
  ["an open Decision", `Unchanged since commit ${COMMIT} recorded the decision, as of this export.`, (c) => record(c, "decisions")],
  ["an open research record", `Changed since commit ${COMMIT} recorded the review.`, (c) => record(c, "research")],
];

for (const [where, headline, draw] of places) {
  test(`${where} shows the comparison, and says when an old export or a failed refresh may have outdated it`, async () => {
    const current = await draw({});
    assert.equal(count(current, headline), 1);
    assert.equal(count(current, OUTDATED), 0);
    for (const c of [{ ageMin: 16 }, { refreshFails: true }]) {
      const tree = await draw(c);
      assert.equal(count(tree, headline), 1, JSON.stringify(c));
      assert.equal(count(tree, OUTDATED), 1, JSON.stringify(c));
    }
  });
}

test("the Board also says so when records changed after the export", async () => {
  for (const task of [undefined, "harbor/0008"]) assert.equal(count(await board({ changed: 1 }, task), OUTDATED), 1, task ?? "feature card");
});

test("the feature card shows the comparison inside the card of the feature it belongs to", async () => {
  const card = (await board({})).find((n) => n.type === "View" && count(hosts(n.props.children), places[0]![1]) === 1 && texts(hosts(n.props.children))[0] === (planning.ok && planning.data.features[0]!.title));
  assert.ok(card);
});

test("Draft from this finding warns beside the button when the recorded research changed after its review", async () => {
  const lines = texts(await record({}, "research", { onDraft: nothing }));
  const at = lines.indexOf("Draft from this finding");
  assert.ok(at > 0);
  assert.match(lines[at - 1]!, /changed after its review/);
});
