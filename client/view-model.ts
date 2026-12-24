import type { ErrorCode, ExeReason } from "../shared/errors.ts";
import { buildArchitectureMapper, type ArchitectureRow } from "./architecture-view-model.ts";
import type { ArchitectureEvidence } from "../shared/understand-schema.ts";
import { localId } from "./links.ts";
import { reviewChangesVm, type ReviewChangesVm } from "./review-changes-model.ts";
import { buildRoadmapVm, type RoadmapVm } from "./roadmap-view-model.ts";
import { TASK_STATES, UNKNOWN_STATE, type PlanningPayload, type TaskState } from "../shared/planning-schema.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";

// Pure mapping from the validated planning payload to view rows. Every payload string goes
// through sanitizeText here, so the screen only ever renders already-clean plain text.

export const STALE_AFTER_MS = 15 * 60_000;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const EVIDENCE_KEYS = ["generated", "committed", "tested", "reviewed", "merged", "shipped", "accepted"] as const;
export type EvidenceKey = (typeof EVIDENCE_KEYS)[number];

const LANE_LABELS: Record<TaskState, string> = {
  draft: "Draft",
  ready: "Ready",
  "in-progress": "In progress",
  review: "Review",
  done: "Done",
  blocked: "Blocked",
  unknown: "Unrecognised",
};

export interface EvidenceRow {
  readonly key: EvidenceKey;
  readonly label: string;
  readonly unverified: boolean;
  readonly refs: readonly string[];
}
export interface TaskRow {
  // Unique per task and never rendered: displayed ids can collide after sanitizing.
  readonly key: string;
  readonly id: string;
  // Never rendered unchecked: the validated id used to join exports, or null.
  readonly linkId: string | null;
  readonly title: string;
  readonly evidence: readonly EvidenceRow[];
  readonly unverifiedCount: number;
  // What the export says changed since the acceptance; null when none is recorded.
  readonly changes: ReviewChangesVm | null;
}
export interface LaneVm {
  readonly state: TaskState;
  readonly label: string;
  readonly count: number;
  readonly tasks: readonly TaskRow[];
  readonly emptyLine: string;
}
export interface IssueRow {
  readonly severity: string;
  readonly message: string;
  readonly path: string;
  readonly field: string | null;
  readonly blocking: boolean;
}
export interface RecordRef {
  readonly id: string;
  readonly linkId: string | null;
}
export interface FeatureRow {
  readonly id: string;
  readonly linkId: string | null;
  readonly tasks: readonly RecordRef[];
  readonly title: string;
  readonly status: string;
  readonly state: string;
  readonly outcome: string | null;
  readonly architecture: readonly ArchitectureRow[];
  readonly changes: ReviewChangesVm | null;
}
export interface PlanningVm {
  readonly project: string;
  readonly version: string;
  readonly exportedAt: string;
  readonly exportedAtText: string;
  readonly stale: { readonly sentence: string; readonly hint: string } | null;
  readonly issues: { readonly heading: string; readonly rows: readonly IssueRow[] } | null;
  readonly lanes: readonly LaneVm[];
  readonly sources: readonly { label: string; status: string }[];
  readonly features: readonly FeatureRow[];
  readonly roadmap?: RoadmapVm | null | undefined;
  readonly taskCount: number;
  readonly issueCount: number;
}

const title = (s: string): string => sanitizeText(s, CAPS.title);
const ref = (s: string): string => sanitizeText(s, CAPS.ref);
const prose = (s: string): string => sanitizeText(s, CAPS.prose);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function ageText(ageMs: number): string {
  if (ageMs < MIN) return "just now";
  if (ageMs < HOUR) return `${Math.floor(ageMs / MIN)} min ago`;
  if (ageMs < DAY) return `${Math.floor(ageMs / HOUR)} h ago`;
  return `${Math.floor(ageMs / DAY)} d ago`;
}

