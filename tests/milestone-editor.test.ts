import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createPlugin } from "../server/plugin.ts";
import { PlanningPayload } from "../shared/planning-schema.ts";
import { fakeServer } from "./fake-server.ts";

test("the milestone browser handoff is bound to the exact move preview", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "etat-major-ms-editor-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(new URL("../fixtures/milestone-workspace/", import.meta.url), directory, { recursive: true });
  const source = PlanningPayload.parse(JSON.parse(await readFile(new URL("../fixtures/exports/pilot-roadmap.json", import.meta.url), "utf8")));
  const values = { executable: "/test/etat-major", workspace: directory, project: source.project };
  const host = fakeServer(values);
  const move = { milestone: `${source.project}/m1`, horizon: "next" } as const;
  let reads = 0;
  const stop = createPlugin(host.ctx as never, {
    exportPlanning: async () => ({ ok: true, data: source, exportedAt: "2026-12-06T12:00:00Z", version: "0.3.0" }),
    generateProjectBrief: async () => ({ ok: false, code: "EXPORT_FAILED" }), taskContext: async () => ({ ok: false, code: "unavailable" }),
    exportDiscover: async () => ({ ok: false, code: "EXPORT_FAILED" }),
    proposeMilestone: async () => ({ ok: false, code: "failed" }),
    previewRoadmap: async () => ({ ok: false, code: "unavailable" }), previewImport: async () => ({ ok: false, code: "unavailable" }), advicePrompt: async () => ({ ok: false, code: "unavailable" }), adviceCheck: async () => ({ ok: false, code: "unavailable" }), adviceDecide: async () => ({ ok: false, code: "unavailable" }), proposeResearchReview: async () => ({ ok: false, code: "unavailable" }), proposeDecision: async () => ({ ok: false, code: "unavailable" }), previewRoadmapWithImport: async () => ({ ok: false, code: "unavailable" }), proposeRecord: async () => ({ ok: false, code: "failed" }),
  }, () => Date.UTC(2026, 11, 6, 12), {
    readConfig: async () => undefined,
    createDraft: async () => { throw new Error("Browser handoff must not publish."); },
    prepareEditor: async (destination, change) => {
      reads++;
      assert.deepEqual(destination, { repository: "example/project", workspacePath: "pilot" });
      assert.match(change.proposed, /^horizon: next$/m);
      return { ok: true, url: "https://github.com/example/project/edit/main/pilot/milestone.md", proposed: change.proposed };
    },
  });
  t.after(stop);

  const none = await host.call("etat-major.milestone.prepare-move", move);
  assert.ok(none.ok);
  assert.equal(none.editor, undefined);
  assert.deepEqual(await host.call("etat-major.milestone.prepare-editor", { move, digest: "0".repeat(64) }), { ok: false, code: "unavailable" });

  const configured = { ...values, editorRepository: "Example/Project", editorWorkspacePath: "pilot" };
  host.state.values = configured;
  const prepared = await host.call("etat-major.milestone.prepare-move", move);
  assert.ok(prepared.ok);
  assert.equal(prepared.draft, undefined);
  const preview = prepared.editor as { repository: string; digest: string };
  assert.equal(preview.repository, "example/project");
  assert.equal(reads, 0);
  assert.equal((await host.call("etat-major.milestone.prepare-editor", { move, digest: preview.digest })).ok, true);
  assert.equal(reads, 1);
  host.state.values = { ...configured, editorWorkspacePath: "other" };
  assert.deepEqual(await host.call("etat-major.milestone.prepare-editor", { move, digest: preview.digest }), { ok: false, code: "milestone-changed" });
  assert.equal(reads, 1);
});
