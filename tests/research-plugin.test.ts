import assert from "node:assert/strict";
import { test } from "node:test";
import { researchDigest } from "../server/github-review.ts";
import { parseNewFiles } from "../server/import-patch.ts";
import { createPlugin } from "../server/plugin.ts";
import type { Runner } from "../server/runner.ts";
import { researchCreateDraft, researchImportPreview } from "../shared/research-import-contract.ts";
import { roadmapPreview } from "../shared/roadmap-preview-contract.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";

const body = ["---", "id: 0008", "findings:", "- id: f1", "  text: Users want a timeline.", "---"];
const added = (path: string, lines: string[]) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}\n`).join("")}`;
const IMPORT_PATCH = added("research/0008-chatgpt-research.md", body);
const ROADMAP_PATCH = added("features/harbor/0099-x.md", ["a"]);
const ANSWER = "### F1\n";
const PROPOSAL = '{"milestones":[],"features":[]}';
const values = { executable: "/test/etat-major", workspace: "/tmp", project: "harbor" };
const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
const files = parseNewFiles(IMPORT_PATCH + ROADMAP_PATCH)!;

function setup(options: { config?: boolean; combined?: unknown; publish?: unknown } = {}) {
  const host = fakeServer(values);
  const state = {
    asked: [] as unknown[],
    published: [] as unknown[],
    combined: options.combined ?? { ok: true, patch: ROADMAP_PATCH, importPatch: IMPORT_PATCH },
    publish: options.publish ?? { ok: true, number: 31, head: "a".repeat(40) },
    importReply: { ok: true, patch: IMPORT_PATCH, id: "0008", findings: [{ id: "f1", text: "Users want a timeline." }] } as unknown,
  };
  const stop = createPlugin(host.ctx as never, {
    previewImport: async (s: unknown, a: string) => (state.asked.push(["import", s, a]), state.importReply),
    previewRoadmapWithImport: async (s: unknown, i: unknown) => (state.asked.push(["combined", s, i]), state.combined),
    previewRoadmap: async () => ({ ok: false, code: "unavailable" }),
  } as unknown as Runner, Date.now, {
    readConfig: configFor(host, () => options.config === false ? undefined : config),
    createDraft: async () => ({ ok: false, code: "github-failed" }),
    proposalLinks: { save: async () => true, list: async () => [] },
    createResearchDraft: async (c: unknown, f: unknown, id: unknown) => (state.published.push([c, f, id]), state.publish),
  } as never);
  return { host, state, stop };
}
const combinedInput = { proposal: PROPOSAL, revision: "1", importAnswer: ANSWER, researchId: "0008" };

test("the import preview uses the configured settings, checks the revision and returns what the runner found", async (t) => {
  const { host, state, stop } = setup();
  t.after(stop);
  assert.deepEqual(await host.call(researchImportPreview.name, { answer: ANSWER, revision: "1" }), state.importReply);
  assert.deepEqual(state.asked, [["import", values, ANSWER]]);
  assert.deepEqual(await host.call(researchImportPreview.name, { answer: ANSWER, revision: "0" }), { ok: false, code: "settings-changed" });
  assert.equal(state.asked.length, 1);
  state.importReply = { ok: false, code: "exporter-too-old" };
  assert.deepEqual(await host.call(researchImportPreview.name, { answer: ANSWER, revision: "1" }), state.importReply);
  // A result that is not an import patch of one research file is not shown.
  state.importReply = { ok: true, patch: ROADMAP_PATCH, id: "0008", findings: [{ id: "f1", text: "x" }] };
  assert.deepEqual(await host.call(researchImportPreview.name, { answer: ANSWER, revision: "1" }), { ok: false, code: "unavailable" });
  state.importReply = { ok: true, patch: IMPORT_PATCH, id: "0009", findings: [{ id: "f1", text: "x" }] };
  assert.deepEqual(await host.call(researchImportPreview.name, { answer: ANSWER, revision: "1" }), { ok: false, code: "unavailable" });
  assert.equal(researchImportPreview.input.safeParse({ answer: ANSWER, revision: "1", project: "x" }).success, false);
});

test("a roadmap preview with an import returns both patches and, with publishing configured, an offer bound to them", async (t) => {
  const { host, state, stop } = setup();
  t.after(stop);
  const result = await host.call(roadmapPreview.name, combinedInput);
  assert.deepEqual(state.asked, [["combined", values, { answer: ANSWER, researchId: "0008", proposal: PROPOSAL }]]);
  assert.deepEqual(result, { ok: true, patch: ROADMAP_PATCH, importPatch: IMPORT_PATCH, draft: { repository: "example/project", digest: researchDigest(config, "/tmp", files), files: 2 } });
});

