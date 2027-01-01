import type { PluginServerContext } from "@getpaseo/plugin/server";
import { PROPOSAL_CHECK_LIMIT, discoverCheck, discoverGet, discoverRefresh, planningChanges, planningGet, planningRefresh, projectBriefGenerate, proposalsPending, status, type PendingProposal, type ProposalsResult } from "../shared/contracts.ts";
import { decisionCreateDraft, decisionPrepare, researchReviewCreateDraft, researchReviewPrepare, type DecisionInput, type ProposalDraftResult, type ResearchReviewInput, type ProposalPatchResult } from "../shared/discover-proposal-contract.ts";
import { adviceCheck, adviceCreateDraft, advicePrepare, advicePrompt, type AdviceCheckResult, type AdviceDecision, type AdviceDecisionResult, type AdvicePromptResult } from "../shared/advice-contract.ts";
import { parseAdvicePatch } from "./advice.ts";
import { parseDecisionPatch, prepareResearchReviewChange } from "./discover-proposals.ts";
import { taskContextPack, type ContextPackResult } from "../shared/context-pack-contract.ts";
import type { ErrorCode, ExeReason } from "../shared/errors.ts";
import { DEFAULT_BRIEF_KIND } from "../shared/project-brief.ts";
import { VERSION } from "../shared/version.ts";
import { ReviewPullState, reviewCreateDraft, reviewDetails, reviewPrepare, reviewPrepareEditor, reviewStatus, type DraftResult, type EditorResult, type ReviewInput, type ReviewResult, type ReviewStatus, type TaskReviewDetails } from "../shared/review-contract.ts";
import { milestoneCreateDraft, milestonePrepareEditor, milestonePrepareMove, milestoneStatus, type MilestoneDraftResult, type MilestoneEditorResult, type MilestoneMoveInput, type MilestoneMoveResult, type MilestoneStatus } from "../shared/milestone-contract.ts";
import { prepareMilestoneMovePatch, prepareMilestoneProposalPatch } from "./milestone-patch.ts";
import { recordCreateDraft, recordPrepareChange, type RecordChangeInput, type RecordChangeResult, type RecordDraftResult } from "../shared/record-contract.ts";
import { prepareRecordDraftChange } from "./record-change.ts";
import { changedRecordFields, patchCreatesOnly, patchTouchesOnly } from "./record-patch.ts";
import type { FollowedProposal } from "../shared/proposal-follow.ts";
import { roadmapPreview, type RoadmapPreviewResult } from "../shared/roadmap-preview-contract.ts";
import { researchCreateDraft, researchImportPreview, type ImportPreviewResult, type ResearchDraftResult } from "../shared/research-import-contract.ts";
import { projectDestination, readGitHubConfig, readGitHubPublishing, type GitHubConfig, type ProjectDestination } from "./github-config.ts";
import { createGitHubAdviceDraft, createGitHubDecisionDraft, createGitHubDraft, createGitHubMilestoneDraft, createGitHubRecordDraft, createGitHubResearchDraft, createGitHubResearchReviewDraft, draftDigest, newFilesDigest, researchDigest, getGitHubMilestoneStatus, getGitHubProposalStatus, getGitHubReviewStatus, prepareGitHubEditor, type RecordDraftSubject } from "./github-review.ts";
import { createMilestoneLinkStore, createProposalLinkStore, createReviewLinkStore } from "./review-links.ts";
import { parseImportPatch, parseNewFiles, type NewFile } from "./import-patch.ts";
import { countChangedRecords } from "./planning-changes.ts";
import { prepareReviewPatch } from "./review-patch.ts";
import { readResearchSource, readTaskReviewDetails } from "./task-source.ts";
import type { ExportFailure, ExportResult, Runner } from "./runner.ts";
import { SETTINGS_ID, SETTINGS_VERSION, SettingsSchema } from "./settings.ts";
import { createWorkspaceCheck, type MergedProposal } from "./workspace-check.ts";
import { readUnderstandRecording } from "./understand-recording.ts";
import { listProjects } from "./projects.ts";
import { projectsList, type ProjectList } from "../shared/projects-contract.ts";
import { publishingStatus, type PublishingStatus } from "../shared/publishing-contract.ts";

// Wires settings and RPCs. Registers no hooks, providers or tools.
// The caches live in this closure and are cleared by the returned cleanup function.
// Minimum gap between forced exports of one view: faster refreshes serve the cached entry instead.
export const MIN_REFRESH_MS = 5000;
// A proposal PR state is reused this long; an unavailable one only briefly, so a failure is not asked again at once.
export const PROPOSAL_TTL_MS = 5 * 60_000;
export const PROPOSAL_FAILED_TTL_MS = 30_000;

type Values = { executable?: string | undefined; workspace?: string | undefined; project?: string | undefined; prs?: string | undefined; releases?: string | undefined; repository?: string | undefined; understand?: string | undefined } & ProjectDestination;
type Configured = Values & { executable: string; workspace: string; project: string };

// Identifies the configured values as a whole; null when settings are incomplete.
const keyOf = (v: Values | undefined): string | null => (!v?.executable || !v.workspace || !v.project ? null : [v.executable, v.workspace, v.project, v.prs ?? "", v.releases ?? "", v.repository ?? "", v.understand ?? ""].join("\0"));

interface GitHubReview {
  // Takes the settings of the project that is asking, so no call can publish without naming its project's destination.
  readConfig: (values: ProjectDestination) => Promise<GitHubConfig | undefined>;
  readPublishing?: (values: ProjectDestination) => Promise<PublishingStatus>;
  createDraft: typeof createGitHubDraft;
  createMilestoneDraft?: typeof createGitHubMilestoneDraft;
  createRecordDraft?: typeof createGitHubRecordDraft;
  createResearchDraft?: typeof createGitHubResearchDraft;
  createResearchReviewDraft?: typeof createGitHubResearchReviewDraft;
  createDecisionDraft?: typeof createGitHubDecisionDraft;
  createAdviceDraft?: typeof createGitHubAdviceDraft;
  getMilestoneStatus?: typeof getGitHubMilestoneStatus;
  milestoneLinks?: ReturnType<typeof createMilestoneLinkStore>;
  getStatus?: typeof getGitHubReviewStatus;
  prepareEditor?: typeof prepareGitHubEditor;
  links?: ReturnType<typeof createReviewLinkStore>;
  getProposalStatus?: typeof getGitHubProposalStatus;
  proposalLinks?: ReturnType<typeof createProposalLinkStore>;
  checkWorkspace?: ReturnType<typeof createWorkspaceCheck>;
}

