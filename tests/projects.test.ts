import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_CHOICES, listProjects } from "../server/projects.ts";
import { ProjectList } from "../shared/projects-contract.ts";
import { arrange, choiceForRoot, nextSettings, selectionKey } from "../client/project-switch.ts";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "em-projects-")));
function records(dir: string, ...projects: string[]) {
  mkdirSync(join(dir, "visions"), { recursive: true });
  for (const p of projects) writeFileSync(join(dir, "visions", `${p}.md`), "x");
}
const paseo = (rootPath: string, name = "Name") => ({ rootPath, name });
// Only the choices that have records, as the older tests below look at those.
const withRecords = async (...a: Parameters<typeof listProjects>) => (await listProjects(...a)).filter((c) => c.records !== false);

test("finds records in the known folders and leaves recorded evidence files to the person", async () => {
  const a = tmp();
  records(join(a, "docs", "etat-major"), "harbor");
  writeFileSync(join(a, "docs", "etat-major", "prs.json"), "[]");
  const b = tmp();
  records(join(b, "pilot"), "quay", "pier");
  const none = tmp();
  mkdirSync(join(none, "visions"));
  const found = await withRecords([paseo(a, "Harbor app"), paseo(b), paseo(none), paseo("/does/not/exist")], {});
  assert.deepEqual(found.map((c) => [c.project, c.workspace, c.root]), [
    ["harbor", join(a, "docs", "etat-major"), a],
    ["pier", join(b, "pilot"), b],
    ["quay", join(b, "pilot"), b],
  ]);
  assert.equal(found[0]!.name, "Harbor app");
  assert.equal(found[0]!.prs, undefined);
});

test("ignores invalid project ids and record folders that lead outside the project", async () => {
  const a = tmp();
  records(join(a, "etat-major"), "Not Valid");
  const outside = tmp();
  records(outside, "secret");
  const b = tmp();
  mkdirSync(join(b, "docs"));
  symlinkSync(outside, join(b, "docs", "etat-major"));
  assert.deepEqual(await withRecords([paseo(a), paseo(b)], {}), []);
});

test("keeps the current and remembered selections, with their own extras, ahead of what was found", async () => {
  const a = tmp();
  records(join(a, "pilot"), "harbor");
  const found = await listProjects([paseo(a, "Harbor app")], {
    workspace: "/elsewhere/records", project: "quay",
    remembered: [{ workspace: join(a, "pilot"), project: "harbor", editorRepository: "o/r", repository: "/srv/clone" }],
  });
  assert.deepEqual(found.map((c) => [c.project, c.name, c.root, c.editorRepository]), [
    ["quay", "quay", null, undefined],
    ["harbor", "Harbor app", a, "o/r"],
  ]);
  const parsed = ProjectList.parse({ ok: true, choices: found, paseoUnavailable: false });
  assert.deepEqual(parsed.ok && parsed.choices.map((c) => c.repository), [undefined, "/srv/clone"], "the clone stays with its project");
});

test("in a main folder only a vision makes a project, and a long name still passes the contract", async () => {
  const plain = tmp();
  mkdirSync(join(plain, "tasks", "build"), { recursive: true });
  const a = tmp();
  records(a, "harbor");
  const found = await listProjects([paseo(plain), paseo(a, "\u{1F600}".repeat(200))], {});
  assert.deepEqual(found.filter((c) => c.records !== false).map((c) => c.project), ["harbor"]);
  assert.ok(ProjectList.safeParse({ ok: true, choices: found, paseoUnavailable: false }).success);
});

test("a Paseo project with no records is listed after those that have them, named from its folder", async () => {
  const withRec = tmp();
  records(join(withRec, "pilot"), "harbor");
  const bare = join(tmp(), "My Cool_App");
  mkdirSync(bare);
  const numbered = join(tmp(), "!!!");
  mkdirSync(numbered);
  const found = await listProjects([paseo(bare, "Cool app"), paseo(withRec), paseo(numbered), paseo("/does/not/exist")], {});
  assert.deepEqual(found.map((c) => [c.project, c.records, c.name]), [["harbor", undefined, "Name"], ["my-cool-app", false, "Cool app"]]);
  assert.equal(found[1]!.workspace, realpathSync(bare));
  assert.ok(ProjectList.safeParse({ ok: true, choices: found, paseoUnavailable: false }).success);
  assert.equal(choiceForRoot(found, bare, null), undefined, "the workspace command does not start an empty project");
});

test("the list is capped", async () => {
  const a = tmp();
  records(a + "/pilot", ...Array.from({ length: MAX_CHOICES + 5 }, (_, i) => `p${i}`));
  assert.equal((await listProjects([paseo(a)], {})).length, MAX_CHOICES);
});

const harbor = { project: "harbor", name: "Harbor", workspace: "/a/pilot", root: "/a", prs: "/a/pilot/prs.json" };

test("switching keeps the executable and remembers the project being left", () => {
  const before = { executable: "/bin/em", workspace: "/q", project: "quay", editorRepository: "o/q", repository: "/q/repo", understand: "/q/u.json" };
  const after = nextSettings(before, harbor);
  assert.deepEqual(after, {
    executable: "/bin/em", workspace: "/a/pilot", project: "harbor", prs: "/a/pilot/prs.json",
    remembered: [{ workspace: "/q", project: "quay", editorRepository: "o/q", repository: "/q/repo", understand: "/q/u.json" }],
  });
  const back = nextSettings(after, { project: "quay", name: "quay", workspace: "/q", root: null, editorRepository: "o/q", repository: "/q/repo", understand: "/q/u.json" });
  assert.equal(back.editorRepository, "o/q");
  assert.equal(back.understand, "/q/u.json");
  assert.equal(back.repository, "/q/repo");
  assert.equal(back.prs, undefined);
  assert.deepEqual(back.remembered, [{ workspace: "/a/pilot", project: "harbor", prs: "/a/pilot/prs.json" }]);
});

test("the choice for a workspace stays on the current one when it already belongs there", () => {
  const other = { ...harbor, project: "pier", prs: undefined };
  assert.equal(choiceForRoot([harbor, other], "/a", selectionKey({ workspace: "/a/pilot", project: "pier" }))?.project, "pier");
  assert.equal(choiceForRoot([harbor, other], "/a", null)?.project, "harbor");
  assert.equal(choiceForRoot([harbor], "/b", null), undefined);
});

test("arrange filters by every word in the name, id or folder, and sorts by name on request", () => {
  const list = [
    { project: "zeta", name: "Zeta", workspace: "/work/zeta", root: "/work/zeta" },
    { project: "harbor", name: "Harbor app", workspace: "/work/harbor/pilot", root: "/work/harbor" },
    { project: "bare", name: "bare", workspace: "/play/bare", root: "/play/bare", records: false as const },
  ];
  const ids = (v: Partial<Parameters<typeof arrange>[1]>) => arrange(list, { text: "", hideEmpty: false, sort: "Records first", ...v }).map((c) => c.project);
  assert.deepEqual(ids({}), ["zeta", "harbor", "bare"], "the host's order is kept");
  assert.deepEqual(ids({ sort: "Name" }), ["bare", "harbor", "zeta"]);
  assert.deepEqual(ids({ text: "WORK pilot" }), ["harbor"]);
  assert.deepEqual(ids({ text: "play" }), ["bare"]);
  assert.deepEqual(ids({ hideEmpty: true }), ["zeta", "harbor"]);
  assert.deepEqual(ids({ text: "  " }), ["zeta", "harbor", "bare"]);
  assert.deepEqual(ids({ text: "nope" }), []);
});
