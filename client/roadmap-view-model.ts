import type { RoadmapPayload } from "../shared/roadmap-schema.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { findOne, localId } from "./links.ts";
import { acceptance, recordedText } from "./trace-view-model.ts";
import type { TaskState } from "../shared/planning-schema.ts";
import type { PlanningVm } from "./view-model.ts";

const ref = (value: string) => sanitizeText(value, CAPS.ref);
const title = (value: string) => sanitizeText(value, CAPS.title);
const prose = (value: string) => sanitizeText(value, CAPS.prose, { allowNewline: true });
const PROOF_TEXT = { commit: "a commit", pr: "a merged pull request", check: "a passing check", release: "a release", acceptance: "human acceptance" } as const;
const MAX_MILESTONE_TASKS = 100;
// Authored ids are free text, so one can be empty once cleaned.
const shownId = (value: string) => ref(value).trim() || "(no id)";

export function buildRoadmapVm(roadmap: RoadmapPayload, planning: Pick<PlanningVm, "lanes" | "features">) {
  const tasks = planning.lanes.flatMap((lane) => lane.tasks.map((task) => ({ task, lane: lane.label, state: lane.state })));
  const taskDetails = (id: string) => findOne(roadmap.task_details, (row) => row.id, id);
  const featureDetails = (id: string) => findOne(roadmap.feature_details, (row) => row.id, id);
  const taskRow = (id: string) => {
    const found = findOne(tasks, (row) => row.task.linkId, id);
    const details = taskDetails(id);
    const row = found.kind === "one" ? found.row : null;
    return {
      id: ref(id),
      linkId: row ? localId(id) : null,
      title: row?.task.title ?? ref(id),
      lane: row?.lane ?? "Task not uniquely available",
      state: (row?.state ?? null) as TaskState | null,
      evidence: row ? recordedText(row.task) : null,
      acceptance: row ? acceptance(row.task) : null,
      checklist: details.kind === "one" ? details.row.acceptance.map(prose) : null,
      blockers: details.kind === "one" ? details.row.blockers.map(({ id: blockerId, status }) => ({ id: ref(blockerId), status })) : null,
      explicitlyBlocked: details.kind === "one" && details.row.explicitly_blocked,
      // Raw values for an edit proposal. Only offered when the exporter sent a revision and the task has one detail row.
      edit: details.kind === "one" && details.row.revision && details.row.depends_on
        ? { id, acceptance: [...details.row.acceptance], dependsOn: [...details.row.depends_on] } : null,
    };
  };
  const exportIncomplete = !roadmap.complete || Object.values(roadmap.omitted).some((count) => count > 0);
  const milestones = roadmap.milestones.map((milestone) => {
    const taskIds = new Set(milestone.task_ids);
    const features = milestone.feature_ids.map((id) => {
      const found = findOne(planning.features, (feature) => feature.linkId, id);
      const details = featureDetails(id);
      if (found.kind === "one") {
        for (const task of found.row.tasks) if (task.linkId !== null) taskIds.add(task.linkId);
      }
      // A title that is missing, empty or only repeats the id is not shown beside the id.
      const named = found.kind === "one" && found.row.title.trim() !== "" && found.row.title !== ref(id) ? found.row.title : null;
      return {
        id: ref(id),
        // The same id and title head the feature card and its item rows, so a reader can match them.
        name: named === null ? ref(id) : `${ref(id)} · ${named}`,
        spokenName: named === null ? ref(id) : `${ref(id)}, ${named}`,
        title: found.kind === "one" ? found.row.title : null,
        items: details.kind === "one" ? details.row.acceptance.map((item) => ({ id: shownId(item.id), text: prose(item.text) })) : null,
        edit: details.kind === "one" && details.row.revision ? { id, acceptance: details.row.acceptance.map(({ id: itemId, text }) => ({ id: itemId, text })) } : null,
      };
    });
    return {
      id: ref(milestone.id),
      title: title(milestone.title),
      horizon: milestone.horizon,
      outcome: prose(milestone.outcome),
      targetDate: milestone.target_date,
      features,
      // Edits go through État-major, which needs the milestone revision to refuse a stale base.
      canEdit: milestone.revision !== undefined,
      checkpointRows: milestone.checkpoints.map(({ id, title, proof }) => ({ id, title, proof })),
      // A proven checkpoint lists its recorded proof refs as plain text. No count or percentage of progress is derived.
      checkpointCards: milestone.checkpoints.map((c) => {
        const state = c.state === "proven" ? "proof recorded" : "unverified";
        const text = `${title(c.title)}. ${c.state === "proven" ? `Proof: ${c.proofs.map(ref).join(", ")}` : `Needs ${PROOF_TEXT[c.proof]}`}.`;
        return { id: shownId(c.id), proof: c.proof, state, text };
      }),
      // The items and checkpoints are listed for a person to compare. No link between them is recorded, so none is derived.
      comparisonIncomplete: exportIncomplete || features.some((feature) => feature.items === null),
      unverifiedCheckpoints: milestone.checkpoints.filter((c) => c.state !== "proven").length,
      tasks: [...taskIds].slice(0, MAX_MILESTONE_TASKS).map(taskRow),
      truncated: taskIds.size > MAX_MILESTONE_TASKS,
    };
  });
  return {
    complete: !exportIncomplete && milestones.every((row) => !row.truncated),
    milestones,
  };
}

export type RoadmapVm = ReturnType<typeof buildRoadmapVm>;