export function freshness(exportedAt: string, nowMs: number): Pick<PlanningVm, "exportedAtText" | "stale"> {
  const at = Date.parse(exportedAt);
  if (!Number.isFinite(at)) {
    return {
      exportedAtText: "unknown",
      stale: { sentence: "Export time unknown, so freshness cannot be checked.", hint: "Tap Refresh to export again." },
    };
  }
  const age = Math.max(0, nowMs - at); // a future time (clock skew) counts as just now
  const exportedAtText = ageText(age);
  const stale =
    age > STALE_AFTER_MS
      ? { sentence: `Possibly stale: exported ${exportedAtText}.`, hint: "Tap Refresh to export again." }
      : null;
  return { exportedAtText, stale };
}

function evidenceRows(evidence: PlanningPayload["tasks"][number]["evidence"]): EvidenceRow[] {
  return EVIDENCE_KEYS.map((key) => {
    const v = evidence[key];
    const refs = v === "unverified" ? [] : v.map(ref);
    return { key, label: key[0]!.toUpperCase() + key.slice(1), unverified: refs.length === 0, refs };
  });
}

function lanes(tasks: PlanningPayload["tasks"]): LaneVm[] {
  const order: readonly TaskState[] = [...TASK_STATES, UNKNOWN_STATE];
  const keyed = tasks.map((t, i) => ({ t, key: `${i}:${ref(t.id)}` }));
  return order
    .map((state): LaneVm => {
      const rows = keyed
        .filter(({ t }) => t.state === state)
        .map(({ t, key }): TaskRow => {
          const evidence = evidenceRows(t.evidence);
          return { key, id: ref(t.id), linkId: localId(t.id), title: title(t.title), evidence, unverifiedCount: evidence.filter((e) => e.unverified).length,
            changes: reviewChangesVm(t.review_changes, evidence.some((e) => e.key === "accepted" && !e.unverified), "acceptance") };
        });
      const noun = state === UNKNOWN_STATE ? "unrecognised" : LANE_LABELS[state].toLowerCase().replace(" ", "-");
      return { state, label: LANE_LABELS[state], count: rows.length, tasks: rows, emptyLine: `No ${noun} tasks.` };
    })
    .filter((l) => l.state !== UNKNOWN_STATE || l.count > 0);
}

function issues(list: PlanningPayload["issues"]): PlanningVm["issues"] {
  if (list.length === 0) return null;
  const rows = list
    .map((i): IssueRow => ({
      severity: title(i.severity),
      message: prose(i.message),
      path: ref(i.path),
      field: i.field === null ? null : title(i.field),
      blocking: i.blocking,
    }))
    .sort((a, b) => Number(b.blocking) - Number(a.blocking)); // stable: blocking first, order kept otherwise
  return { heading: `${plural(rows.length, "issue")} in the workspace`, rows };
}

export interface PlanningInput {
  readonly architectureEvidence?: ArchitectureEvidence | undefined;
  readonly data: PlanningPayload;
  readonly exportedAt: string;
  readonly version: string;
}

export function buildPlanningVm(input: PlanningInput, now: () => number = Date.now): PlanningVm {
  const { data } = input;
  const architectureRow = buildArchitectureMapper(data, input.architectureEvidence);
  const planning: PlanningVm = {
    project: title(data.project),
    version: title(input.version),
    exportedAt: input.exportedAt,
    ...freshness(input.exportedAt, now()),
    issues: issues(data.issues),
    lanes: lanes(data.tasks),
    sources: data.sources.map((s) => ({ label: title(s.label), status: title(s.status) })),
    features: data.features.map((f) => ({
      id: ref(f.id),
      linkId: localId(f.id),
      tasks: f.tasks.map((t) => ({ id: ref(t), linkId: localId(t) })),
      title: title(f.title),
      status: title(f.status),
      state: title(f.state),
      outcome: f.outcome === null ? null : sanitizeText(f.outcome, CAPS.prose, { allowNewline: true }),
      architecture: f.architecture.map(architectureRow),
      // État-major gives these two states only to a feature a person accepted.
      changes: reviewChangesVm(f.review_changes, f.state === "verified" || f.state === "released", "acceptance"),
    })),
    taskCount: data.tasks.length,
    issueCount: data.issues.length,
  };
  return data.roadmap ? { ...planning, roadmap: buildRoadmapVm(data.roadmap, planning) }
    : data.roadmap === null ? { ...planning, roadmap: null } : planning;
}

