import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeStyles } from "../client/styles.ts";
import { getGitHubMilestoneStatus } from "../server/github-review.ts";
import { createPlugin } from "../server/plugin.ts";
import { createMilestoneLinkStore } from "../server/review-links.ts";
import * as milestone from "../shared/milestone-contract.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { assertNoReassurance, isPrStep, steps } from "./next-steps-check.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
const head = "d".repeat(40);

async function setup(t: { after: (callback: () => Promise<void>) => void }, state: "draft" | "open" | "merged" | "closed" | "unavailable", sameProposal = true) {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-ms-status-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(new URL("../fixtures/milestone-workspace/", import.meta.url), directory, { recursive: true });
  const source = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const host = fakeServer({ executable: "/test/etat-major", workspace: directory, project: source.project });
  const links = createMilestoneLinkStore(join(directory, "milestone-links"));
  let configured = true;
  const asked: [number, string, string][] = [];
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: source, exportedAt: "2026-12-06T12:00:00Z", version: "0.3.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }),
    previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }),
  }, () => Date.UTC(2026, 11, 6, 12), {
    readConfig: configFor(host, () => configured ? config : undefined),
    createDraft: async () => { throw new Error("Task publisher must not run."); },
    createMilestoneDraft: async () => ({ ok: true, number: 21, head }),
    getMilestoneStatus: async (_config, number, id, linked) => { asked.push([number, id, linked]); return { state, sameProposal }; },
    milestoneLinks: links,
    checkWorkspace: async () => { throw new Error("nothing here is merged and listed"); },
  });
  t.after(async () => stop());
  return { host, directory, links, asked, project: source.project, setConfigured: (value: boolean) => { configured = value; } };
}

const preview = async (host: Awaited<ReturnType<typeof setup>>["host"], input: { milestone: string; horizon: "now" | "next" | "later" }) => {
  const prepared = await host.call("etat-major.milestone.prepare-move", input);
  assert.ok(prepared.ok && prepared.draft);
  return (prepared.draft as { digest: string }).digest;
};

test("publishing remembers the PR and the status reports its live state and proposal", async (t) => {
  const s = await setup(t, "draft");
  const input = { milestone: `${s.project}/m1`, horizon: "next" } as const;
  assert.deepEqual(await s.host.call("etat-major.milestone.status", { milestone: input.milestone }), { kind: "none" });
  assert.deepEqual(await s.host.call("etat-major.milestone.create-draft", { move: input, digest: await preview(s.host, input) }), { ok: true, number: 21, remembered: true });
  assert.deepEqual(await s.host.call("etat-major.milestone.status", { milestone: input.milestone }), {
    kind: "linked", repository: config.repository, number: 21, state: "draft", proposal: input,
  });
  assert.deepEqual(s.asked, [[21, input.milestone, head]]);
});

test("a changed head drops the proposal text and a missing config reports no status", async (t) => {
  const s = await setup(t, "open", false);
  const input = { milestone: `${s.project}/m1`, horizon: "later" } as const;
  await s.host.call("etat-major.milestone.create-draft", { move: input, digest: await preview(s.host, input) });
  const linked = await s.host.call("etat-major.milestone.status", { milestone: input.milestone });
  assert.equal(linked.kind, "linked");
  assert.equal((linked as { proposal?: unknown }).proposal, undefined);
  s.setConfigured(false);
  assert.deepEqual(await s.host.call("etat-major.milestone.status", { milestone: input.milestone }), { kind: "none" });
});

test("status is none for a milestone the export does not list or another project", async (t) => {
  const s = await setup(t, "merged");
  assert.deepEqual(await s.host.call("etat-major.milestone.status", { milestone: `${s.project}/m9` }), { kind: "none" });
  assert.deepEqual(await s.host.call("etat-major.milestone.status", { milestone: "other/m1" }), { kind: "none" });
});

