// The only module allowed to import node:child_process (enforced by tests/guard.test.ts).
// Validates and runs the pinned executable for exports, the project research brief and patch proposals.
// Never throws to the caller.
import { spawn } from "node:child_process";
import * as nodeFs from "node:fs/promises";
import { tmpdir as osTmpdir } from "node:os";
import { join } from "node:path";
import { parseDiscoverJson, type DiscoverPayload } from "../shared/discover-schema.ts";
import { REFUSED_MESSAGE_LIMIT, supportsResearchReview, type DecisionInput, type ResearchReviewInput } from "../shared/discover-proposal-contract.ts";
import type { ErrorCode, ExeReason } from "../shared/errors.ts";
import { ADVICE_PATCH_LIMIT, AdvicePrompt, type AdviceCheckResult, type AdviceDecision, type AdviceRound } from "../shared/advice-contract.ts";
import { parsePlanningJson, type PlanningPayload } from "../shared/planning-schema.ts";
import { ContextPackText, PACK_LIMIT, PACK_MESSAGE_LIMIT, type ContextPackResult } from "../shared/context-pack-contract.ts";
import { DEFAULT_BRIEF_KIND, PROJECT_BRIEF_LIMIT, ProjectBriefText, supportsBriefKinds, supportsProjectBrief, type ProjectBriefKind } from "../shared/project-brief.ts";
import { ANSWER_LIMIT, IMPORT_PATCH_LIMIT, IMPORT_FIELD_ERROR_LIMIT, supportsResearchImport, type ImportPreviewResult } from "../shared/research-import-contract.ts";
import { FIELD_ERROR_LIMIT, PROPOSAL_LIMIT, ROADMAP_PATCH_LIMIT, utf8Length, type RoadmapPreviewResult } from "../shared/roadmap-preview-contract.ts";
import { PATCH_LIMIT } from "../shared/review-contract.ts";
import { sanitizeText } from "../shared/sanitize.ts";
import { showUnseen } from "../shared/unseen.ts";
import type { FsLike } from "./fs-like.ts";
import { parseImportPatch } from "./import-patch.ts";
import { readProjectBrief } from "./project-brief-file.ts";
import { redactStderrLine } from "./redact.ts";
import { diagnoseExecutable, isInside, validateExecutable } from "./validate-exe.ts";
import { isValidProject, validateInputFile, validateRepository, validateWorkspace } from "./validate-input.ts";

export const TIMEOUT_MS = 20_000;
export const MAX_BUFFER = 4 * 1024 * 1024;
const VERSION_RE = /^etat-major (\d+)\.(\d+)\.(\d+)\n?$/;
const STDERR_KEEP = 64 * 1024;
const MAXBUFFER_CODE = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
// The builder's refusal: `error: <file>: field '<name>': <reason>`. The file is our temporary one and is dropped.
// A field name may hold an apostrophe, so it runs to the last `': ` on the line.
const REFUSAL_RE = /^error: [^\n]*?: field '([^\n]{1,100})': ([^\n]+)$/m;

export interface ExecOptions {
  readonly shell: false;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly maxBuffer: number;
  readonly detached: true;
  readonly encoding: "utf8";
}
type ExecError = (Error & { code?: number | string | null }) | null;
export type ExecFn = (
  file: string,
  args: readonly string[],
  options: ExecOptions,
  cb: (err: ExecError, stdout: string, stderr: string) => void,
) => { readonly pid?: number | undefined };

export interface LogEvent {
  readonly code: ErrorCode;
  readonly detail?: string;
}

export interface RunnerDeps {
  exec: ExecFn;
  fs: FsLike;
  readBrief: typeof readProjectBrief;
  uid: number | undefined;
  tmpdir: string;
  timeoutMs: number;
  now: () => Date;
  killGroup: (pid: number, signal: "SIGKILL") => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  log: (event: LogEvent) => void;
}

export interface RunnerSettings {
  readonly executable?: string | undefined;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  // Recorded pull request and release JSON files; empty or unset passes no flag.
  readonly prs?: string | undefined;
  readonly releases?: string | undefined;
  // A local clone the exporter reads Git evidence from; empty or unset passes no flag.
  readonly repository?: string | undefined;
}

export type ExportFailure = { readonly ok: false; readonly code: ErrorCode; readonly reason?: ExeReason };
export type ExportResult<T = PlanningPayload> =
  | { readonly ok: true; readonly data: T; readonly exportedAt: string; readonly version: string }
  | ExportFailure;

const fail = (code: ErrorCode): ExportFailure => ({ ok: false, code });
const failExe = (reason: ExeReason): ExportFailure => ({ ok: false, code: "EXE_INVALID", reason });

type InputName = "prs" | "releases" | "repository";

// What differs between the two exports; validation, environment, caps and single-flight do not.
interface View<T> {
  readonly name: "planning" | "discover" | "research-brief";
  // Settings holding the evidence inputs that this export accepts.
  readonly inputs: readonly InputName[];
  readonly parse: (text: string, project: string) => { readonly ok: true; readonly data: T } | ExportFailure;
  // An exit 2 whose stderr matches this means the installed exporter lacks the command.
  readonly unsupported?: { readonly stderr: RegExp; readonly code: ErrorCode };
  // Set only for the research brief.
  readonly briefKind?: ProjectBriefKind;
}

