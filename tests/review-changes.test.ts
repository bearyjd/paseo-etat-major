import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DiscoverResult, PlanningResult } from "../shared/contracts.ts";
import { parseDiscoverJson } from "../shared/discover-schema.ts";
import { parsePlanningJson } from "../shared/planning-schema.ts";
import { ReviewChanges, UNREADABLE_CHANGES } from "../shared/review-changes.ts";
import { OUTDATED, reviewChangesVm, type ReviewChangesVm } from "../client/review-changes-model.ts";
import { buildDiscoverVm } from "../client/discover-view-model.ts";
import { makeStyles } from "../client/styles.ts";
import * as traceModel from "../client/trace-view-model.ts";
import { buildPlanningVm } from "../client/view-model.ts";
import { INDEPENDENT_FORBIDDEN } from "./forbidden.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Node, type Props } from "./ui-harness.ts";

// Real output of a DEVELOPMENT build of État-major (default branch, commit a87d0f5), not a tagged release: fixtures/README.md.
const recorded = (name: string): string => readFileSync(new URL(`../fixtures/exports/${name}.json`, import.meta.url), "utf8");
const at = "2026-12-23T10:00:00.000Z";
const discover = (name: string) => {
  const parsed = parseDiscoverJson(recorded(name));
  assert.ok(parsed.ok, name);
  return buildDiscoverVm({ data: parsed.data, exportedAt: at, version: "0.8.0" }, () => Date.parse(at));
};
const planning = (name: string) => {
  const parsed = parsePlanningJson(recorded(name));
  assert.ok(parsed.ok, name);
  return buildPlanningVm({ data: parsed.data, exportedAt: at, version: "0.8.0" }, () => Date.parse(at));
};
const taskOf = (vm: ReturnType<typeof planning>, id: string) => traceModel.allTasks(vm).find((t) => t.task.linkId === id)!.task;
const COMMIT = "97db561f91fd8b70ba59723949c54287e5aebf39";
const raw = (over: object = {}) => ({ state: "unchanged", reason: null, commit: COMMIT, uncommitted: false, diff: [], omitted_lines: 0, ...over });

test("the development build's recordings give each reviewed record its own state, and no other record any", () => {
  const vm = discover("0.9-dev-changes-discover");
  assert.deepEqual(vm.research.map((r) => r.changes?.state ?? null), ["changed", null, null]);
  assert.deepEqual(vm.decisions.map((d) => d.changes?.state ?? null), ["unchanged", "changed", null, "unverified"]);
  assert.equal(vm.research[0]!.changes!.headline, "Changed since commit 97db561f91fd recorded the review.");
  assert.deepEqual(vm.research[0]!.changes!.diff.slice(1), ["-    text: Teams look first for sensors that stopped reporting.", "+    text: Teams look first for sensors with a low battery."]);
  assert.equal(vm.decisions[0]!.changes!.headline, "Unchanged since commit 97db561f91fd recorded the decision, as of this export.");
  assert.ok(vm.decisions[1]!.changes!.notes.some((n) => /not committed/.test(n)));
  assert.match(vm.decisions[3]!.changes!.headline, /^Changes since the decision: unverified\. The decision is not in a commit yet\.$/);

  const board = planning("0.9-dev-changes-planning");
  assert.equal(taskOf(board, "harbor/0001").changes!.headline, "Changed since commit 97db561f91fd recorded the acceptance.");
  assert.equal(taskOf(board, "harbor/0008").changes!.state, "unchanged");
  assert.equal(taskOf(board, "harbor/0002").changes, null);
  assert.equal(board.features[0]!.changes!.state, "changed");
});

