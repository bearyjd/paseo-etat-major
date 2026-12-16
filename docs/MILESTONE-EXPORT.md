# Milestone data for Planning

The Now / Next / Later view reads milestone horizons, linked work, and unresolved dependencies from the optional `roadmap` object introduced in État-major v0.3.0. [Exporter release](https://github.com/bearyjd/etat-major/releases/tag/v0.3.0) · [CLI JSON contract](https://github.com/bearyjd/etat-major/blob/v0.3.0/docs/contracts/planning-roadmap.md)

The current deployment guide says to use exporter `v0.5.1` or newer for the read-only views (Planning, Discover, Milestones and the project research brief). Exporter `v0.6.0` or newer adds the milestone `revision` and `milestone propose`, which stale-checked milestone moves and edits need. See the project research workflow for how draft milestone proposals can become workspace records after Git review. [Deployment guide](../README.md#deployment-host) · [Research brief workflow](../README.md#project-research-brief)

## Payload

Existing exports can omit the object. An empty milestone list represents an empty roadmap when the exporter confirms it has a complete view of the project.

| Field | Content and source |
| --- | --- |
| `milestones` | Stable project-scoped ID, title, `now` / `next` / `later` horizon, outcome, and optional target date. Read these from the validated milestone records. |
| `milestones[].checkpoints` | Optional. Up to 20 authored steps, each with an `id`, a `title`, a `proof` kind (`commit`, `pr`, `check`, `release` or `acceptance`) a `state` (`unverified` or `proven`) and `proofs`, the recorded proof refs (at most 20, each at most 128 characters), which are empty unless the checkpoint is proven. Older exporters omit the field (no checkpoints) or `proofs` (read as empty), and send only `unverified`. A `proven` checkpoint without refs, or an `unverified` one with refs, fails validation like any other malformed value. The plugin shows a proven checkpoint as its recorded refs in plain text and never as a percentage or count of progress; the refs are untrusted text. When a milestone proposal replaces the checkpoint list, only `id`, `title` and `proof` are sent: État-major derives state and proofs from recorded evidence, so a kept id keeps its proof. An unknown `proof` kind makes the milestone data fail validation. |
| `milestones[].task_ids` and `feature_ids` | Project-scoped IDs taken from task milestone assignments and feature milestone references. Use the same IDs as the existing Planning rows. A task can appear directly and through a feature. Show it once per milestone. |
| `task_details` | A bounded list keyed by task ID. Include authored acceptance items and the unresolved dependency IDs that explain the derived lane. Preserve whether each referenced dependency is open, missing, or unavailable in the snapshot. Use the same project-scoped dependency resolution as upstream board derivation. |
| `feature_details` | A bounded list keyed by feature ID. Include authored acceptance item IDs and text, with item state `unverified` in the current schema. Task acceptance and feature-level acceptance remain separate from an individual checklist item. |
| `task_details[].revision`, `task_details[].depends_on`, `feature_details[].revision` | Optional. Digests of the task and feature records, sent back as `base` to `record propose`, and each task's declared dependencies (scoped IDs). Older exporters omit them. |
| `milestones[].revision` | Optional 16-character digest of the milestone record. The plugin sends it back as `base` to `milestone propose`; a changed record is refused as stale. Older exporters omit it. |
| `complete` and `omitted` | An explicit coverage indicator and omission counts for capped lists. Signal unknown coverage when loading or validation leaves the milestone graph incomplete. |

Keep the existing task `state` and `evidence` authoritative for the plugin's task display. Preserve an authored blocked state when there is no dependency to name. The RPC `exportedAt` shows when the export ran.

## Producer and consumer checks

- Use the existing validated workspace and progress calculation as the producer. Export only the configured project and omit raw workspace paths. Keep ordering deterministic and bound strings and collections within the runner's 4 MiB response limit.
- Record one synthetic export with all three horizons, a named unresolved dependency, an explicitly blocked task, a missing reference, a merged task awaiting acceptance, and omitted data. Validate that fixture with the upstream schema and plugin parser.
- The view shows **Milestone data unavailable** when the roadmap field is missing, a shape error when it fails validation, and a distinct empty state when a complete snapshot contains no milestones. Planning and Discover remain usable with older exporters.
- Display stale or partial data as such. A missing dependency or an unverified acceptance item must stay visible and must not produce a completed milestone.

The client reuses the existing Planning refresh and task detail navigation. [Plugin exporter map](CODEMAPS/exporter.md)