const PLANNING: View<PlanningPayload> = { name: "planning", inputs: ["prs", "releases", "repository"], parse: parsePlanningJson };

const DISCOVER: View<DiscoverPayload> = {
  name: "discover",
  inputs: [],
  parse: parseDiscoverJson,
  // The argument parser's own "unknown command" line, anchored so record text cannot imitate it.
  unsupported: { stderr: /^etat-major(?: export)?: error: argument \w+: invalid choice: '(?:export|discover)'/m, code: "DISCOVER_UNSUPPORTED" },
};

// Per brief kind: the title État-major writes, and the fixed argument that selects it. The default kind has none, so it
// runs as before on every exporter.
const BRIEFS: ReadonlyMap<ProjectBriefKind, { readonly title: string; readonly args: readonly string[] }> = new Map([
  ["competitor", { title: "competitor research and roadmap", args: [] }],
  ["comparison", { title: "feature comparison", args: ["--type=comparison"] }],
  ["market", { title: "market research", args: ["--type=market"] }],
]);

const projectBriefView = (briefKind: ProjectBriefKind, title: string): View<string> => ({
  name: "research-brief",
  inputs: [],
  briefKind,
  parse(text, project) {
    // Codes are longer than the characters they replace, so the byte limit is checked on the text that is shown.
    const shown = showUnseen(text).text;
    if (utf8Length(shown) > PROJECT_BRIEF_LIMIT) return fail("OUTPUT_TOO_LARGE");
    const parsed = ProjectBriefText.safeParse(shown);
    const header = `# Project ${title} brief\n\nProject: ${project}\n`;
    return parsed.success && parsed.data.startsWith(header) ? { ok: true, data: parsed.data } : fail("EXPORT_FAILED");
  },
});

// node's execFile silently drops `detached`, so the child would stay in our process group and a
// group kill could not reach grandchildren. spawn honours it; this adapter keeps execFile semantics
// (shell:false, bounded output, string error codes for spawn failures, numeric for exits).
const spawnExec: ExecFn = (file, args, options, cb) => {
  const child = spawn(file, [...args], {
    shell: options.shell,
    cwd: options.cwd,
    env: { ...options.env },
    detached: options.detached,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let outBytes = 0;
  let errBytes = 0;
  let finished = false;
  const finish = (e: ExecError): void => {
    if (finished) return;
    finished = true;
    cb(e, Buffer.concat(out).toString("utf8"), Buffer.concat(err).toString("utf8"));
  };
  child.stdout.on("data", (b: Buffer) => {
    outBytes += b.length;
    if (outBytes > options.maxBuffer) {
      child.kill("SIGKILL");
      return finish(Object.assign(new Error("stdout maxBuffer exceeded"), { code: MAXBUFFER_CODE }));
    }
    out.push(b);
  });
  child.stderr.on("data", (b: Buffer) => {
    // Only the first line is ever used; keep a small head and drop the rest.
    if (errBytes < STDERR_KEEP) err.push(b);
    errBytes += b.length;
  });
  child.on("error", (e: NodeJS.ErrnoException) => finish(Object.assign(new Error(e.message), { code: e.code ?? "EUNKNOWN" })));
  child.on("close", (code) => finish(code === 0 ? null : Object.assign(new Error("non-zero exit"), { code })));
  return { pid: child.pid };
};

const defaultDeps = (): RunnerDeps => ({
  exec: spawnExec,
  fs: nodeFs,
  readBrief: readProjectBrief,
  uid: process.getuid?.(),
  tmpdir: osTmpdir(),
  timeoutMs: TIMEOUT_MS,
  now: () => new Date(),
  // Negative pid addresses the whole process group created by detached:true.
  killGroup: (pid, signal) => void process.kill(-pid, signal),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
  log: () => {},
});

type Outcome =
  | { kind: "ok"; stdout: string }
  | { kind: "exit"; status: number | null; stderr: string }
  | { kind: "timeout" }
  | { kind: "toolarge" }
  | { kind: "spawn" };

function runChild(d: RunnerDeps, file: string, args: readonly string[], cwd: string, home: string): Promise<Outcome> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: unknown;
    let pid: number | undefined;
    const killTree = (): void => {
      if (pid === undefined) return;
      try {
        d.killGroup(pid, "SIGKILL");
      } catch {
        // group already gone
      }
    };
    const done = (o: Outcome): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) d.clearTimer(timer);
      resolve(o);
    };
    const env = { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", HOME: home, PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1" };
    const options: ExecOptions = { shell: false, cwd, env, maxBuffer: MAX_BUFFER, detached: true, encoding: "utf8" };
    try {
      const child = d.exec(file, args, options, (err, stdout, stderr) => {
        // Sweep the group on every completion so a background grandchild cannot outlive the call.
        // A grandchild that calls setsid leaves the group and escapes this; that is unavoidable here.
        if (!settled) killTree();
        if (!err) return done({ kind: "ok", stdout });
        if (err.code === MAXBUFFER_CODE) return done({ kind: "toolarge" });
        // String codes (ENOENT, EACCES, ...) are spawn failures; numeric or null (signal) are exits.
        done(typeof err.code === "string" ? { kind: "spawn" } : { kind: "exit", status: err.code ?? null, stderr });
      });
      pid = child.pid;
      if (!settled) {
        timer = d.setTimer(() => {
          killTree();
          done({ kind: "timeout" });
        }, d.timeoutMs);
      }
    } catch {
      done({ kind: "spawn" });
    }
  });
}

