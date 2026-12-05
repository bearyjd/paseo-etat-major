# Milestone data for Planning

**Proposed upstream contract.** The Now / Next / Later view needs the milestone horizon, linked work, and unresolved dependencies from État-major. The current `etat-major/planning@1` export includes task lanes, evidence, and feature-to-task references. It omits milestone records, task and feature membership, dependency links, and the authored acceptance checklist. The plugin can keep these in one bounded Planning snapshot if the exporter supplies them. [Current Planning payload](https://github.com/bearyjd/etat-major/blob/main/src/etat_major/planning_view.py) · [CLI JSON contract](https://github.com/bearyjd/etat-major/blob/main/docs/contracts/cli-json.md#export-planning---json)

## Proposed payload

Add an optional `roadmap` object to `planning@1` and update the upstream JSON Schema in the same change. Existing exports omit the object. A present object with no milestones can represent an empty roadmap, provided the exporter confirms it has a complete view of the project.

| Field | Content and source |
| --- | --- |
| `milestones` | Stable project-scoped ID, title, `now` / `next` / `later` horizon, outcome, and optional target date. Read these from the validated milestone records. |
| `milestones[].task_ids` and `feature_ids` | Project-scoped IDs taken from task milestone assignments and feature milestone references. Use the same IDs as the existing Planning rows. A task can appear directly and through a feature. Show it once per milestone. |
| `task_details` | A bounded list keyed by task ID. Include authored acceptance items and the unresolved dependency IDs that explain the derived lane. Preserve whether each referenced dependency is open, missing, or unavailable in the snapshot. Use the same project-scoped dependency resolution as upstream board derivation. |
| `feature_details` | A bounded list keyed by feature ID. Include authored acceptance item IDs and text, with any state the exporter can establish for that individual item. Task acceptance and feature-level acceptance remain separate from an individual checklist item. |
| `complete` and `omitted` | An explicit coverage indicator and omission counts for capped lists. Signal unknown coverage when loading or validation leaves the milestone graph incomplete. |

Keep the existing task `state` and `evidence` authoritative for the plugin's task display. Preserve an authored blocked state when there is no dependency to name. Source timestamps can be a follow-up when the exporter has a documented capture timestamp. The RPC `exportedAt` shows when the export ran.

## Producer and consumer checks

- Use the existing validated workspace and progress calculation as the producer. Export only the configured project and omit raw workspace paths. Keep ordering deterministic and bound strings and collections within the runner's 4 MiB response limit.
- Record one synthetic export with all three horizons, a named unresolved dependency, an explicitly blocked task, a missing reference, a merged task awaiting acceptance, and omitted data. Validate that fixture with the upstream schema and plugin parser.
- Older exporters should keep Planning and Discover usable. Show **Milestone data unavailable** when the roadmap field is missing and a distinct empty state when a complete snapshot contains no milestones.
- Display stale or partial data as such. A missing dependency or an unverified acceptance item must stay visible and must not produce a completed milestone.

Review the additive export with the upstream État-major project before wiring the view. The client can reuse the existing Planning refresh and task detail navigation. [Plugin exporter map](CODEMAPS/exporter.md)
