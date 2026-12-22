import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRunner } from "../server/runner.ts";
import { parseImportPatch } from "../server/import-patch.ts";
import { ProjectBriefText, PROJECT_BRIEF_KINDS } from "../shared/project-brief.ts";
import { SETTINGS, harness } from "./runner-harness.ts";

// Real output of a DEVELOPMENT build of the État-major exporter (default branch, commit 2e7e40e), not a tagged release (see
// fixtures/README.md). That build still reported 0.8.0 itself, so only the version string is faked here.
const load = (name: string): string => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const recorded = (kind: string): string => load(`exports/0.9-dev-brief-${kind}.md`);

test("the runner accepts each brief the development build wrote, for the kind asked", async () => {
  for (const kind of PROJECT_BRIEF_KINDS) {
    const text = recorded(kind);
    assert.equal(ProjectBriefText.safeParse(text).success, true, kind);
    const h = harness((c) => ({ stdout: c.args[0] === "--version" ? "etat-major 0.9.0\n" : "" }));
    const runner = createRunner({ ...h.deps, readBrief: async () => ({ ok: true, data: text }) });
    const result = await runner.generateProjectBrief(SETTINGS, kind);
    assert.ok(result.ok, kind);
    assert.equal(result.data, text);
    for (const other of PROJECT_BRIEF_KINDS) if (other !== kind) assert.deepEqual(await runner.generateProjectBrief(SETTINGS, other), { ok: false, code: "EXPORT_FAILED" });
  }
});

test("the import preview of a comparison answer, which adds a capability per finding, is still accepted", () => {
  const patch = load("exports/0.9-dev-import-comparison.patch");
  assert.match(patch, /^\+ *capability: Background scan$/m);
  const parsed = parseImportPatch(patch);
  assert.ok(parsed);
  assert.deepEqual(parsed.findings.map((f) => f.id), ["f1", "f2", "f3", "f4", "f5"]);
  assert.match(parsed.file.content, /^status: unreviewed$/m);
});

test("development-build recordings carry no absolute paths", () => {
  for (const f of [...PROJECT_BRIEF_KINDS.map((k) => `exports/0.9-dev-brief-${k}.md`), "exports/0.9-dev-import-comparison.patch", "inputs/research-answer-comparison.md"]) {
    assert.doesNotMatch(load(f), /(?:^|[^\w])\/(?:home|tmp|Users|srv|opt)\//, f);
  }
});