const OUTCOME_CODE = { timeout: "TIMEOUT", toolarge: "OUTPUT_TOO_LARGE" } as const;

function parseVersion(stdout: string): string | undefined {
  const m = VERSION_RE.exec(stdout);
  if (!m) return undefined;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  // Supported range: >=0.1.0 <0.10.0. Each export also validates its schema marker and payload.
  return major === 0 && minor >= 1 && minor <= 10 ? `${m[1]}.${m[2]}.${m[3]}` : undefined;
}

export const ROADMAP_PROPOSAL_SCHEMA = "etat-major/roadmap-proposal@1";

// Exporters 0.7.0 and newer accept an optional top-level `schema` marker; older ones refuse any unknown key.
function supportsProposalSchema(version: string): boolean {
  const m = /^(\d+)\.(\d+)\./.exec(version);
  return !!m && (Number(m[1]) > 0 || Number(m[2]) >= 7);
}

// Adds the marker to a pasted proposal only when it is a JSON object without its own `schema` key. The marker is
// inserted right after the opening brace, so every other byte, key order, duplicate key and line number is unchanged.
// A pasted `schema`, whatever its value, is left for État-major to validate. Anything else is returned as it came.
export function withProposalSchema(text: string, version: string): string {
  if (!supportsProposalSchema(version)) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return text;
  if (Object.prototype.hasOwnProperty.call(parsed, "schema")) return text;
  const at = text.indexOf("{");
  const marker = `"schema":"${ROADMAP_PROPOSAL_SCHEMA}"`;
  return text.slice(0, at + 1) + marker + (Object.keys(parsed).length ? "," : "") + text.slice(at + 1);
}

export interface MilestoneProposal {
  // Milestone ID inside the configured project, such as `m3`.
  readonly milestone: string;
  // The `revision` the export showed for it.
  readonly base: string;
  readonly set: Readonly<Record<string, unknown>>;
}
export interface RecordProposal {
  readonly kind: "task" | "feature";
  // Record ID inside the configured project, such as `0042`.
  readonly record: string;
  readonly base: string;
  readonly set: Readonly<Record<string, unknown>>;
}
export type ProposalResult =
  | { readonly ok: true; readonly patch: string }
  | { readonly ok: false; readonly code: "stale" | "unsupported" | "invalid" | "failed" };

// `research review propose` and `decision propose`: a patch for a person's own review or decision fields. Nothing is written.
export type HumanStepResult =
  | { readonly ok: true; readonly patch: string }
  | { readonly ok: false; readonly code: "exporter-too-old" | "stale" | "unavailable" }
  | { readonly ok: false; readonly code: "refused"; readonly message?: string };

// `advice prompt`: the text of one round, or the same refusals.
export type AdvicePromptStep = { readonly ok: true; readonly value: AdvicePrompt } | Extract<HumanStepResult, { readonly ok: false }>;

export interface Runner {
  // `advice prompt` for one feature of the configured project (exporter newer than 0.9.0). It runs no model.
  advicePrompt(settings: RunnerSettings, feature: string, round?: AdviceRound): Promise<AdvicePromptStep>;
  // `advice check`: whether `advice decide` would take this final answer.
  adviceCheck(settings: RunnerSettings, feature: string, round: AdviceRound): Promise<AdviceCheckResult>;
  // `advice decide`: the patch for a person's own answer to that advice.
  adviceDecide(settings: RunnerSettings, decision: AdviceDecision): Promise<HumanStepResult>;
  // Reads the record's current revision and runs `research review propose` with it as `base` (exporter 0.8.0 or newer).
  proposeResearchReview(settings: RunnerSettings, input: ResearchReviewInput): Promise<HumanStepResult>;
  // `decision propose` (exporter 0.8.0 or newer). The patch is always a `proposed` Decision.
  proposeDecision(settings: RunnerSettings, input: DecisionInput): Promise<HumanStepResult>;
  // `milestone propose`: asks État-major for a patch. It writes nothing; the plugin never edits records.
  proposeMilestone(settings: RunnerSettings, proposal: MilestoneProposal): Promise<ProposalResult>;
  // `record propose` for one task or feature, with the same stale and rejection answers.
  proposeRecord(settings: RunnerSettings, proposal: RecordProposal): Promise<ProposalResult>;
  // `research roadmap-preview` on the pasted text, unchanged: État-major does every check and builds the patch.
  previewRoadmap(settings: RunnerSettings, proposal: string): Promise<RoadmapPreviewResult>;
  // `research import --preview` on a pasted answer (exporter 0.8.0 or newer). It writes nothing.
  previewImport(settings: RunnerSettings, answer: string): Promise<ImportPreviewResult>;
  // `research roadmap-preview` checked against a private copy of the workspace that already holds the previewed import, so
  // `research:<id>#fN` links resolve. Returns both patches; the workspace itself is only read.
  previewRoadmapWithImport(settings: RunnerSettings, input: { answer: string; researchId: string; proposal: string }): Promise<RoadmapPreviewResult>;
  // Runs (or joins) one export. Concurrent identical calls share one child; a call for another
  // view or different (exe, workspace, project, prs, releases, repository) while one is running returns BUSY.
  exportPlanning(settings: RunnerSettings): Promise<ExportResult>;
  // `export discover`: workspace and project only; the recorded files and the repository are not read.
  exportDiscover(settings: RunnerSettings): Promise<ExportResult<DiscoverPayload>>;
  // `research brief`. Kinds other than the default need exporter 0.9.0 or newer.
  generateProjectBrief(settings: RunnerSettings, kind?: ProjectBriefKind): Promise<ExportResult<string>>;
  // `task context`: one task's Markdown pack, with the same recorded inputs as the Planning export. One runs at a time.
  taskContext(settings: RunnerSettings, task: string): Promise<ContextPackResult>;
}