// Sidebar summary: nothing until data exists, then a short visible text and a spoken label.
// needYou is the number of "Needs you" rows that come from the Planning export alone (planningNeedCount).
// When it is above zero the short text says so in place of the task count; otherwise nothing changes.
export function footerSummary(vm: PlanningVm | null, needYou = 0): { short: string; label: string } | null {
  if (vm === null) return null;
  const count = (state: TaskState): number => vm.lanes.find((l) => l.state === state)?.count ?? 0;
  const issueText = vm.issueCount === 0 ? "no issues" : plural(vm.issueCount, "issue");
  const need = Number.isSafeInteger(needYou) && needYou > 0 ? needYou : 0;
  return {
    short: need > 0 ? `${need} need you` : plural(vm.taskCount, "task"),
    label: `État-major: ${need > 0 ? `${need} need you, ` : ""}${plural(vm.taskCount, "task")}, ${count("blocked")} blocked, ${count("ready")} ready, ${issueText}`,
  };
}

// Who can fix a problem. "settings": a field on the plugin Settings screen can (the card offers Open Settings).
// "host": only someone with a shell on the host can (the hint opens with HOST_FIX and there is no Settings button).
// "none": it clears by itself.
export type Fix = "settings" | "host" | "none";
export const HOST_FIX = "This is fixed on the host.";
// template: fixed lines for the person to copy into their own terminal. Only the permission reasons have any.
type View = { readonly sentence: string; readonly hint: string; readonly fix: Fix; readonly template?: readonly string[] };
const settings = (sentence: string, hint: string): View => ({ sentence, hint, fix: "settings" });
const host = (sentence: string, hint: string): View => ({ sentence, hint: `${HOST_FIX} ${hint}`, fix: "host" });
const withTemplate = (v: View): View => ({ ...v, template: PERMISSION_FIX_TEMPLATE });

const ERROR_VIEWS: Record<ErrorCode, View> = {
  NOT_CONFIGURED: settings("État-major is not set up yet.", "Open Settings and set the executable, workspace and project."),
  EXE_INVALID: settings("The configured executable cannot be used.", "Set an absolute path to etat-major in Settings. If the path is right, the file itself is fixed on the host: it must be a regular file that only its owner can write, in a directory others cannot write to. Install it with its dependencies together, for example in a venv (user-site packages are not loaded)."),
  VERSION_UNSUPPORTED: host("This etat-major version is not supported.", "Run etat-major --version there and install a version in the range this plugin supports in a venv (user-site packages are not loaded), then tap Try again."),
  DISCOVER_UNSUPPORTED: host("This etat-major version has no Discover export.", "Update etat-major to a version that has export discover (check it with etat-major --version), then tap Try again."),
  WORKSPACE_INVALID: settings("The workspace folder cannot be read.", "Set an absolute path to an existing workspace directory in Settings. If the path is right, the workspace is fixed on the host: run git pull in it there."),
  INPUT_INVALID: settings("A recorded input cannot be used.", "In Settings, set absolute paths to readable JSON files of at most 4 MiB in Pull requests file, Releases file or Understand recording, and to a readable folder in Repository folder, or clear the field."),
  TIMEOUT: host("The export took too long and was stopped.", "Check the workspace size there, then tap Try again."),
  OUTPUT_TOO_LARGE: host("The export was larger than this plugin accepts.", "Reduce the project size or run the export by hand to inspect it."),
  EXPORT_FAILED: host("The export did not finish.", "Run etat-major export planning --json by hand there to see the error, then tap Try again."),
  BAD_JSON: settings("The export was not valid JSON.", "In Settings, check that the executable is etat-major and not a wrapper that prints extra text."),
  SCHEMA_MISMATCH: host("The export has an unexpected shape.", "Update the plugin or etat-major so their planning schema versions match (check etat-major --version)."),
  BUSY: { sentence: "Another export is already running.", hint: "Wait a moment, then tap Try again.", fix: "none" },
};

// The only fix text that is ever a command. Constants with a placeholder: the person fills in their own folder, so
// no path, user name or id from this system ever enters it. Only permission-removing and read-only commands.
export const PERMISSION_FIX_TEMPLATE: readonly string[] = [
  "chmod -R go-w <the folder that holds your etat-major install>",
  "find <that folder> -perm /022 -not -type l",
];

