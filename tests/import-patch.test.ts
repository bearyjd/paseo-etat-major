import assert from "node:assert/strict";
import { test } from "node:test";
import { parseImportPatch, parseNewFiles } from "../server/import-patch.ts";

const body = [
  "---", "id: 0008", "title: ChatGPT research", "status: unreviewed", "provenance: ai-generated",
  "findings:", "- id: f1", "  text: Users want a timeline of timeouts.", "  source: https://example.org/a",
  "- id: f2", "  text: 'Recovery: rows should be ordered'", "  source: https://example.org/b",
  "collected_by: chatgpt", "---",
];
const patchOf = (path: string, lines: string[]) =>
  `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}\n`).join("")}`;
const GOOD = patchOf("research/0008-chatgpt-research.md", body);

test("the import patch gives the research id, the file and the findings as plain text", () => {
  const parsed = parseImportPatch(GOOD);
  assert.ok(parsed);
  assert.equal(parsed.id, "0008");
  assert.equal(parsed.file.path, "research/0008-chatgpt-research.md");
  assert.equal(parsed.file.content, `${body.join("\n")}\n`);
  assert.deepEqual(parsed.findings, [
    { id: "f1", text: "Users want a timeline of timeouts." },
    { id: "f2", text: "Recovery: rows should be ordered" },
  ]);
});

test("anything but exactly one new research file is refused", () => {
  const other = patchOf("features/harbor/0001-x.md", body);
  for (const bad of [
    "", "PATCH", other, GOOD + other,
    GOOD.replace("research/0008-chatgpt-research.md", "research/8-chatgpt-research.md").replaceAll("research/8", "research/8"),
    GOOD.replace("new file mode 100644", "new file mode 100755"),
    GOOD.replace("--- /dev/null", "--- a/x"),
    GOOD.replace("@@ -0,0 +1,14 @@", "@@ -0,0 +1,13 @@"),
    GOOD.replace("+---\n", " ---\n"),
    GOOD.slice(0, -1),
    patchOf("research/../x/0008-chatgpt-research.md", body),
    patchOf("research/0008-chatgpt-research.md", body.map((l) => l.replace("f1", "F1"))),
    patchOf("research/0008-chatgpt-research.md", ["no front matter"]),
  ]) assert.equal(parseImportPatch(bad), null, bad.slice(0, 80));
});

test("findings with an odd id, a missing text or too many are refused, and long text is cut", () => {
  const withFindings = (rows: string[]) => patchOf("research/0008-chatgpt-research.md", ["---", "findings:", ...rows, "---"]);
  assert.equal(parseImportPatch(withFindings(["- id: x1", "  text: a"])), null);
  assert.equal(parseImportPatch(withFindings(["- id: f1"])), null);
  assert.equal(parseImportPatch(withFindings([])), null);
  const many = Array.from({ length: 101 }, (_, i) => [`- id: f${i + 1}`, "  text: t"]).flat();
  assert.equal(parseImportPatch(withFindings(many)), null);
  const long = parseImportPatch(withFindings(["- id: f1", `  text: ${"é".repeat(1500)}`]));
  assert.equal(long?.findings[0]?.text.length, 1000);
  const hidden = parseImportPatch(withFindings(["- id: f1", '  text: "a\\u202eb\\u0007c"']));
  assert.equal(hidden?.findings[0]?.text, "abc");
});

test("a no-newline marker after the last line is understood", () => {
  const lines = ["---", "findings:", "- id: f1", "  text: a", "---"];
  const parsed = parseImportPatch(`${patchOf("research/0003-chatgpt-research.md", lines)}\\ No newline at end of file\n`);
  assert.equal(parsed?.file.content, `${lines.join("\n")}`);
});

test("parseNewFiles reads every new file of a combined patch and refuses anything else", () => {
  const feat = patchOf("features/harbor/0099-x.md", ["a", "b"]);
  assert.deepEqual(parseNewFiles(GOOD + feat)?.map((f) => f.path), ["research/0008-chatgpt-research.md", "features/harbor/0099-x.md"]);
  assert.equal(parseNewFiles(GOOD + GOOD), null);
  assert.equal(parseNewFiles(GOOD + feat.replace("new file mode 100644\n", "")), null);
  assert.equal(parseNewFiles(patchOf("/etc/x", ["a"])), null);
  assert.equal(parseNewFiles(patchOf("a/../b", ["a"])), null);
  assert.equal(parseNewFiles(patchOf("a//b", ["a"])), null);
  assert.equal(parseNewFiles(patchOf("a b", ["a"])), null);
  assert.equal(parseNewFiles(GOOD.replace("\n+---\n+id: 0008", "\n+---\n \n+id: 0008")), null);
});