export function createRunner(overrides: Partial<RunnerDeps> = {}): Runner {
  const d: RunnerDeps = { ...defaultDeps(), ...overrides };
  const versions = new Map<string, string>();
  let inflight: { key: string; promise: Promise<ExportResult<unknown>> } | undefined;

  async function checkVersion(exe: string, identity: string, cwd: string, home: string): Promise<{ version: string } | ExportFailure> {
    const cacheKey = `${exe}\0${identity}`;
    const cached = versions.get(cacheKey);
    if (cached) return { version: cached };
    const o = await runChild(d, exe, ["--version"], cwd, home);
    if (o.kind === "timeout" || o.kind === "toolarge") return fail(OUTCOME_CODE[o.kind]);
    if (o.kind === "spawn") return failExe("WILL_NOT_START");
    const version = o.kind === "ok" ? parseVersion(o.stdout) : undefined;
    if (!version) return fail("VERSION_UNSUPPORTED");
    versions.set(cacheKey, version);
    return { version };
  }

  async function exportOnce<T>(view: View<T>, exe: string, identity: string, ws: string, project: string, inputs: readonly string[]): Promise<ExportResult<T>> {
    let home: string;
    try {
      home = await d.fs.mkdtemp(join(d.tmpdir, "etat-major-home-"));
    } catch {
      return fail("EXPORT_FAILED");
    }
    try {
      const v = await checkVersion(exe, identity, ws, home);
      if (!("version" in v)) return v;
      const briefFile = view.name === "research-brief" ? join(home, "brief.md") : null;
      const kind = view.briefKind ?? DEFAULT_BRIEF_KIND;
      if (briefFile && !(kind === DEFAULT_BRIEF_KIND ? supportsProjectBrief : supportsBriefKinds)(v.version)) return fail("VERSION_UNSUPPORTED");
      const args = briefFile
        ? ["research", "brief", `project:${project}`, `--workspace=${ws}`, `--out=${briefFile}`, ...BRIEFS.get(kind)!.args]
        : ["export", view.name, "--json", `--workspace=${ws}`, `--project=${project}`, ...inputs];
      const o = await runChild(d, exe, args, ws, home);
      if (o.kind === "timeout" || o.kind === "toolarge") return fail(OUTCOME_CODE[o.kind]);
      if (o.kind !== "ok") {
        const missing = o.kind === "exit" && o.status === 2 && view.unsupported?.stderr.test(o.stderr);
        const code: ErrorCode = missing ? view.unsupported!.code : "EXPORT_FAILED";
        if (!briefFile) {
          const detail = o.kind === "exit" ? redactStderrLine(o.stderr) : "spawn failed";
          d.log({ code, detail });
        }
        return fail(code);
      }
      const content = briefFile ? await d.readBrief(briefFile) : { ok: true, data: o.stdout } as const;
      if (!content.ok) return content;
      const parsed = view.parse(content.data, project);
      if (!parsed.ok) return fail(parsed.code);
      return { ok: true, data: parsed.data, exportedAt: d.now().toISOString(), version: v.version };
    } finally {
      await d.fs.rm(home, { recursive: true, force: true }).catch(() => d.log({ code: "EXPORT_FAILED", detail: "temp cleanup failed" }));
    }
  }

  // The flags for the evidence inputs that are set, in a fixed order; null when one cannot be used.
  async function inputFlags(s: RunnerSettings, names: readonly InputName[]): Promise<string[] | null> {
    const flags: string[] = [];
    for (const name of names) {
      if (!s[name]) continue;
      const input = await (name === "repository" ? validateRepository : validateInputFile)(s[name], { fs: d.fs });
      if (!input.ok) return null;
      flags.push(`--${name === "repository" ? "repo" : name}=${input.realpath}`);
    }
    return flags;
  }

  async function run<T>(view: View<T>, s: RunnerSettings): Promise<ExportResult<T>> {
    try {
      if (!s.executable || !s.workspace || !s.project || !isValidProject(s.project)) return fail("NOT_CONFIGURED");
      const exe = await diagnoseExecutable(s.executable, { fs: d.fs, uid: d.uid });
      if (!exe.ok) return failExe(exe.reason);
      const ws = await validateWorkspace(s.workspace, { fs: d.fs });
      if (!ws.ok) return fail(ws.code);
      // Workspace content is writable by whoever edits the project; never run code from inside it.
      if (isInside(exe.realpath, ws.realpath)) return failExe("INSIDE_WORKSPACE");
      const inputs = await inputFlags(s, view.inputs);
      if (!inputs) return fail("INPUT_INVALID");
      const key = [view.name, view.briefKind ?? "", exe.realpath, ws.realpath, s.project, ...inputs].join("\0");
      // The key names the view, so a joined promise always carries this view's payload type.
      if (inflight) return inflight.key === key ? (inflight.promise as Promise<ExportResult<T>>) : fail("BUSY");
      const promise = exportOnce(view, exe.realpath, `${exe.mtimeMs}:${exe.size}:${exe.ino}`, ws.realpath, s.project, inputs)
        .catch((): ExportResult<T> => fail("EXPORT_FAILED"))
        .finally(() => {
          inflight = undefined;
        });
      inflight = { key, promise };
      return await promise;
    } catch {
      return fail("EXPORT_FAILED");
    }
  }

  interface Scope {
    readonly exe: string;
    readonly ws: string;
    readonly home: string;
    readonly version: string;
  }

  // Validates the settings and the executable, makes a private temporary directory, checks the exporter's version, runs
  // `body` and removes the directory. Null when the settings or the exporter cannot be used.
  async function withScope<T>(s: RunnerSettings, body: (scope: Scope) => Promise<T>): Promise<T | null> {
    if (!s.executable || !s.workspace || !s.project || !isValidProject(s.project)) return null;
    const exe = await validateExecutable(s.executable, { fs: d.fs, uid: d.uid });
    if (!exe.ok) return null;
    const ws = await validateWorkspace(s.workspace, { fs: d.fs });
    if (!ws.ok || isInside(exe.realpath, ws.realpath)) return null;
    const home = await d.fs.mkdtemp(join(d.tmpdir, "etat-major-home-"));
    try {
      const version = await checkVersion(exe.realpath, `${exe.mtimeMs}:${exe.size}:${exe.ino}`, ws.realpath, home);
      if (!("version" in version)) return null;
      return await body({ exe: exe.realpath, ws: ws.realpath, home, version: version.version });
    } finally {
      await d.fs.rm(home, { recursive: true, force: true }).catch(() => d.log({ code: "EXPORT_FAILED", detail: "temp cleanup failed" }));
    }
  }

  // Writes one proposal to a private temporary file, runs one command on it and removes the file.
  // Null when the settings or the exporter cannot be used.
  async function runOnProposal(s: RunnerSettings, text: string | ((version: string) => string), argsFor: (file: string, scope: readonly string[]) => readonly string[]): Promise<Outcome | null> {
    return withScope(s, async ({ exe, ws, home, version }) => {
      const file = join(home, "proposal.json");
      await d.fs.writeFile(file, typeof text === "function" ? text(version) : text, { mode: 0o600 });
      return runChild(d, exe, argsFor(file, [`--project=${s.project}`, `--workspace=${ws}`]), ws, home);
    });
  }

  // The builder's refusal as the field and reason only, or null when the failure is not a refusal.
  function refusalOf(stderr: string, limit: number): string | null {
    const refusal = REFUSAL_RE.exec(stderr);
    return refusal ? sanitizeText(redactStderrLine(`Field '${refusal[1]}': ${refusal[2]}`), limit) : null;
  }

  const COPY_MAX_ENTRIES = 2000;
  const COPY_MAX_BYTES = 8 * 1024 * 1024;
  const COPY_MAX_DEPTH = 6;

  // Copies the workspace's directories and regular files into a private directory so a roadmap can be checked against
  // records that are only previewed. Hidden entries are not copied. Anything else (a link, a device) or a workspace
  // over the caps fails, so a copy is never partial. The workspace is only read.
  async function copyWorkspace(from: string, to: string): Promise<boolean> {
    let entries = 0;
    let bytes = 0;
    async function walk(dir: string, target: string, depth: number): Promise<boolean> {
      if (depth > COPY_MAX_DEPTH) return false;
      await d.fs.mkdir(target, { recursive: true, mode: 0o700 });
      for (const name of (await d.fs.readdir(dir)).sort()) {
        if (name.startsWith(".")) continue;
        if (++entries > COPY_MAX_ENTRIES) return false;
        const source = join(dir, name);
        const info = await d.fs.lstat(source);
        if (info.isDirectory()) {
          if (!(await walk(source, join(target, name), depth + 1))) return false;
        } else if (info.isFile()) {
          bytes += info.size;
          if (bytes > COPY_MAX_BYTES) return false;
          await d.fs.writeFile(join(target, name), await d.fs.readFile(source), { mode: 0o600 });
        } else {
          return false;
        }
      }
      return true;
    }
    return walk(from, to, 0);
  }

  const importFailed = { ok: false, code: "unavailable" } as const;
  const tooOld = { ok: false, code: "exporter-too-old" } as const;

  // Runs `research import --preview` on the pasted answer. The answer is written to a private file; État-major does every check.
  async function importOnce(scope: Scope, answer: string): Promise<ImportPreviewResult> {
    const file = join(scope.home, "answer.md");
    await d.fs.writeFile(file, answer, { mode: 0o600 });
    const o = await runChild(d, scope.exe, ["research", "import", file, `--workspace=${scope.ws}`, "--preview"], scope.ws, scope.home);
    if (o.kind === "ok") {
      const parsed = o.stdout && Buffer.byteLength(o.stdout) <= IMPORT_PATCH_LIMIT ? parseImportPatch(o.stdout) : null;
      return parsed ? { ok: true, patch: o.stdout, id: parsed.id, findings: [...parsed.findings] } : importFailed;
    }
    if (o.kind !== "exit" || o.status !== 2) return importFailed;
    const message = refusalOf(o.stderr, IMPORT_FIELD_ERROR_LIMIT);
    return message ? { ok: false, code: "refused", message } : importFailed;
  }

  async function previewImport(s: RunnerSettings, answer: string): Promise<ImportPreviewResult> {
    try {
      if (utf8Length(answer) > ANSWER_LIMIT) return { ok: false, code: "too-large" };
      const result = await withScope(s, (scope) => (supportsResearchImport(scope.version) ? importOnce(scope, answer) : Promise.resolve<ImportPreviewResult>(tooOld)));
      return result ?? importFailed;
    } catch {
      return importFailed;
    }
  }

  async function previewRoadmapWithImport(s: RunnerSettings, input: { answer: string; researchId: string; proposal: string }): Promise<RoadmapPreviewResult> {
    const failed = { ok: false, code: "unavailable" } as const;
    try {
      if (utf8Length(input.answer) > ANSWER_LIMIT || utf8Length(input.proposal) > PROPOSAL_LIMIT) return { ok: false, code: "too-large" };
      const result = await withScope(s, async (scope): Promise<RoadmapPreviewResult> => {
        if (!supportsResearchImport(scope.version)) return tooOld;
        const imported = await importOnce(scope, input.answer);
        if (!imported.ok) return imported.code === "refused" ? { ok: false, code: "refused", ...(imported.message ? { message: imported.message } : {}) } : imported.code === "exporter-too-old" || imported.code === "too-large" ? { ok: false, code: imported.code } : failed;
        if (imported.id !== input.researchId) return { ok: false, code: "import-changed" };
        const file = parseImportPatch(imported.patch)!.file;
        const copy = join(scope.home, "workspace");
        if (!(await copyWorkspace(scope.ws, copy))) return { ok: false, code: "workspace-too-large" };
        await d.fs.mkdir(join(copy, "research"), { recursive: true, mode: 0o700 });
        await d.fs.writeFile(join(copy, file.path), file.content, { mode: 0o600 });
        const proposal = join(scope.home, "proposal.json");
        await d.fs.writeFile(proposal, withProposalSchema(input.proposal, scope.version), { mode: 0o600 });
        const o = await runChild(d, scope.exe, ["research", "roadmap-preview", proposal, `--project=${s.project}`, `--workspace=${copy}`], scope.ws, scope.home);
        if (o.kind === "ok") return o.stdout && Buffer.byteLength(o.stdout) <= ROADMAP_PATCH_LIMIT ? { ok: true, patch: o.stdout, importPatch: imported.patch } : failed;
        if (o.kind !== "exit" || o.status !== 2) return failed;
        if (/^etat-major(?: research)?: error: argument \w+: invalid choice: '(?:research|roadmap-preview)'/m.test(o.stderr)) return { ok: false, code: "unsupported" };
        const message = refusalOf(o.stderr, FIELD_ERROR_LIMIT);
        return message ? { ok: false, code: "refused", message } : failed;
      });
      return result ?? failed;
    } catch {
      return failed;
    }
  }

  // The outcome of a human-step command: the patch, a stale record, a refusal (field and reason only) or unavailable.
  function humanStep(o: Outcome, limit = PATCH_LIMIT): HumanStepResult {
    if (o.kind === "ok") return o.stdout && Buffer.byteLength(o.stdout) <= limit ? { ok: true, patch: o.stdout } : { ok: false, code: "unavailable" };
    if (o.kind !== "exit") return { ok: false, code: "unavailable" };
    if (o.status === 1 && /^error: (?:[^\n]*: field 'base': )?stale\b/m.test(o.stderr)) return { ok: false, code: "stale" };
    if (o.status !== 2) return { ok: false, code: "unavailable" };
    const message = refusalOf(o.stderr, REFUSED_MESSAGE_LIMIT);
    return message ? { ok: false, code: "refused", message } : { ok: false, code: "refused" };
  }

  async function proposeResearchReview(s: RunnerSettings, input: ResearchReviewInput): Promise<HumanStepResult> {
    const failed = { ok: false, code: "unavailable" } as const;
    try {
      const result = await withScope(s, async (scope): Promise<HumanStepResult> => {
        if (!supportsResearchReview(scope.version)) return { ok: false, code: "exporter-too-old" };
        const read = await runChild(d, scope.exe, ["research", "review", "revision", input.research, `--workspace=${scope.ws}`], scope.ws, scope.home);
        if (read.kind !== "ok") return read.kind === "exit" && read.status === 2 ? humanStep(read) : failed;
        const base = /^([0-9a-f]{16})\n?$/.exec(read.stdout)?.[1];
        if (!base) return failed;
        const file = join(scope.home, "proposal.json");
        const { research, reviewer, reviewed_on, findings } = input;
        await d.fs.writeFile(file, JSON.stringify({ schema: "etat-major/research-review-proposal@1", research, base, reviewer, reviewed_on, findings }), { mode: 0o600 });
        return humanStep(await runChild(d, scope.exe, ["research", "review", "propose", file, `--workspace=${scope.ws}`], scope.ws, scope.home));
      });
      return result ?? failed;
    } catch {
      return failed;
    }
  }

  async function proposeDecision(s: RunnerSettings, input: DecisionInput): Promise<HumanStepResult> {
    const failed = { ok: false, code: "unavailable" } as const;
    try {
      const result = await withScope(s, async (scope): Promise<HumanStepResult> => {
        if (!supportsResearchReview(scope.version)) return { ok: false, code: "exporter-too-old" };
        const file = join(scope.home, "proposal.json");
        const { question, chosen, rationale, alternatives, evidence } = input;
        await d.fs.writeFile(file, JSON.stringify({ schema: "etat-major/decision-proposal@1", question, chosen, rationale, alternatives, evidence }), { mode: 0o600 });
        return humanStep(await runChild(d, scope.exe, ["decision", "propose", file, `--workspace=${scope.ws}`], scope.ws, scope.home));
      });
      return result ?? failed;
    } catch {
      return failed;
    }
  }

  // The parser's own words, not a version number: a development build has the command before its version changes.
  const NO_ADVICE = /^etat-major(?: advice)?: error: argument \w+: invalid choice: '(?:advice|prompt|check|decide)'/m;

  async function advice(s: RunnerSettings, feature: string, body: object | undefined, argsFor: (file: string) => readonly string[]): Promise<HumanStepResult> {
    const failed = { ok: false, code: "unavailable" } as const;
    try {
      if (!s.project || !feature.startsWith(`${s.project}/`)) return failed;
      const o = await withScope(s, async ({ exe, ws, home }) => {
        const file = join(home, "advice.json");
        if (body) await d.fs.writeFile(file, JSON.stringify(body), { mode: 0o600 });
        return runChild(d, exe, [...argsFor(file), `--workspace=${ws}`], ws, home);
      });
      if (!o) return failed;
      if (o.kind === "exit" && o.status === 2 && NO_ADVICE.test(o.stderr)) return tooOld;
      return humanStep(o, body && "answer" in body && "decided_name" in body ? ADVICE_PATCH_LIMIT : 2 * PROJECT_BRIEF_LIMIT);
    } catch {
      return failed;
    }
  }

  async function advicePrompt(s: RunnerSettings, feature: string, round?: AdviceRound): Promise<AdvicePromptStep> {
    const body = round && { schema: "etat-major/advice-round@1", ...round };
    const result = await advice(s, feature, body, (file) => ["advice", "prompt", `feature:${feature}`, "--format=json", ...(round ? [`--round=${file}`] : [])]);
    if (!result.ok) return result;
    const failed = { ok: false, code: "unavailable" } as const;
    try {
      const raw = JSON.parse(result.patch) as Record<string, unknown>;
      if (raw.schema !== "etat-major/advice-prompt@1" || raw.feature !== `feature:${feature}` || typeof raw.prompt !== "string") return failed;
      const parsed = AdvicePrompt.safeParse({ base: raw.base, round: raw.round, findings: raw.findings, prompt: showUnseen(raw.prompt).text });
      return parsed.success && parsed.data.round === (round ? 2 : 1) ? { ok: true, value: parsed.data } : failed;
    } catch {
      return failed;
    }
  }

  async function adviceCheck(s: RunnerSettings, feature: string, round: AdviceRound): Promise<AdviceCheckResult> {
    const result = await advice(s, feature, { schema: "etat-major/advice-round@1", ...round }, (file) => ["advice", "check", `feature:${feature}`, `--round=${file}`]);
    if (!result.ok) return result;
    return result.patch.trim() === "ok" ? { ok: true } : { ok: false, code: "unavailable" };
  }

  const adviceDecide = (s: RunnerSettings, decision: AdviceDecision) =>
    advice(s, decision.feature, { schema: "etat-major/advice-decision@1", ...decision, feature: `feature:${decision.feature}` }, (file) => ["advice", "decide", file]);

  let packRunning = false;

  async function taskContext(s: RunnerSettings, task: string): Promise<ContextPackResult> {
    const failed = { ok: false, code: "unavailable" } as const;
    if (packRunning) return { ok: false, code: "busy" };
    packRunning = true;
    try {
      if (!s.project || !task.startsWith(`${s.project}/`)) return failed;
      const inputs = await inputFlags(s, PLANNING.inputs);
      if (!inputs) return { ok: false, code: "input-invalid" };
      const o = await withScope(s, ({ exe, ws, home }) => runChild(d, exe, ["task", "context", `task:${task}`, `--workspace=${ws}`, ...inputs], ws, home));
      if (!o || o.kind === "spawn") return failed;
      if (o.kind === "timeout") return { ok: false, code: "timeout" };
      if (o.kind === "toolarge") return { ok: false, code: "too-large" };
      if (o.kind === "ok") {
        const pack = showUnseen(o.stdout);
        if (utf8Length(pack.text) > PACK_LIMIT) return { ok: false, code: "too-large" };
        return ContextPackText.safeParse(pack.text).success ? { ok: true, ...pack, preparedAt: d.now().toISOString() } : failed;
      }
      if (o.status !== 2) return failed;
      // The argument parser's own words, not a version number: a development build has the command before its version changes.
      if (/^etat-major(?: task)?: error: argument \w+: invalid choice: '(?:task|context)'/m.test(o.stderr)) return { ok: false, code: "unsupported" };
      const message = refusalOf(o.stderr, PACK_MESSAGE_LIMIT);
      return { ok: false, code: "refused", ...(message ? { message } : {}) };
    } catch {
      return failed;
    } finally {
      packRunning = false;
    }
  }

  async function propose(s: RunnerSettings, command: "milestone" | "record", body: Readonly<Record<string, unknown>>): Promise<ProposalResult> {
    const failed = { ok: false, code: "failed" } as const;
    try {
      const o = await runOnProposal(s, JSON.stringify(body), (file, scope) => [command, "propose", file, ...scope]);
      if (!o) return failed;
      if (o.kind === "ok") return o.stdout ? { ok: true, patch: o.stdout } : failed;
      if (o.kind !== "exit") return failed;
      // Exit 1 is only ever the stale refusal. Exit 2 is bad input, or an exporter without the command.
      if (o.status === 1 && /^error: (?:[^\n]*: field 'base': )?stale\b/m.test(o.stderr)) return { ok: false, code: "stale" };
      if (o.status === 2 && /^etat-major(?: [a-z]+)?: error: argument \w+: invalid choice: '(?:milestone|record)'/m.test(o.stderr)) return { ok: false, code: "unsupported" };
      if (o.status === 2) return { ok: false, code: "invalid" };
      return failed;
    } catch {
      return failed;
    }
  }

  async function previewRoadmap(s: RunnerSettings, proposal: string): Promise<RoadmapPreviewResult> {
    const failed = { ok: false, code: "unavailable" } as const;
    try {
      if (Buffer.byteLength(proposal) > PROPOSAL_LIMIT) return { ok: false, code: "too-large" };
      const o = await runOnProposal(s, (version) => withProposalSchema(proposal, version), (file, scope) => ["research", "roadmap-preview", file, ...scope]);
      if (!o) return failed;
      if (o.kind === "ok") return o.stdout && Buffer.byteLength(o.stdout) <= ROADMAP_PATCH_LIMIT ? { ok: true, patch: o.stdout } : failed;
      if (o.kind !== "exit" || o.status !== 2) return failed;
      if (/^etat-major(?: research)?: error: argument \w+: invalid choice: '(?:research|roadmap-preview)'/m.test(o.stderr)) return { ok: false, code: "unsupported" };
      const refusal = REFUSAL_RE.exec(o.stderr);
      if (!refusal) return failed;
      return { ok: false, code: "refused", message: sanitizeText(redactStderrLine(`Field '${refusal[1]}': ${refusal[2]}`), FIELD_ERROR_LIMIT) };
    } catch {
      return failed;
    }
  }

  const proposeMilestone = (s: RunnerSettings, p: MilestoneProposal) =>
    propose(s, "milestone", { schema: "etat-major/milestone-proposal@1", milestone: p.milestone, base: p.base, set: p.set });
  const proposeRecord = (s: RunnerSettings, p: RecordProposal) =>
    propose(s, "record", { schema: "etat-major/record-proposal@1", kind: p.kind, record: p.record, base: p.base, set: p.set });

  return {
    advicePrompt,
    adviceCheck,
    adviceDecide,
    proposeResearchReview,
    proposeDecision,
    proposeMilestone,
    proposeRecord,
    previewRoadmap,
    previewImport,
    previewRoadmapWithImport,
    taskContext,
    exportPlanning: (s) => run(PLANNING, s),
    exportDiscover: (s) => run(DISCOVER, s),
    generateProjectBrief: async (s, kind = DEFAULT_BRIEF_KIND) => {
      const brief = BRIEFS.get(kind);
      return brief ? run(projectBriefView(kind, brief.title), s) : fail("EXPORT_FAILED");
    },
  };
}