test("a link is stored privately and the task link store is untouched", async (t) => {
  const s = await setup(t, "merged");
  const input = { milestone: `${s.project}/m1`, horizon: "next" } as const;
  await s.host.call("etat-major.milestone.create-draft", { move: input, digest: await preview(s.host, input) });
  const root = join(s.directory, "milestone-links");
  assert.equal(((await stat(root)).mode & 0o077), 0);
  assert.equal((await s.links.latest(config, input.milestone))?.number, 21);
  assert.equal(await s.links.latest(config, `${s.project}/m2`), undefined);
});

test("the GitHub status check accepts only the milestone branch prefix of this repository", async () => {
  const pull = (ref: string, repo = "example/project") => ({
    number: 21, state: "open", draft: true, merged: false,
    head: { sha: head, ref, repo: { full_name: repo } }, base: { ref: "main" },
  });
  const hash = "a".repeat(24);
  const ask = (body: object, id = "project/m1") => getGitHubMilestoneStatus(config, 21, id, head, async () => Response.json(body));
  assert.deepEqual(await ask(pull(`etat-major/milestone/project/m1-${hash}`)), { state: "draft", sameProposal: true });
  assert.deepEqual(await ask(pull(`etat-major/review/project/m1-${hash}`)), { state: "unavailable", sameProposal: false });
  assert.deepEqual(await ask(pull(`etat-major/milestone/project/m2-${hash}`)), { state: "unavailable", sameProposal: false });
  assert.deepEqual(await ask(pull(`etat-major/milestone/project/m1-${hash}`, "someone/else")), { state: "unavailable", sameProposal: false });
});

function panel(reply: unknown) {
  const rt = hookRuntime();
  const calls: string[] = [];
  const opened: string[] = [];
  const { MilestoneChange } = load("MilestoneChange.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View" },
    "@getpaseo/plugin/client": {
      useRpc: (contract: { name: string }) => async () => (calls.push(contract.name), reply),
      openExternalUrl: async (url: string) => { opened.push(url); },
    },
    "../shared/milestone-contract.ts": milestone,
    "../shared/roadmap-schema.ts": { HORIZONS },
    "./NextSteps.tsx": load("NextSteps.tsx"),
    "./controls.tsx": load("controls.tsx"),
    "./MilestoneMove.tsx": { MilestoneMove: () => ({ type: "Text", props: { children: "MOVE CONTROLS" } }) },
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), milestone: "project/m1", horizon: "now" };
  return { calls, opened, settle: () => rt.settle(MilestoneChange, props) };
}
const linked = (state: string, proposal?: object, workspace?: string) => ({ ...(workspace ? { workspace } : {}), kind: "linked", repository: "example/project", number: 21, state, ...(proposal ? { proposal } : {}) });

test("a pending PR shows its status and pauses new moves", async () => {
  const p = panel(linked("draft", { milestone: "project/m1", horizon: "next" }));
  const shown = texts(await p.settle());
  assert.ok(shown.includes("Milestone PR #21 · Draft"));
  assert.ok(shown.includes("Proposed move to Next"));
  assert.ok(shown.some((line) => line.startsWith("This proposal is waiting for review")));
  assert.ok(!shown.includes("MOVE CONTROLS"));
  press(await p.settle(), "View milestone PR");
  await p.settle();
  assert.deepEqual(p.opened, ["https://github.com/example/project/pull/21"]);
});

test("a merged PR pauses moves until the export shows the new horizon, then offers them again", async () => {
  // With an unknown workspace, a horizon this export does not show is the only sign, so it still pauses.
  for (const workspace of ["behind", "unknown", undefined]) {
    const behind = texts(await panel(linked("merged", { milestone: "project/m1", horizon: "next" }, workspace)).settle());
    assert.ok(behind.includes("Milestone PR #21 · Merged"));
    assert.ok(behind.some((line) => line.includes("Pull the workspace on the host, then tap Refresh.")));
    assert.ok(behind.includes("Moves are paused until then."));
    assert.ok(!behind.includes("MOVE CONTROLS"));
  }
  const applied = texts(await panel(linked("merged", { milestone: "project/m1", horizon: "now" }, "in")).settle());
  assert.ok(applied.some((line) => line.startsWith("This merged change has reached the workspace.")));
  assert.ok(applied.includes("MOVE CONTROLS"));
});

