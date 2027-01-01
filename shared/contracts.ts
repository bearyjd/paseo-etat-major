import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { DiscoverPayload } from "./discover-schema.ts";
import { ErrorCode, ExeReason } from "./errors.ts";
import { PlanningPayload } from "./planning-schema.ts";
import { ProjectBriefKind, ProjectBriefText } from "./project-brief.ts";
import { FollowedEdit, FollowedNumber } from "./proposal-follow.ts";
import { GitHubRepository, ReviewPullState, WorkspaceState } from "./review-contract.ts";
import { ScopedId } from "./roadmap-schema.ts";
import { ArchitectureEvidence } from "./understand-schema.ts";

export const status = defineRpc({
  name: "etat-major.status.get",
  input: z.object({}),
  output: z.object({
    version: z.string(),
    configured: z.boolean(),
    // Code of the most recent export attempt; null after a success or before any attempt.
    lastError: ErrorCode.nullable(),
    // Present only when lastError is EXE_INVALID and the reason is known.
    lastErrorReason: ExeReason.optional(),
  }),
});

// One UI state per result: data with the time it was exported, or exactly one error code.
const exportResult = <T extends z.ZodType>(data: T) =>
  z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), data, exportedAt: z.string(), version: z.string() }),
    z.object({ ok: z.literal(false), code: ErrorCode, reason: ExeReason.optional() }),
  ]);

export const PlanningResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: PlanningPayload, exportedAt: z.string(), version: z.string(), architectureEvidence: ArchitectureEvidence.optional() }),
  z.object({ ok: z.literal(false), code: ErrorCode, reason: ExeReason.optional() }),
]);
export const DiscoverResult = exportResult(DiscoverPayload);

// Serves the cached export; runs the exporter only when nothing is cached for the current settings.
export const planningGet = defineRpc({ name: "etat-major.planning.get", input: z.object({}), output: PlanningResult });

// The only call that re-runs the exporter over an existing cache entry.
export const planningRefresh = defineRpc({ name: "etat-major.planning.refresh", input: z.object({}), output: PlanningResult });

// Re-reads the records without replacing the cached export and counts how many differ from it. Not ok when it cannot tell.
export const planningChanges = defineRpc({
  name: "etat-major.planning.changes",
  input: z.object({}),
  output: z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), changed: z.number().int().min(0) }), z.object({ ok: z.literal(false) })]),
});

// The Discover view (research and decisions): same cache and refresh rules as planning.
export const discoverGet = defineRpc({ name: "etat-major.discover.get", input: z.object({}), output: DiscoverResult });

export const discoverRefresh = defineRpc({ name: "etat-major.discover.refresh", input: z.object({}), output: DiscoverResult });

// Always an export started after this call, never the cached one, and it replaces the cached one. For a check just before
// something is prepared or published, where the refresh window would hide a change made in the last seconds.
export const discoverCheck = defineRpc({ name: "etat-major.discover.check", input: z.object({}), output: DiscoverResult });

// Explicit manual handoff, separate from the Discover export. No kind means the competitor and roadmap brief.
export const projectBriefGenerate = defineRpc({
  name: "etat-major.research-brief.generate",
  input: z.object({ revision: z.string().min(1).max(256), kind: ProjectBriefKind.optional() }).strict(),
  output: exportResult(ProjectBriefText),
});

// Most proposal PR states one call reports, and so the most GitHub checks it makes.
export const PROPOSAL_CHECK_LIMIT = 10;

// Read-only: the pull requests this plugin opened that are still waiting on a human, to merge them or to pull a merged
// one into the workspace. Each entry is only what the
// "Needs you" list needs: which kind of record, its id, the PR number and a state. No path, URL, token, reviewer,
// reason or proposal text. The client builds the PR address itself, as the existing "View review PR" does.
// workspace is set on a merged entry only, and never "in": a change that has arrived is not listed.
const pullOf = { number: z.number().int().positive(), state: ReviewPullState, workspace: WorkspaceState.exclude(["in"]).optional() };
export const PendingProposal = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["review", "milestone"]), subject: ScopedId, ...pullOf }).strict(),
  FollowedNumber.extend(pullOf).strict(),
  FollowedEdit.extend(pullOf).strict(),
]);
export type PendingProposal = z.infer<typeof PendingProposal>;

export const ProposalsResult = z.discriminatedUnion("kind", [
  // GitHub is not set up on this host: nothing was read and nothing was asked of GitHub.
  z.object({ kind: z.literal("not-configured") }).strict(),
  // The host can publish, but not for this project, so links it saved before cannot be checked.
  z.object({ kind: z.literal("no-destination") }).strict(),
  // The links or the planning export could not be read.
  z.object({ kind: z.literal("unavailable") }).strict(),
  // Draft, open or unavailable proposals, and merged ones the workspace is not known to have, newest first. complete is false when more links were left unchecked.
  // repository is present only when an entry has no screen of its own that shows its pull request, so its row opens it.
  z.object({
    kind: z.literal("ok"), proposals: z.array(PendingProposal).max(PROPOSAL_CHECK_LIMIT), complete: z.boolean(), repository: GitHubRepository.optional(),
  }).strict(),
]);
export type ProposalsResult = z.infer<typeof ProposalsResult>;

export const proposalsPending = defineRpc({ name: "etat-major.proposals.pending", input: z.object({}).strict(), output: ProposalsResult });
