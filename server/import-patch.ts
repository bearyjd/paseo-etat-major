import { parse } from "yaml";
import { FINDING_TEXT_LIMIT, FINDINGS_LIMIT, FindingId, type ImportFinding } from "../shared/research-import-contract.ts";
import { sanitizeText } from "../shared/sanitize.ts";

export interface NewFile {
  readonly path: string;
  readonly content: string;
}

const PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const RESEARCH_FILE = /^research\/(\d{4})-chatgpt-research\.md$/;
const MAX_FILES = 41;
const NO_NEWLINE = "\\ No newline at end of file";

/**
 * Reads a patch made only of new files, line by line (`git apply` also honours sections without a `diff --git` header
 * and quoted or spaced paths, so nothing else is accepted). Returns each file's path and contents, or null when
 * anything else is present, a path repeats, or a hunk's line count is wrong.
 */
export function parseNewFiles(patch: string): readonly NewFile[] | null {
  const lines = patch.split("\n");
  if (lines.pop() !== "") return null;
  const files: NewFile[] = [];
  const seen = new Set<string>();
  let at = 0;
  while (at < lines.length) {
    const header = /^diff --git a\/(\S+) b\/(\S+)$/.exec(lines[at]!);
    const path = header?.[1];
    if (!path || header[2] !== path || !PATH.test(path) || seen.has(path) || files.length >= MAX_FILES) return null;
    if (lines[at + 1] !== "new file mode 100644" || lines[at + 2] !== "--- /dev/null" || lines[at + 3] !== `+++ b/${path}`) return null;
    const hunk = /^@@ -0,0 \+1(?:,([1-9]\d{0,5}))? @@$/.exec(lines[at + 4] ?? "");
    if (!hunk) return null;
    const size = Number(hunk[1] ?? 1);
    const body = lines.slice(at + 5, at + 5 + size);
    if (body.length !== size || !body.every((line) => line.startsWith("+"))) return null;
    at += 5 + size;
    const noNewline = lines[at] === NO_NEWLINE;
    if (noNewline) at += 1;
    seen.add(path);
    files.push({ path, content: body.map((line) => line.slice(1)).join("\n") + (noNewline ? "" : "\n") });
  }
  return files.length > 0 ? files : null;
}

export interface ParsedImport {
  readonly id: string;
  readonly file: NewFile;
  readonly findings: readonly ImportFinding[];
}

/**
 * The patch `research import --preview` prints: exactly one new `research/NNNN-chatgpt-research.md`. The id comes from
 * the path. The findings are read from the front matter only to be listed; they are shown as plain text, cleaned and
 * bounded, and never decide anything.
 */
export function parseImportPatch(patch: string): ParsedImport | null {
  const files = parseNewFiles(patch);
  const file = files?.length === 1 ? files[0]! : undefined;
  const id = file && RESEARCH_FILE.exec(file.path)?.[1];
  if (!file || !id) return null;
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(file.content)?.[1];
  if (front === undefined) return null;
  let data: unknown;
  try {
    data = parse(front, { maxAliasCount: 0 });
  } catch {
    return null;
  }
  const rows = (data as { findings?: unknown } | null)?.findings;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > FINDINGS_LIMIT) return null;
  const findings: ImportFinding[] = [];
  for (const row of rows) {
    const { id: findingId, text } = (row ?? {}) as { id?: unknown; text?: unknown };
    if (!FindingId.safeParse(findingId).success || typeof text !== "string" || text.trim() === "") return null;
    if (findings.some((f) => f.id === findingId)) return null;
    findings.push({ id: findingId as string, text: sanitizeText(text, FINDING_TEXT_LIMIT) });
  }
  return { id, file, findings };
}