test("without a publishing configuration there is no offer, and the patches are still returned", async (t) => {
  const { host, stop } = setup({ config: false });
  t.after(stop);
  assert.deepEqual(await host.call(roadmapPreview.name, combinedInput), { ok: true, patch: ROADMAP_PATCH, importPatch: IMPORT_PATCH });
});

test("a combined result that adds anything but the research file and project records is dropped", async (t) => {
  for (const combined of [
    { ok: true, patch: added("decisions/0009-x.md", ["a"]), importPatch: IMPORT_PATCH },
    { ok: true, patch: ROADMAP_PATCH, importPatch: added("features/harbor/0098-y.md", ["a"]) },
    { ok: true, patch: ROADMAP_PATCH, importPatch: added("research/0009-chatgpt-research.md", body) },
    { ok: true, patch: ROADMAP_PATCH, importPatch: IMPORT_PATCH + ROADMAP_PATCH },
    { ok: true, patch: ROADMAP_PATCH },
  ]) {
    const { host, stop } = setup({ combined });
    t.after(stop);
    assert.deepEqual(await host.call(roadmapPreview.name, combinedInput), { ok: false, code: "unavailable" });
  }
});

test("a changed revision or a refusal is passed on, and the answer and id must come together", async (t) => {
  const { host, state, stop } = setup({ combined: { ok: false, code: "refused", message: "Field 'features.0.research': research does not resolve" } });
  t.after(stop);
  assert.deepEqual(await host.call(roadmapPreview.name, { ...combinedInput, revision: "0" }), { ok: false, code: "settings-changed" });
  assert.equal(state.asked.length, 0);
  assert.deepEqual(await host.call(roadmapPreview.name, combinedInput), state.combined);
  assert.equal(roadmapPreview.input.safeParse({ proposal: PROPOSAL, revision: "1", importAnswer: ANSWER }).success, false);
  assert.equal(roadmapPreview.input.safeParse({ proposal: PROPOSAL, revision: "1", researchId: "0008" }).success, false);
  assert.equal(roadmapPreview.input.safeParse({ proposal: PROPOSAL, revision: "1", researchId: "8", importAnswer: ANSWER }).success, false);
});

const draftInput = (digest = researchDigest(config, "/tmp", files)) => ({ answer: ANSWER, proposal: PROPOSAL, researchId: "0008", revision: "1", digest });

test("a draft pull request is created only for the unchanged preview, then through the publisher with those exact files", async (t) => {
  const { host, state, stop } = setup();
  t.after(stop);
  assert.deepEqual(await host.call(researchCreateDraft.name, draftInput()), { ok: true, number: 31, remembered: true });
  assert.deepEqual(state.published, [[config, files, "0008"]]);
  // The preview is computed again for the publish, so a changed workspace gives a different digest.
  assert.deepEqual(state.asked.map((a) => (a as string[])[0]), ["combined"]);
  assert.deepEqual(await host.call(researchCreateDraft.name, draftInput("0".repeat(64))), { ok: false, code: "changed" });
  assert.deepEqual(await host.call(researchCreateDraft.name, { ...draftInput(), revision: "0" }), { ok: false, code: "changed" });
  assert.equal(state.published.length, 1);
});

test("publishing is unavailable without a configuration, and a failed preview publishes nothing", async (t) => {
  const none = setup({ config: false });
  t.after(none.stop);
  assert.deepEqual(await none.host.call(researchCreateDraft.name, draftInput()), { ok: false, code: "unavailable" });
  assert.equal(none.state.asked.length, 0);
  const failed = setup({ combined: { ok: false, code: "refused", message: "x" } });
  t.after(failed.stop);
  assert.deepEqual(await failed.host.call(researchCreateDraft.name, draftInput()), { ok: false, code: "changed" });
  assert.equal(failed.state.published.length, 0);
});

test("access taken away while the preview runs again publishes nothing", async (t) => {
  const options: { config?: boolean; combined?: unknown } = {};
  const { host, state, stop } = setup(options);
  t.after(stop);
  const answer = state.combined;
  Object.defineProperty(state, "combined", { get: () => { options.config = false; return answer; } });
  assert.deepEqual(await host.call(researchCreateDraft.name, draftInput()), { ok: false, code: "unavailable" });
  assert.equal(state.published.length, 0);
});

test("publisher failures are reported without GitHub's wording", async (t) => {
  for (const [publish, expected] of [
    [{ ok: false, code: "base-changed" }, "base-changed"], [{ ok: false, code: "github-failed" }, "github-failed"], [{ ok: false, code: "pr-closed" }, "pr-closed"],
  ] as const) {
    const { host, stop } = setup({ publish });
    t.after(stop);
    assert.deepEqual(await host.call(researchCreateDraft.name, draftInput()), { ok: false, code: expected });
  }
});