test("the recordings carry no absolute paths", () => {
  for (const name of ["discover", "planning", "no-history"]) assert.doesNotMatch(recorded(`0.9-dev-changes-${name}`), /(?:^|[^\w])\/(?:home|tmp|Users|srv|opt)\//);
});

test("without a repository every reviewed record reads unverified", () => {
  const vm = discover("0.9-dev-changes-no-history");
  const all = [...vm.research, ...vm.decisions].flatMap((r) => (r.changes ? [r.changes] : []));
  assert.equal(all.length, 4);
  for (const c of all) {
    assert.equal(c.state, "unverified");
    assert.doesNotMatch(JSON.stringify(c), /unchanged/i);
  }
});

test("an export without the key says what is needed on reviewed records only", () => {
  const vm = discover("harbor-discover-0.7");
  assert.deepEqual(vm.research.map((r) => r.changes?.state ?? null), ["unsupported", null, null]);
  assert.deepEqual(vm.decisions.map((d) => d.changes?.state ?? null), ["unsupported", "unsupported", null, "unsupported"]);
  assert.match(vm.decisions[0]!.changes!.headline, /needs État-major 0\.9\.0 or newer/);
  assert.equal(vm.decisions[0]!.changes!.listText, null, "lists look as before");
  assert.doesNotMatch(JSON.stringify(vm.decisions[0]!.changes), /unchanged/i);
  const board = planning("harbor-0.7-proven");
  assert.equal(taskOf(board, "harbor/0008").changes!.state, "unsupported");
  assert.equal(taskOf(board, "harbor/0002").changes, null);
  assert.equal(board.features[0]!.changes, null, "nothing says this feature was accepted");
  const old = JSON.parse(recorded("harbor-0.7-proven"));
  for (const state of ["verified", "released"]) {
    old.features[0].state = state;
    const parsed = parsePlanningJson(JSON.stringify(old));
    assert.ok(parsed.ok);
    const vm = buildPlanningVm({ data: parsed.data, exportedAt: at, version: "0.7.0" }, () => Date.parse(at));
    assert.equal(vm.features[0]!.changes!.state, "unsupported", state);
  }
});

test("anything the plugin cannot read is unverified, never unchanged, and never costs the rest of the export", () => {
  const bad: unknown[] = [
    null, "unchanged", {}, raw({ state: "same" }), raw({ commit: null }), raw({ commit: "97db561" }), raw({ reason: "limit" }),
    raw({ diff: ["+x"] }), raw({ omitted_lines: 2 }), raw({ state: "unverified" }), raw({ state: "unverified", reason: "a new reason", commit: null }),
    raw({ uncommitted: "no" }), raw({ omitted_lines: -1 }), raw({ state: "changed", diff: Array(41).fill("+x") }),
  ];
  for (const value of bad) {
    const data = JSON.parse(recorded("0.9-dev-changes-discover"));
    data.decisions[0].review_changes = value;
    const parsed = parseDiscoverJson(JSON.stringify(data));
    assert.ok(parsed.ok, JSON.stringify(value));
    assert.deepEqual(parsed.data.decisions[0]!.review_changes, UNREADABLE_CHANGES, JSON.stringify(value));
    // The reply is validated again on the way to the app, with the same result.
    const reply = DiscoverResult.parse({ ok: true, data: parsed.data, exportedAt: at, version: "0.8.0" });
    assert.ok(reply.ok && reply.data.decisions[0]!.review_changes!.state === "unverified");
  }
  const plan = JSON.parse(recorded("0.9-dev-changes-planning"));
  plan.tasks[0].review_changes = { state: "unchanged" };
  plan.features[0].review_changes = 3;
  const parsed = parsePlanningJson(JSON.stringify(plan));
  assert.ok(parsed.ok);
  assert.ok(PlanningResult.parse({ ok: true, data: parsed.data, exportedAt: at, version: "0.8.0" }).ok);
  assert.equal(parsed.data.tasks[0]!.review_changes!.state, "unverified");
  assert.equal(parsed.data.features[0]!.review_changes!.state, "unverified");
});

test("each reason has its own sentence, and hostile diff text is cleaned", () => {
  const seen = new Set<string>();
  for (const reason of ["no-repository", "not-committed", "incomplete-history", "unreadable", "ambiguous", "limit"] as const) {
    const parsed = ReviewChanges.parse(raw({ state: "unverified", reason, commit: null }));
    seen.add(reviewChangesVm(parsed, true, "review")!.headline);
  }
  assert.equal(seen.size, 6);
  const hostile = reviewChangesVm(ReviewChanges.parse(raw({ state: "changed", diff: ["+a\u202eb\u200bc\nd"] })), true, "review")!;
  assert.doesNotMatch(hostile.diff.join(""), INDEPENDENT_FORBIDDEN);
  assert.equal(hostile.diff.length, 1);
  const large = reviewChangesVm(ReviewChanges.parse(raw({ state: "changed", omitted_lines: 900 })), true, "review")!;
  assert.ok(large.notes.some((n) => n.startsWith("The change is too large to show here: 900 lines.")));
  const cut = reviewChangesVm(ReviewChanges.parse(raw({ state: "changed", diff: ["+x"], omitted_lines: 1 })), true, "review")!;
  assert.ok(cut.notes.includes("1 more line of the diff is not shown."));
});

function block(changes: ReviewChangesVm | null, extra: Props = {}, compact = true) {
  const rt = hookRuntime();
  const { ReviewChangesBlock } = load("ReviewChangesBlock.tsx", { react: rt.react, "./controls.tsx": load("controls.tsx"), "./review-changes-model.ts": { OUTDATED } });
  const styles = makeStyles(sentinelTheme, { compact });
  return () => rt.render(ReviewChangesBlock, { styles, changes, outdated: false, ...extra });
}

test("the block shows the headline first and the diff after a tap, and can hide it again", () => {
  for (const compact of [true, false]) {
    const draw = block(discover("0.9-dev-changes-discover").research[0]!.changes, {}, compact);
    let tree = draw();
    assert.equal(texts(tree)[0], "Changed since commit 97db561f91fd recorded the review.");
    assert.equal(texts(tree).some((t) => t.includes("low battery")), false);
    press(tree, "Show what changed");
    tree = draw();
    const diff = tree.find((n) => n.type === "Text" && texts([n])[0]!.includes("low battery"))!;
    assert.equal(diff.props.selectable, true);
    assert.ok(texts(tree).some((t) => t.includes("Check the lines before you share them")));
    press(tree, "Hide what changed");
    assert.equal(texts(draw()).some((t) => t.includes("low battery")), false);
  }
});

test("a record nobody reviewed shows nothing, and an old export never vouches for the present", () => {
  assert.deepEqual(block(null)(), []);
  const same = discover("0.9-dev-changes-discover").decisions[0]!.changes;
  assert.equal(texts(block(same)()).includes(OUTDATED), false);
  assert.ok(texts(block(same, { outdated: true })()).includes(OUTDATED));
  const old = discover("harbor-discover-0.7").decisions[0]!.changes;
  assert.equal(texts(block(old, { outdated: true })()).includes(OUTDATED), false, "nothing was compared, so nothing is out of date");
});

const { DiscoverBoard } = load("DiscoverBoard.tsx", { "./controls.tsx": load("controls.tsx"), "./trace-view-model.ts": traceModel }) as { DiscoverBoard: (p: unknown) => Node };
const board = (vm: ReturnType<typeof discover>, section: string, selected: string | null, outdated = false) =>
  hosts({ type: DiscoverBoard, props: { styles: makeStyles(sentinelTheme, { compact: true }), vm, section, selected, outdated, onSection: () => {}, onSelect: () => {}, onOpenDecision: () => {} } });

test("Discover shows the state in the list and beside the opened record", () => {
  const vm = discover("0.9-dev-changes-discover");
  const list = board(vm, "decisions", null);
  assert.deepEqual(texts(list).filter((t) => / the decision/.test(t) || /since/.test(t)), ["Unchanged since the decision", "Changed since the decision", "Changes since the decision: unverified"]);
  const rows = list.filter((n) => n.type === "Pressable" && n.props.accessibilityRole === "button");
  assert.match(String(rows[1]!.props.accessibilityLabel), /Changed since the decision/);
  assert.ok(texts(board(vm, "research", null)).includes("Changed since the review"));
  const detail = texts(board(vm, "decisions", vm.decisions[0]!.key));
  assert.ok(detail.indexOf("Unchanged since commit 97db561f91fd recorded the decision, as of this export.") > detail.indexOf("Status: Approved"));
  assert.ok(texts(board(vm, "decisions", vm.decisions[0]!.key, true)).includes(OUTDATED));
  assert.ok(texts(board(vm, "research", vm.research[0]!.key)).includes("Changed since commit 97db561f91fd recorded the review."));
});

test("with an older exporter the lists are as before and the opened record says what is needed", () => {
  const vm = discover("harbor-discover-0.7");
  assert.equal(texts(board(vm, "decisions", null)).some((t) => /since/i.test(t)), false);
  assert.ok(texts(board(vm, "decisions", vm.decisions[0]!.key)).some((t) => /0\.9\.0 or newer/.test(t)));
  assert.equal(texts(board(vm, "decisions", vm.decisions[2]!.key)).some((t) => /0\.9\.0 or newer/.test(t)), false, "a proposed decision was never reviewed");
});