export function createPlugin(
  server: PluginServerContext, runner: Runner, now: () => number = Date.now,
  github: GitHubReview = { readConfig: (v) => readGitHubConfig(v), readPublishing: (v) => readGitHubPublishing(v), createDraft: createGitHubDraft },
): () => void {
  const settings = server.registerSettings({ id: SETTINGS_ID, scope: "host", version: SETTINGS_VERSION, schema: SettingsSchema });
  const reviewLinks = github.links ?? createReviewLinkStore();
  const milestoneLinks = github.milestoneLinks ?? createMilestoneLinkStore();
  const proposalLinks = github.proposalLinks ?? createProposalLinkStore();
  const checkWorkspace = github.checkWorkspace ?? createWorkspaceCheck();
  let lastError: ErrorCode | null = null;
  let lastErrorReason: ExeReason | undefined;
  let latestKey: string | null = null;
  let closed = false;
  // Exports still running, by the project they read. One exporter runs at a time, so after a switch
  // an export refused as busy by the project left behind waits for it and is asked again.
  const exporting = new Map<Promise<unknown>, string>();
  const projectOf = (v: Configured) => `${v.workspace}\0${v.project}`;
  async function afterSwitch<R extends ExportResult<unknown>>(v: Configured, run: () => Promise<R | ExportFailure>): Promise<R | ExportFailure> {
    const first = await run();
    const others = [...exporting].filter(([, project]) => project !== projectOf(v)).map(([running]) => running);
    if (first.ok || first.code !== "BUSY" || others.length === 0) return first;
    await Promise.allSettled(others);
    return run();
  }
  async function tracked<T>(v: Configured, running: Promise<T>): Promise<T> {
    exporting.set(running, projectOf(v));
    try {
      return await running;
    } finally {
      exporting.delete(running);
    }
  }

  // One cached export per view. cacheKey names the settings that view's output depends on.
  function cachedView<R extends ExportResult<unknown>>(cacheKey: (v: Configured) => string, run: (v: Configured) => Promise<R>) {
    // Single entry: a settings change replaces it, so going A -> B -> A re-exports A.
    let cache: { readonly key: string; readonly result: R | ExportFailure } | null = null;
    let lastForcedAt = -Infinity;

    // "cached" serves what is there, "refresh" re-runs outside the window, "check" always re-runs.
    async function resolve(v: Configured, mode: "cached" | "refresh" | "check"): Promise<R | ExportFailure> {
      // The runner joins equal exports, so an export already running, which may have read the records before this call, is waited out.
      if (mode === "check") await Promise.allSettled([...exporting.keys()]);
      if (closed) return { ok: false, code: "EXPORT_FAILED" };
      const key = cacheKey(v);
      if (cache && cache.key === key && (mode === "cached" || (mode === "refresh" && now() - lastForcedAt < MIN_REFRESH_MS))) return cache.result;
      const startedAt = now();
      const result = await afterSwitch<R>(v, () => tracked(v, run(v).catch((): ExportFailure => ({ ok: false, code: "EXPORT_FAILED" }))));
      // BUSY ran nothing: it neither starts the refresh window nor replaces the cached export.
      const busy = !result.ok && result.code === "BUSY";
      if (mode !== "cached" && !busy) lastForcedAt = startedAt;
      // A result that finishes after cleanup must not repopulate the cache.
      if (!closed && !busy) cache = { key, result };
      return result;
    }

    async function load(mode: "cached" | "refresh" | "check"): Promise<R | ExportFailure> {
      const state = await settings.read();
      const v = state.status === "ready" ? state.values : undefined;
      const settingsKey = keyOf(v);
      latestKey = settingsKey;
      const result: R | ExportFailure = settingsKey === null ? { ok: false, code: "NOT_CONFIGURED" } : await resolve(v as Configured, mode);
      // A late result for settings that have since changed must not overwrite the status.
      if (settingsKey === latestKey) {
        lastError = result.ok ? null : result.code;
        lastErrorReason = result.ok || result.code !== "EXE_INVALID" ? undefined : result.reason;
      }
      return result;
    }

    // Runs the exporter without touching the cache, so the board on screen stays the export the reviewer is reading.
    async function peek(): Promise<{ readonly before: Extract<R, { ok: true }>; readonly after: Extract<R, { ok: true }> } | null> {
      const state = await settings.read();
      const v = state.status === "ready" ? state.values : undefined;
      const key = keyOf(v);
      if (closed || key === null || !cache || cache.key !== cacheKey(v as Configured) || !cache.result.ok) return null;
      const before = cache.result as Extract<R, { ok: true }>;
      const after = await tracked(v as Configured, run(v as Configured).catch((): ExportFailure => ({ ok: false, code: "EXPORT_FAILED" })));
      return after.ok ? { before, after: after as Extract<R, { ok: true }> } : null;
    }

    // The cached export for these settings, if there is one. Never runs the exporter.
    function cachedFor(v: Configured): Extract<R, { ok: true }> | null {
      return cache && cache.key === cacheKey(v) && cache.result.ok ? cache.result as Extract<R, { ok: true }> : null;
    }

    return { load, peek, cachedFor, clear: () => void (cache = null) };
  }

  const planning = cachedView(
    (v) => keyOf(v)!,
    async (v) => {
      const result = await runner.exportPlanning({ executable: v.executable, workspace: v.workspace, project: v.project, prs: v.prs, releases: v.releases, repository: v.repository });
      if (!result.ok || !v.understand) return result;
      return { ...result, architectureEvidence: await readUnderstandRecording(v.understand, v.project) };
    },
  );
  // The Discover export takes no recorded inputs, so changing them keeps its cache.
  const discover = cachedView(
    (v) => [v.executable, v.workspace, v.project].join("\0"),
    (v) => runner.exportDiscover({ executable: v.executable, workspace: v.workspace, project: v.project }),
  );

  // Proposal PR states, in memory only. Entries expire; a merged PR is remembered until the plugin stops.
  // Settled means nothing is left to do: merged and in the workspace. A closed PR can be reopened on GitHub, so it is
  // kept apart with the time it was last seen closed, and checked again when that is old and a check is left over.
  const proposalStates = new Map<string, { readonly at: number; readonly state: ReviewPullState }>();
  const proposalMerged = new Set<string>();
  const proposalSettled = new Set<string>();
  const proposalClosed = new Map<string, number>();
  // A check already on its way is shared, so two calls at once still ask GitHub once per PR.
  const proposalChecks = new Map<string, Promise<ReviewPullState>>();

  // A pull request that was just published is open again, whatever was seen before.
  function forgetStates(kind: string, subject: string, number: number) {
    proposalStates.clear();
    const end = ["", kind, subject, number].join("\0");
    for (const key of proposalClosed.keys()) if (key.endsWith(end)) proposalClosed.delete(key);
  }

  // Saves the link of a pull request that was just published, so the "Needs you" list can follow it. The project is the one
  // the proposal was made for. False when it could not be saved: the pull request exists and the person is told.
  async function follow(config: GitHubConfig, project: string, draft: { readonly number: number; readonly head: string }, change: FollowedProposal) {
    const remembered = await proposalLinks.save(config, { number: draft.number, head: draft.head, proposal: { project, change } });
    forgetStates(change.kind, change.subject, draft.number);
    return { ok: true, number: draft.number, remembered } as const;
  }

  server.handle(status, async () => {
    const state = await settings.read();
    const v = state.status === "ready" ? state.values : undefined;
    return { version: VERSION, configured: Boolean(v?.executable && v.workspace && v.project), lastError, ...(lastErrorReason ? { lastErrorReason } : {}) };
  });
  // Paseo's project folders are read here, so the app never names a folder for the daemon to open.
  server.handle(projectsList, async (_input, { paseo }): Promise<ProjectList> => {
    const state = await settings.read();
    if (closed || state.status !== "ready") return { ok: false };
    const folders = await paseo.projects.list().then(
      (r) => r.projects.map((p) => ({ rootPath: p.projectRootPath, name: p.projectCustomName || p.projectDisplayName })),
      () => null,
    );
    return { ok: true, choices: await listProjects(folders ?? [], state.values), paseoUnavailable: folders === null };
  });
  server.handle(planningGet, () => planning.load("cached"));
  server.handle(planningChanges, async () => {
    const pair = await planning.peek();
    const changed = pair && countChangedRecords(pair.before.data.roadmap, pair.after.data.roadmap);
    return typeof changed === "number" ? { ok: true, changed } as const : { ok: false } as const;
  });
  let refreshed: unknown = null;
  server.handle(planningRefresh, async () => {
    const result = await planning.load("refresh");
    // A person refreshes after a pull, which can also bring research and decisions, so the next Discover load reads them
    // again. A refresh answered from the cache ran nothing and drops nothing.
    if (result.ok && result !== refreshed) discover.clear();
    refreshed = result;
    return result;
  });
  server.handle(discoverGet, () => discover.load("cached"));
  server.handle(discoverRefresh, () => discover.load("refresh"));
  server.handle(discoverCheck, () => discover.load("check"));
  server.handle(projectBriefGenerate, async ({ revision, kind }) => {
    const before = await settings.read();
    const v = before.status === "ready" ? before.values : undefined;
    const key = keyOf(v);
    if (!v || key === null) return { ok: false, code: "NOT_CONFIGURED" } as const;
    if (closed) return { ok: false, code: "EXPORT_FAILED" } as const;
    if (before.revision !== revision) return { ok: false, code: "BUSY" } as const;
    const result = await runner.generateProjectBrief(v, kind ?? DEFAULT_BRIEF_KIND);
    const after = await settings.read();
    if (closed || after.status !== "ready" || after.revision !== before.revision || keyOf(after.values) !== key) {
      return { ok: false, code: "BUSY" } as const;
    }
    return result;
  });
  // One task's context pack for a person to copy. Read-only and never cached; a pack made for other settings is dropped.
  server.handle(taskContextPack, async ({ task, revision }): Promise<ContextPackResult> => {
    const asked = await withSettings(revision, (v) => runner.taskContext(v, task));
    return asked.ok ? asked.value : asked;
  });
  // A patch of new records from a pasted proposal. Shown and copied only: nothing is written or published here.
  // With a pasted research answer the roadmap is checked against a private copy that already holds that research, and
  // both patches are returned, so `research:<id>#fN` links resolve. A publishing offer is added only when it is configured.
  server.handle(roadmapPreview, async ({ proposal, revision, importAnswer, researchId }): Promise<RoadmapPreviewResult> => {
    const before = await settings.read();
    const v = before.status === "ready" ? before.values : undefined;
    if (closed || !v || keyOf(v) === null) return { ok: false, code: "unavailable" };
    if (before.revision !== revision) return { ok: false, code: "settings-changed" };
    if (importAnswer !== undefined && researchId !== undefined) {
      const found = await combinedPreview(v as Configured, { answer: importAnswer, researchId, proposal });
      const after = await settings.read();
      if (closed || after.status !== "ready" || after.revision !== before.revision) return { ok: false, code: "settings-changed" };
      if (!found.ok) return found.result;
      const config = await github.readConfig(v);
      return {
        ok: true, patch: found.patch, importPatch: found.importPatch,
        ...(config ? { draft: { repository: config.repository, digest: researchDigest(config, v.workspace!, found.files), files: found.files.length } } : {}),
      };
    }
    const result = await runner.previewRoadmap(v, proposal);
    const after = await settings.read();
    if (closed || after.status !== "ready" || after.revision !== before.revision) return { ok: false, code: "settings-changed" };
    return !result.ok || patchCreatesOnly(result.patch, v.project!) ? result : { ok: false, code: "unavailable" };
  });

  // Runs the combined preview and checks what comes back: exactly one new research file with the previewed id, and only new
  // records of the configured project in the roadmap patch. Anything else is dropped, not shown.
  async function combinedPreview(v: Configured, input: { answer: string; researchId: string; proposal: string }): Promise<
    { ok: true; patch: string; importPatch: string; files: readonly NewFile[] } | { ok: false; result: Extract<RoadmapPreviewResult, { ok: false }> }
  > {
    const unavailable = { ok: false, result: { ok: false, code: "unavailable" } } as const;
    const result = await runner.previewRoadmapWithImport(v, input);
    if (!result.ok) return { ok: false, result };
    const files = result.importPatch === undefined ? null : parseNewFiles(result.importPatch + result.patch);
    if (!files || result.importPatch === undefined || parseImportPatch(result.importPatch)?.id !== input.researchId || !patchCreatesOnly(result.patch, v.project)) return unavailable;
    return { ok: true, patch: result.patch, importPatch: result.importPatch, files };
  }

  // The patch that would record a pasted research answer as unreviewed findings. Shown and copied only.
  server.handle(researchImportPreview, async ({ answer, revision }): Promise<ImportPreviewResult> => {
    const before = await settings.read();
    const v = before.status === "ready" ? before.values : undefined;
    if (closed || !v || keyOf(v) === null) return { ok: false, code: "unavailable" };
    if (before.revision !== revision) return { ok: false, code: "settings-changed" };
    const result = await runner.previewImport(v, answer);
    const after = await settings.read();
    if (closed || after.status !== "ready" || after.revision !== before.revision) return { ok: false, code: "settings-changed" };
    if (!result.ok) return result;
    return parseImportPatch(result.patch)?.id === result.id ? result : { ok: false, code: "unavailable" };
  });

  // Publishes the previewed import and roadmap patches together as one draft pull request. The preview is made again and
  // must give the digest the person saw, so a changed workspace, answer or destination publishes nothing.
  server.handle(researchCreateDraft, async ({ answer, proposal, researchId, revision, digest }): Promise<ResearchDraftResult> => {
    const before = await settings.read();
    const v = before.status === "ready" ? before.values : undefined;
    if (closed || !v || keyOf(v) === null) return { ok: false, code: "unavailable" };
    if (before.revision !== revision) return { ok: false, code: "changed" };
    if (!(await publishes())) return { ok: false, code: "unavailable" };
    const found = await combinedPreview(v as Configured, { answer, researchId, proposal });
    const after = await settings.read();
    if (closed || after.status !== "ready" || after.revision !== before.revision) return { ok: false, code: "changed" };
    const config = await github.readConfig(v);
    if (!config) return { ok: false, code: "unavailable" };
    if (!found.ok || researchDigest(config, v.workspace!, found.files) !== digest) return { ok: false, code: "changed" };
    const draft = await (github.createResearchDraft ?? createGitHubResearchDraft)(config, found.files, researchId);
    if (draft.ok) return follow(config, v.project!, draft, { kind: "brainstorm", subject: researchId });
    return { ok: false, code: draft.code === "base-changed" || draft.code === "pr-closed" ? draft.code : "github-failed" };
  });

  // A person's source review or proposed Decision, prepared by État-major and checked here. Each call reads the settings,
  // refuses a changed settings revision, asks for the patch and checks that the settings are still the same afterwards.
  async function withSettings<T>(revision: string, ask: (v: Configured) => Promise<T>): Promise<{ readonly ok: true; readonly value: T; readonly values: Configured; readonly workspace: string; readonly project: string } | { readonly ok: false; readonly code: "unavailable" | "settings-changed" }> {
    const before = await settings.read();
    const v = before.status === "ready" ? before.values : undefined;
    if (closed || !v || keyOf(v) === null) return { ok: false, code: "unavailable" };
    if (before.revision !== revision) return { ok: false, code: "settings-changed" };
    const value = await ask(v as Configured);
    const after = await settings.read();
    if (closed || after.status !== "ready" || after.revision !== before.revision) return { ok: false, code: "settings-changed" };
    return { ok: true, value, values: v as Configured, workspace: v.workspace!, project: v.project! };
  }

  // The checked change for one review: the patch, and the file change a draft pull request would carry.
  async function reviewProposal(revision: string, review: ResearchReviewInput) {
    const asked = await withSettings(revision, async (v) => {
      // The record must be in the workspace before anything is asked of État-major.
      if (!(await readResearchSource(v.workspace, review.research))) return { ok: false, code: "unavailable" } as const;
      const result = await runner.proposeResearchReview(v, review);
      if (!result.ok) return result;
      const change = await prepareResearchReviewChange(v.workspace, review, result.patch);
      return change ? { ok: true, change } as const : { ok: false, code: "unavailable" } as const;
    });
    return asked.ok ? { ...asked.value, values: asked.values, workspace: asked.workspace, project: asked.project } : asked;
  }

  async function decisionProposal(revision: string, decision: DecisionInput) {
    const asked = await withSettings(revision, async (v) => {
      const result = await runner.proposeDecision(v, decision);
      if (!result.ok) return result;
      const parsed = parseDecisionPatch(result.patch, decision);
      return parsed ? { ok: true, patch: result.patch, files: [parsed.file], id: parsed.id } as const : { ok: false, code: "unavailable" } as const;
    });
    return asked.ok ? { ...asked.value, values: asked.values, workspace: asked.workspace, project: asked.project } : asked;
  }

  // Only the code and, for a refusal, État-major's field message cross to the client.
  const failure = (result: { readonly ok: false; readonly code: string; readonly message?: string }): ProposalPatchResult =>
    ({ ok: false, code: result.code, ...(result.message === undefined ? {} : { message: result.message }) }) as ProposalPatchResult;

  // Nothing is asked of État-major for a draft the current project cannot publish. The destination itself is always read
  // again from the settings that gave the change.
  async function publishes(): Promise<boolean> {
    const state = await settings.read();
    return state.status === "ready" && (await github.readConfig(state.values)) !== undefined;
  }

  server.handle(researchReviewPrepare, async ({ review, revision }): Promise<ProposalPatchResult> => {
    const result = await reviewProposal(revision, review);
    if (!result.ok) return failure(result);
    const config = await github.readConfig(result.values);
    return { ok: true, patch: result.change.patch, ...(config ? { draft: { repository: config.repository, digest: draftDigest(config, result.workspace, result.change) } } : {}) };
  });

  server.handle(researchReviewCreateDraft, async ({ review, revision, digest }): Promise<ProposalDraftResult> => {
    if (!(await publishes())) return { ok: false, code: "unavailable" };
    const result = await reviewProposal(revision, review);
    if (!result.ok) return { ok: false, code: "changed" };
    const config = await github.readConfig(result.values);
    if (!config) return { ok: false, code: "unavailable" };
    if (draftDigest(config, result.workspace, result.change) !== digest) return { ok: false, code: "changed" };
    const draft = await (github.createResearchReviewDraft ?? createGitHubResearchReviewDraft)(config, review.research, result.change);
    return draft.ok ? follow(config, result.project, draft, { kind: "source-review", subject: review.research })
      : { ok: false, code: draft.code === "base-changed" || draft.code === "pr-closed" ? draft.code : "github-failed" };
  });

  server.handle(decisionPrepare, async ({ decision, revision }): Promise<ProposalPatchResult> => {
    const result = await decisionProposal(revision, decision);
    if (!result.ok) return failure(result);
    const config = await github.readConfig(result.values);
    return { ok: true, patch: result.patch, ...(config ? { draft: { repository: config.repository, digest: newFilesDigest("decision", config, result.workspace, result.files) } } : {}) };
  });

  server.handle(decisionCreateDraft, async ({ decision, revision, digest }): Promise<ProposalDraftResult> => {
    if (!(await publishes())) return { ok: false, code: "unavailable" };
    const result = await decisionProposal(revision, decision);
    if (!result.ok) return { ok: false, code: "changed" };
    const config = await github.readConfig(result.values);
    if (!config) return { ok: false, code: "unavailable" };
    if (newFilesDigest("decision", config, result.workspace, result.files) !== digest) return { ok: false, code: "changed" };
    const draft = await (github.createDecisionDraft ?? createGitHubDecisionDraft)(config, result.files, result.id);
    return draft.ok ? follow(config, result.project, draft, { kind: "decision", subject: result.id })
      : { ok: false, code: draft.code === "base-changed" || draft.code === "pr-closed" ? draft.code : "github-failed" };
  });

  server.handle(advicePrompt, async ({ feature, revision, round }): Promise<AdvicePromptResult> => {
    const asked = await withSettings(revision, (v) => runner.advicePrompt(v, feature, round));
    if (!asked.ok) return asked;
    if (!asked.value.ok) return asked.value;
    const config = await github.readConfig(asked.values);
    return { ok: true, ...asked.value.value, ...(config ? { repository: config.repository } : {}) };
  });

  server.handle(adviceCheck, async ({ feature, revision, base, answer }): Promise<AdviceCheckResult> => {
    const asked = await withSettings(revision, (v) => runner.adviceCheck(v, feature, { base, answer }));
    return asked.ok ? asked.value : asked;
  });

  async function adviceProposal(revision: string, decision: AdviceDecision) {
    const asked = await withSettings(revision, async (v) => {
      const result = await runner.adviceDecide(v, decision);
      if (!result.ok) return result;
      const parsed = parseAdvicePatch(result.patch, decision);
      return parsed ? { ok: true, patch: result.patch, files: [parsed.file], id: parsed.id } as const : { ok: false, code: "unavailable" } as const;
    });
    return asked.ok ? { ...asked.value, values: asked.values, workspace: asked.workspace, project: asked.project } : asked;
  }

  server.handle(advicePrepare, async ({ decision, revision }): Promise<AdviceDecisionResult> => {
    const result = await adviceProposal(revision, decision);
    if (!result.ok) return failure(result) as AdviceDecisionResult;
    const config = await github.readConfig(result.values);
    return { ok: true, patch: result.patch, ...(config ? { draft: { repository: config.repository, digest: newFilesDigest("decision", config, result.workspace, result.files) } } : {}) };
  });

  server.handle(adviceCreateDraft, async ({ decision, revision, digest }): Promise<ProposalDraftResult> => {
    if (!(await publishes())) return { ok: false, code: "unavailable" };
    const result = await adviceProposal(revision, decision);
    if (!result.ok) return { ok: false, code: "changed" };
    const config = await github.readConfig(result.values);
    if (!config) return { ok: false, code: "unavailable" };
    if (newFilesDigest("decision", config, result.workspace, result.files) !== digest) return { ok: false, code: "changed" };
    const draft = await (github.createAdviceDraft ?? createGitHubAdviceDraft)(config, result.files, result.id);
    return draft.ok ? follow(config, result.project, draft, { kind: "decision", subject: result.id })
      : { ok: false, code: draft.code === "base-changed" || draft.code === "pr-closed" ? draft.code : "github-failed" };
  });

  async function reviewChange(input: ReviewInput) {
    const state = await settings.read();
    if (state.status !== "ready" || !state.values.workspace || !state.values.project) {
      return { ok: false, code: "unavailable" } as const;
    }
    const snapshot = await planning.load("cached");
    if (!snapshot.ok) return { ok: false, code: "unavailable" } as const;
    const matches = snapshot.data.tasks.filter((task) => task.id === input.task);
    if (snapshot.data.project !== state.values.project || matches.length !== 1 || matches[0]?.state !== "review") {
      return { ok: false, code: "not-in-review" } as const;
    }
    const change = await prepareReviewPatch(state.values.workspace, state.values.project, input, new Date(now()).toISOString().slice(0, 10));
    const current = await settings.read();
    if (closed || current.status !== "ready" || current.revision !== state.revision) return { ok: false, code: "unavailable" } as const;
    const editor = projectDestination(state.values);
    return change ? { ok: true, change, values: state.values, workspace: state.values.workspace, editor, revision: state.revision } as const
      : { ok: false, code: "task-changed" } as const;
  }

  async function milestoneChange(input: MilestoneMoveInput) {
    const state = await settings.read();
    if (state.status !== "ready" || !state.values.workspace || !state.values.project) return { ok: false, code: "unavailable" } as const;
    const snapshot = await planning.load("cached");
    if (!snapshot.ok || snapshot.data.project !== state.values.project) return { ok: false, code: "unavailable" } as const;
    const listed = snapshot.data.roadmap?.milestones.filter((row) => row.id === input.milestone) ?? [];
    if (listed.length !== 1) return { ok: false, code: "milestone-changed" } as const;
    const row = listed[0]!;
    const values = state.values;
    const local = input.milestone.slice(values.project!.length + 1);
    // An exporter that sent a revision also has the proposal command; ask it, so a changed record is refused as stale.
    const change = row.revision
      ? await prepareMilestoneProposalPatch(values.workspace!, values.project!, input, row, (set) => runner.proposeMilestone(values, { milestone: local, base: row.revision!, set }))
      : await prepareMilestoneMovePatch(values.workspace!, values.project!, input, row.horizon);
    const current = await settings.read();
    if (closed || current.status !== "ready" || current.revision !== state.revision) return { ok: false, code: "unavailable" } as const;
    const editor = projectDestination(state.values);
    if (change.kind === "patch") return { ok: true, change, values: state.values, workspace: state.values.workspace, editor, revision: state.revision } as const;
    return { ok: false, code: change.kind === "no-change" ? "no-change" : change.kind === "stale" ? "stale" : change.kind === "rejected" ? "rejected" : change.kind === "mismatch" ? "milestone-changed" : "not-prepared" } as const;
  }

  server.handle(milestonePrepareMove, async (input): Promise<MilestoneMoveResult> => {
    const result = await milestoneChange(input);
    if (!result.ok) return result;
    const config = await github.readConfig(result.values);
    return {
      ok: true, patch: result.change.patch,
      ...(config ? { draft: { repository: config.repository, digest: draftDigest(config, result.workspace, result.change) } } : {}),
      ...(result.editor ? { editor: { repository: result.editor.repository, digest: draftDigest(result.editor, result.workspace, result.change) } } : {}),
    };
  });

  // One task or feature change: État-major's patch and, when it can be rebuilt and checked, the file change a draft would carry.
  async function recordChange(input: RecordChangeInput) {
    const unavailable = { ok: false, code: "unavailable" } as const;
    const state = await settings.read();
    if (state.status !== "ready" || !state.values.workspace || !state.values.project) return unavailable;
    const values = state.values;
    const { workspace, project } = values as Configured;
    const snapshot = await planning.load("cached");
    if (!snapshot.ok || snapshot.data.project !== project) return unavailable;
    const roadmap = snapshot.data.roadmap;
    const rows = (input.kind === "task" ? roadmap?.task_details : roadmap?.feature_details)?.filter((row) => row.id === input.record) ?? [];
    const row = rows.length === 1 ? rows[0] : undefined;
    // Without a revision the exporter cannot refuse a stale base, so no change is offered.
    if (!row?.revision || (input.kind === "task" && !(row as { depends_on?: unknown }).depends_on)) return { ok: false, code: "unsupported" } as const;
    const set = changedRecordFields(input, row as never, project);
    if (!set) return { ok: false, code: "rejected" } as const;
    if (Object.keys(set).length === 0) return { ok: false, code: "no-change" } as const;
    const local = input.record.slice(project.length + 1);
    const result = await runner.proposeRecord(values, { kind: input.kind, record: local, base: row.revision, set });
    const change = result.ok ? await prepareRecordDraftChange(workspace, input.kind, project, local, set, result.patch) : undefined;
    const current = await settings.read();
    if (closed || current.status !== "ready" || current.revision !== state.revision) return unavailable;
    if (!result.ok) return { ok: false, code: result.code === "stale" ? "stale" : result.code === "invalid" ? "rejected" : result.code === "unsupported" ? "unsupported" : "unavailable" } as const;
    if (!patchTouchesOnly(result.patch, input.kind, project, local)) return unavailable;
    return { ok: true, patch: result.patch, change, values, workspace, project, fields: Object.keys(set) as RecordDraftSubject["fields"] } as const;
  }

  server.handle(recordPrepareChange, async (input): Promise<RecordChangeResult> => {
    const result = await recordChange(input);
    if (!result.ok) return result;
    const config = await github.readConfig(result.values);
    return {
      ok: true, patch: result.patch,
      ...(config && result.change ? { draft: { repository: config.repository, digest: draftDigest(config, result.workspace, result.change) } } : {}),
    };
  });

  // The patch is prepared again and must give the digest the person saw, so a changed record, edit or destination publishes nothing.
  server.handle(recordCreateDraft, async ({ change: input, digest }): Promise<RecordDraftResult> => {
    if (!(await publishes())) return { ok: false, code: "unavailable" };
    const result = await recordChange(input);
    if (!result.ok) return { ok: false, code: result.code === "unavailable" || result.code === "stale" ? result.code : "record-changed" };
    const config = await github.readConfig(result.values);
    if (!config) return { ok: false, code: "unavailable" };
    if (!result.change || draftDigest(config, result.workspace, result.change) !== digest) return { ok: false, code: "record-changed" };
    const draft = await (github.createRecordDraft ?? createGitHubRecordDraft)(config, { kind: input.kind, record: input.record, fields: result.fields }, result.change);
    return draft.ok ? follow(config, result.project, draft, { kind: input.kind, subject: input.record, fields: [...result.fields] })
      : { ok: false, code: draft.code === "base-changed" || draft.code === "pr-closed" ? draft.code : "github-failed" };
  });

  server.handle(milestonePrepareEditor, async ({ move, digest }): Promise<MilestoneEditorResult> => {
    const result = await milestoneChange(move);
    if (!result.ok) return { ok: false, code: result.code === "unavailable" ? "unavailable" : "milestone-changed" };
    if (!result.editor) return { ok: false, code: "unavailable" };
    if (draftDigest(result.editor, result.workspace, result.change) !== digest) return { ok: false, code: "milestone-changed" };
    const prepared = await (github.prepareEditor ?? prepareGitHubEditor)(result.editor, result.change);
    const current = await settings.read();
    if (closed || current.status !== "ready" || current.revision !== result.revision) return { ok: false, code: "unavailable" };
    return prepared.ok ? prepared : { ok: false, code: prepared.code === "task-changed" ? "milestone-changed" : prepared.code };
  });

  server.handle(milestoneCreateDraft, async ({ move, digest }): Promise<MilestoneDraftResult> => {
    if (!(await publishes())) return { ok: false, code: "unavailable" };
    const result = await milestoneChange(move);
    if (!result.ok) return { ok: false, code: result.code === "unavailable" ? "unavailable" : "milestone-changed" };
    const config = await github.readConfig(result.values);
    if (!config) return { ok: false, code: "unavailable" };
    if (draftDigest(config, result.workspace, result.change) !== digest) return { ok: false, code: "milestone-changed" };
    const draft = await (github.createMilestoneDraft ?? createGitHubMilestoneDraft)(config, move, result.change);
    const current = await settings.read();
    if (closed || current.status !== "ready" || current.revision !== result.revision) return { ok: false, code: "unavailable" };
    if (draft.ok) {
      const remembered = await milestoneLinks.save(config, { number: draft.number, head: draft.head, proposal: move });
      forgetStates("milestone", move.milestone, draft.number);
      return { ok: true, number: draft.number, remembered };
    }
    return { ok: false, code: draft.code === "base-changed" || draft.code === "pr-closed" ? draft.code : "github-failed" };
  });

  server.handle(milestoneStatus, async ({ milestone }): Promise<MilestoneStatus> => {
    const initial = await settings.read();
    if (initial.status !== "ready" || initial.values.project !== milestone.split("/")[0]) return { kind: "none" };
    const config = await github.readConfig(initial.values);
    if (!config) return { kind: "none" };
    try {
      const link = await milestoneLinks.latest(config, milestone);
      if (!link) return { kind: "none" };
      const snapshot = await planning.load("cached");
      if (!snapshot.ok) return { kind: "unavailable" };
      if (snapshot.data.project !== initial.values.project || (snapshot.data.roadmap?.milestones.filter((row) => row.id === milestone).length ?? 0) !== 1) {
        return { kind: "none" };
      }
      const actual = await (github.getMilestoneStatus ?? getGitHubMilestoneStatus)(config, link.number, milestone, link.head);
      const [workspace] = actual.state === "merged" ? await checkWorkspace(config, (initial.values as Configured).workspace,
        [{ kind: "milestone", subject: milestone, project: initial.values.project!, number: link.number, head: link.head }]) : [];
      const current = await settings.read();
      if (closed || current.status !== "ready" || current.revision !== initial.revision) return { kind: "unavailable" };
      return {
        kind: "linked", repository: config.repository, number: link.number, state: actual.state,
        ...(actual.sameProposal ? { proposal: link.proposal } : {}),
        ...(workspace ? { workspace } : {}),
      };
    } catch {
      return { kind: "unavailable" };
    }
  });

  server.handle(reviewPrepare, async (input): Promise<ReviewResult> => {
    const result = await reviewChange(input);
    if (!result.ok) return result;
    const { change, workspace } = result;
    const config = await github.readConfig(result.values);
    return {
      ok: true, patch: change.patch,
      ...(config ? { draft: { repository: config.repository, digest: draftDigest(config, workspace, change) } } : {}),
      ...(result.editor ? { editor: { repository: result.editor.repository, digest: draftDigest(result.editor, workspace, change) } } : {}),
    };
  });

  server.handle(reviewPrepareEditor, async ({ review, digest }): Promise<EditorResult> => {
    const result = await reviewChange(review);
    if (!result.ok) return { ok: false, code: result.code === "unavailable" ? "unavailable" : "task-changed" };
    if (!result.editor) return { ok: false, code: "unavailable" };
    if (draftDigest(result.editor, result.workspace, result.change) !== digest) return { ok: false, code: "task-changed" };
    const prepared = await (github.prepareEditor ?? prepareGitHubEditor)(result.editor, result.change);
    const current = await settings.read();
    return closed || current.status !== "ready" || current.revision !== result.revision
      ? { ok: false, code: "unavailable" } : prepared;
  });

  server.handle(reviewCreateDraft, async ({ review, digest }): Promise<DraftResult> => {
    if (!(await publishes())) return { ok: false, code: "unavailable" };
    const result = await reviewChange(review);
    if (!result.ok) return { ok: false, code: result.code === "unavailable" ? "unavailable" : "task-changed" };
    const config = await github.readConfig(result.values);
    if (!config) return { ok: false, code: "unavailable" };
    if (draftDigest(config, result.workspace, result.change) !== digest) return { ok: false, code: "task-changed" };
    const draft = await github.createDraft(config, review, result.change);
    if (!draft.ok) return draft.code === "pr-closed" ? { ok: false, code: "github-failed" } : draft;
    const remembered = await reviewLinks.save(config, { number: draft.number, head: draft.head, proposal: review });
    forgetStates("review", review.task, draft.number);
    return { ok: true, number: draft.number, remembered };
  });

  server.handle(reviewStatus, async ({ task }): Promise<ReviewStatus> => {
    const initial = await settings.read();
    if (initial.status !== "ready" || initial.values.project !== task.split("/")[0]) return { kind: "none" };
    const config = await github.readConfig(initial.values);
    if (!config) return { kind: "none" };
    try {
      const link = await reviewLinks.latest(config, task);
      if (!link) return { kind: "none" };
      const snapshot = await planning.load("cached");
      if (!snapshot.ok) return { kind: "unavailable" };
      if (snapshot.data.project !== initial.values.project || snapshot.data.tasks.filter((row) => row.id === task).length !== 1) {
        return { kind: "none" };
      }
      const actual = await (github.getStatus ?? getGitHubReviewStatus)(config, link.number, task, link.head);
      const [workspace] = actual.state === "merged" ? await checkWorkspace(config, (initial.values as Configured).workspace,
        [{ kind: "review", subject: task, project: initial.values.project!, number: link.number, head: link.head }]) : [];
      const current = await settings.read();
      if (closed || current.status !== "ready" || current.revision !== initial.revision) return { kind: "unavailable" };
      return {
        kind: "linked", repository: config.repository, number: link.number, state: actual.state,
        ...(actual.sameProposal ? { proposal: link.proposal } : {}),
        ...(workspace ? { workspace } : {}),
      };
    } catch {
      return { kind: "unavailable" };
    }
  });

  // Read-only list of the proposal PRs still waiting on a human (to merge them, or to pull a merged one into the
  // workspace), for the "Needs you" list. It reads the private link
  // store and asks GitHub about each link through the same verification as the per-task and per-milestone status
  // calls. It never runs the exporter (it reads the cached planning export only), so it cannot overlap one, and it
  // writes nothing. At most PROPOSAL_CHECK_LIMIT entries are returned and checked per call, newest first.
  server.handle(proposalsPending, async (): Promise<ProposalsResult> => {
    const initial = await settings.read();
    if (closed || initial.status !== "ready" || keyOf(initial.values) === null) return { kind: "unavailable" };
    const config = await github.readConfig(initial.values);
    if (!config) {
      const why = await github.readPublishing?.(initial.values);
      return { kind: why?.kind === "no-repository" || why?.kind === "not-listed" ? "no-destination" : "not-configured" };
    }
    const values = initial.values as Configured;
    try {
      const snapshot = planning.cachedFor(values);
      if (!snapshot || snapshot.data.project !== values.project) return { kind: "unavailable" };
      const tasks = new Map<string, number>();
      for (const row of snapshot.data.tasks) tasks.set(row.id, (tasks.get(row.id) ?? 0) + 1);
      const milestones = new Map<string, number>();
      for (const row of snapshot.data.roadmap?.milestones ?? []) milestones.set(row.id, (milestones.get(row.id) ?? 0) + 1);
      const [reviews, moves, others] = await Promise.all([reviewLinks.list(config), milestoneLinks.list(config), proposalLinks.list(config)]);
      // A review or milestone link whose record is no longer in the export, or is not unique in it, is stale and is not
      // asked about: its row would open nothing. The other rows open their pull request, so they need no record.
      const links = [
        ...reviews.filter((l) => l.proposal.task.split("/")[0] === values.project && tasks.get(l.proposal.task) === 1)
          .map((l) => ({ proposal: { kind: "review" as const, subject: l.proposal.task }, number: l.number, head: l.head })),
        ...moves.filter((l) => l.proposal.milestone.split("/")[0] === values.project && milestones.get(l.proposal.milestone) === 1)
          .map((l) => ({ proposal: { kind: "milestone" as const, subject: l.proposal.milestone }, number: l.number, head: l.head })),
        ...others.filter((l) => l.proposal.project === values.project).map((l) => ({ proposal: l.proposal.change, number: l.number, head: l.head })),
      ].sort((a, b) => b.number - a.number);
      const keyOfLink = (l: (typeof links)[number]) => [values.workspace, config.repository, config.workspacePath, l.proposal.kind, l.proposal.subject, l.number].join("\0");
      const at = now();
      const window = links.filter((l) => !proposalSettled.has(keyOfLink(l)) && !proposalClosed.has(keyOfLink(l)));
      const closedAgain = links.filter((l) => at - (proposalClosed.get(keyOfLink(l)) ?? at) >= PROPOSAL_TTL_MS);
      const picked = [...window, ...closedAgain].slice(0, PROPOSAL_CHECK_LIMIT).sort((a, b) => b.number - a.number);
      const states = await Promise.all(picked.map(async (l): Promise<ReviewPullState> => {
        const key = keyOfLink(l);
        if (proposalMerged.has(key)) return "merged";
        const hit = proposalStates.get(key);
        if (hit && at - hit.at < (hit.state === "unavailable" ? PROPOSAL_FAILED_TTL_MS : PROPOSAL_TTL_MS)) return hit.state;
        const running = proposalChecks.get(key);
        if (running) return running;
        const check = (async (): Promise<ReviewPullState> => {
          const { proposal } = l;
          const actual = proposal.kind === "review"
            ? await (github.getStatus ?? getGitHubReviewStatus)(config, l.number, proposal.subject, l.head)
            : proposal.kind === "milestone"
              ? await (github.getMilestoneStatus ?? getGitHubMilestoneStatus)(config, l.number, proposal.subject, l.head)
              : await (github.getProposalStatus ?? getGitHubProposalStatus)(config, l.number, proposal, l.head);
          // One that was closed stays closed until GitHub says otherwise, so a failed check adds no row for it.
          const state = actual.state === "unavailable" && proposalClosed.has(key) ? "closed" : actual.state;
          proposalStates.set(key, { at, state });
          if (state === "merged") proposalMerged.add(key);
          if (state === "closed") proposalClosed.set(key, at);
          else proposalClosed.delete(key);
          return state;
        })().finally(() => proposalChecks.delete(key));
        proposalChecks.set(key, check);
        return check;
      }));
      // Asked only once the merges are known, so the default branch that is read then already holds them.
      const merged = picked.filter((_, i) => states[i] === "merged");
      const places = await checkWorkspace(config, values.workspace, merged.map((l): MergedProposal => (
        { kind: l.proposal.kind, subject: l.proposal.subject, project: values.project, number: l.number, head: l.head })));
      const placeOf = new Map(merged.map((l, i) => [l, places[i]!] as const));
      const current = await settings.read();
      if (closed || current.status !== "ready" || current.revision !== initial.revision) return { kind: "unavailable" };
      const proposals: PendingProposal[] = picked.flatMap((l, i): PendingProposal[] => {
        const state = states[i]!;
        if (state === "closed") return [];
        if (state !== "merged") return [{ ...l.proposal, number: l.number, state }];
        const workspace = placeOf.get(l)!;
        if (workspace !== "in") return [{ ...l.proposal, number: l.number, state, workspace }];
        proposalSettled.add(keyOfLink(l));
        return [];
      });
      // A merged entry opens its record, not its pull request.
      const opensPull = proposals.some((p) => p.state !== "merged" && p.kind !== "review" && p.kind !== "milestone");
      return { kind: "ok", proposals, complete: window.length <= PROPOSAL_CHECK_LIMIT, ...(opensPull ? { repository: config.repository } : {}) };
    } catch {
      return { kind: "unavailable" };
    }
  });

  // Why a project does or does not publish, for Settings. It names the project's own repository and never the token.
  server.handle(publishingStatus, async (): Promise<PublishingStatus> => {
    const state = await settings.read();
    return github.readPublishing ? github.readPublishing(state.status === "ready" ? state.values : {}) : { kind: "off" };
  });

  server.handle(reviewDetails, async ({ task }): Promise<TaskReviewDetails> => {
    const state = await settings.read();
    if (state.status !== "ready" || !state.values.workspace || state.values.project !== task.split("/")[0]) {
      return { kind: "unavailable" };
    }
    const snapshot = await planning.load("cached");
    if (!snapshot.ok || snapshot.data.project !== state.values.project) return { kind: "unavailable" };
    const matches = snapshot.data.tasks.filter((row) => row.id === task);
    if (matches.length !== 1) return { kind: "unavailable" };
    const evidence = matches[0]!.evidence.accepted;
    const details = await readTaskReviewDetails(state.values.workspace, state.values.project, task,
      evidence !== "unverified" && evidence.length > 0);
    const current = await settings.read();
    if (closed || current.status !== "ready" || current.revision !== state.revision) return { kind: "unavailable" };
    return details;
  });

  return () => {
    closed = true;
    proposalStates.clear();
    proposalMerged.clear();
    proposalSettled.clear();
    proposalClosed.clear();
    planning.clear();
    discover.clear();
  };
}