test("any merged edit says it is not in the workspace yet, and pauses the milestone until it is", async () => {
  const edit = { milestone: "project/m1", outcome: "A clearer outcome" };
  const behind = texts(await panel(linked("merged", edit, "behind")).settle());
  assert.ok(behind.some((line) => line.startsWith("This merged change is not in the workspace yet. Pull the workspace on the host")));
  assert.ok(!behind.includes("MOVE CONTROLS"));
  const unknown = texts(await panel(linked("merged", edit, "unknown")).settle());
  assert.ok(unknown.some((line) => line.startsWith("It could not be told whether the workspace has this merged change.")));
  assert.ok(unknown.includes("MOVE CONTROLS"));
});

test("a horizon that a later edit changed again does not pause the milestone", async () => {
  const shown = texts(await panel(linked("merged", { milestone: "project/m1", horizon: "next" }, "in")).settle());
  assert.ok(shown.some((line) => line.includes("A later edit may have changed the record again.")));
  assert.ok(shown.includes("MOVE CONTROLS"));
});

test("a closed PR explains how to continue and offers moves again", async () => {
  const closed = texts(await panel(linked("closed")).settle());
  assert.ok(closed.some((line) => line.startsWith("Closed without merging. Reopen it")));
  assert.ok(closed.includes("MOVE CONTROLS"));
});

test("no link offers moves, and an unreadable status keeps them paused", async () => {
  const none = texts(await panel({ kind: "none" }).settle());
  assert.ok(none.includes("MOVE CONTROLS") && !none.some((line) => line.startsWith("Milestone PR")));
  const down = texts(await panel({ kind: "unavailable" }).settle());
  assert.ok(down.includes("Milestone PR status is unavailable. Moves are paused until it can be read."));
  assert.ok(!down.includes("MOVE CONTROLS"));
  const unreadable = texts(await panel(linked("unavailable")).settle());
  assert.ok(unreadable.includes("Moves are paused until the status can be read."));
  assert.ok(!unreadable.includes("MOVE CONTROLS"));
});

test("moves are not offered before the first status arrives", async () => {
  const rt = hookRuntime();
  const { MilestoneChange } = load("MilestoneChange.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View" },
    "@getpaseo/plugin/client": { useRpc: () => () => new Promise(() => {}), openExternalUrl: async () => {} },
    "../shared/milestone-contract.ts": milestone,
    "../shared/roadmap-schema.ts": { HORIZONS },
    "./NextSteps.tsx": load("NextSteps.tsx"),
    "./controls.tsx": load("controls.tsx"),
    "./MilestoneMove.tsx": { MilestoneMove: () => ({ type: "Text", props: { children: "MOVE CONTROLS" } }) },
  });
  const shown = texts(rt.render(MilestoneChange, { styles: makeStyles(sentinelTheme, { compact: true }), milestone: "project/m1", horizon: "now" } as Props));
  assert.ok(shown.includes("Checking milestone PR status."));
  assert.ok(!shown.includes("MOVE CONTROLS"));
});

test("a draft or open milestone PR says to merge it, pull the workspace on the host and tap Refresh; other states add nothing", async () => {
  for (const state of ["draft", "open"]) {
    const shown = texts(await panel(linked(state, { milestone: "project/m1", horizon: "next" })).settle());
    assert.equal(steps(shown).length, 1, state);
    assert.ok(isPrStep(steps(shown)[0]!));
    assertNoReassurance(shown);
  }
  for (const reply of [linked("merged", { milestone: "project/m1", horizon: "next" }), linked("merged", { milestone: "project/m1", horizon: "now" }), linked("closed"), linked("unavailable"), { kind: "none" }, { kind: "unavailable" }]) {
    const shown = texts(await panel(reply).settle());
    assert.deepEqual(steps(shown), []);
    assertNoReassurance(shown);
  }
});