// One closed map from every refusal reason to its sentence and hint. Fixed text only: it never names a path, user or id.
// Record<ExeReason, ...> makes a missing reason a compile error; tests/exe-fix-hint.test.ts checks it at run time too.
export const EXE_REASON_VIEWS: Record<ExeReason, View> = {
  BAD_PATH: settings("The executable path is not a clean absolute path.", "In Settings, set a full path that starts with / and has no .. parts, at most 4096 characters."),
  WRONG_NAME: settings("The configured file is not named etat-major.", "In Settings, point at the file called etat-major itself, not a wrapper script or another program."),
  NOT_FILE_OR_MISSING: settings("The executable is missing or is not a regular file.", "In Settings, check that the path exists and is a file, not a directory, then tap Try again. If it was never installed, that is fixed on the host."),
  WRONG_OWNER: host("The executable is owned by another user.", "It must be owned by the user the Paseo daemon runs as. Install the exporter as the user that runs the Paseo daemon, then tap Try again."),
  OWNER_UNKNOWN: host("The plugin could not tell which user the Paseo daemon runs as.", "The executable cannot be checked without that, so it is not used. Install the exporter as the user that runs the Paseo daemon, on a platform that reports its user, then tap Try again."),
  FILE_WRITABLE: withTemplate(host("The executable can be written by other users.", "Remove group and world write permission from the install folder with the first command below, run in your own terminal as the daemon user, then tap Try again. Next time, create the environment under umask 022 so new files are not group writable.")),
  UNTRUSTED_DIRECTORY: withTemplate(host("A parent directory of the executable is writable by others or owned by another user.", "Install etat-major where every parent directory is owned by the daemon user or root and others cannot write to it. The second command below lists what others can write in the install folder; the first removes that permission. Run them in your own terminal, then tap Try again.")),
  INSIDE_WORKSPACE: host("The executable is inside the workspace folder.", "Anyone who edits the project can change files in the workspace. Install etat-major outside it, then tap Try again."),
  WILL_NOT_START: host("The executable passed the checks but did not start.", "Run etat-major --version there as the daemon user. Its interpreter or dependencies may be missing: user-site packages are not loaded, so install them with it, for example in a venv."),
};

// A reason this plugin does not know (for example from a newer host) shows the general state.
export const errorView = (code: ErrorCode, reason?: string): ErrorView =>
  code === "EXE_INVALID" && reason !== undefined && Object.prototype.hasOwnProperty.call(EXE_REASON_VIEWS, reason) ? EXE_REASON_VIEWS[reason as ExeReason] : ERROR_VIEWS[code];

// Shown when the call to the plugin host itself fails (not an export error code).
export const LOAD_ERROR_VIEW: View = host("Could not reach the plugin host.", "Check that the plugin is running on the host, then tap Try again.");

export type ErrorView = View;
export type Loaded<T = PlanningVm> =
  | { readonly kind: "loading" }
  | { readonly kind: "vm"; readonly vm: T; readonly refreshError?: ErrorView }
  | { readonly kind: "error"; readonly view: ErrorView; readonly code: ErrorCode | null };

// A failed "Try again" must not wipe a board that was valid and on screen: keep it and carry
// the error as a banner. Without data yet, or on a plain load, the error replaces the view.
export function settleLoad<T = PlanningVm>(prev: Loaded<T>, next: Loaded<T>, force: boolean): Loaded<T> {
  if (force && prev.kind === "vm" && next.kind === "error") return { kind: "vm", vm: prev.vm, refreshError: next.view };
  return next;
}

// The label of a page's one reload button. It reads "Refresh"; while the page shows an error card
// (a failed load, or a failed refresh that kept the last export) it reads "Try again", the words
// every error hint uses. "waiting" names the other export it is waiting for.
export function refreshLabel(running: boolean, waiting: string | null, error: boolean): string {
  if (running) return error ? "Trying again" : "Refreshing";
  return waiting ?? (error ? "Try again" : "Refresh");
}
