# Changelog

## 0.9.0 (2026-12-07)

- Generate, review, and copy a project-wide brief from Discover for competitor research, feature ideas, and draft milestones. Requires exporter `v0.5.1` or later within the supported range. (#38)

## 0.8.2 (2026-12-07)

- Show the configured project name in the sidebar before opening Planning. (#36)
- Keep sidebar task counts and pending task returns scoped to their project. (#36)

## 0.8.1 (2026-12-07)

- Support État-major 0.4.x and 0.5.x exporters for Planning, Discover, and Milestones. (#33)
- Clarify how to pair a published plugin tag with its supported exporter version. (#34)

## 0.8.0 (2026-12-06)

- Open a verified public GitHub task edit from a review preview and copy the full proposed file for a pull request using your browser sign-in.

## 0.7.0 (2026-12-06)

- Show authored acceptance criteria beside task review actions and display the recorded reviewer and date for accepted tasks.

## 0.6.0 (2026-12-06)

- Remember review PRs across app sessions and show their GitHub status on the originating task.

## 0.5.0 (2026-12-06)

- Optionally create a GitHub draft pull request from an explicitly confirmed task review preview.

## 0.4.0 (2026-12-06)

- Propose approval, rejection, or rework from a task in Review and preview the Git patch before submitting it for review.

## 0.3.0 (2026-12-06)

- Inspect a feature's declared code components from Planning or the task trace, with paths, summary provenance, and review status.
- Read an optional Understand recording to show recorded Floorplan and Trail revisions, ownership coverage, and missing evidence.
- Open a uniquely labelled session on the selected Paseo host and return to the originating task from the sidebar.

## 0.2.0 (2026-12-06)

- Add a Now, Next, and Later milestone view for exporters that supply the optional Planning roadmap section.
- Support État-major 0.3.x alongside 0.1.x and 0.2.x. Use État-major v0.3.0 for milestones.

## 0.1.0 (2026-12-04)

First public release. The plugin displays read-only État-major Planning and Discover views inside Paseo.

- Discover says "N issues found in research or decision records" instead of "failed to load": the count is of
  workspace issues, and an affected record still shows.
- Trace between the two views: from a task to its feature, decisions and cited findings, and from a decision or
  research record back to tasks, with recorded evidence and human acceptance. Missing, omitted, stale and failed
  data are shown as such.
- Support Paseo `>=0.17.4 <0.20.0`, with SDK 0.19.1.
- Support État-major 0.2.x for Planning and Discover alongside 0.1.x.
- Discover view, reached from the Planning screen: decisions (rejected ones marked) and research with review status,
  provenance and citation state always shown; source URLs as plain text. New RPCs `etat-major.discover.get` and
  `etat-major.discover.refresh`, running only `export discover --json` with the workspace and project.
- New error code `DISCOVER_UNSUPPORTED` with an "update etat-major" hint for an exporter without that command.
- Optional `prs` and `releases` settings: absolute paths of JSON files recorded by hand, validated on every export and
  passed to the exporter as `--prs` and `--releases`. Nothing is fetched.
- `prs` lets the In progress and Review lanes populate.
- `releases` only sets the Releases source status: without `--repo`, which the plugin never passes, it adds no
  `shipped` evidence.
- New error code `INPUT_INVALID` for a missing, unreadable, non-regular or oversized input file.

- Sidebar row and a mobile-first Planning screen: issues banner, stale banner, task lanes with counts, evidence detail,
  features and sources.
- Screen, settings page messages and sidebar summary take their colors from the host theme.
- Host-scoped settings and separate Planning and Discover refresh actions.
- Runner for the pinned `etat-major` executable: validated path, scrubbed environment, no shell, timeouts, process-group
  cleanup, one export at a time, in-memory cache, rate-limited refresh.
- Zod schema for the `etat-major/planning@1` export; all payload text sanitized and rendered as plain text.
- Fixed error codes with one sentence and hint each.
- Tests include a static guard: no network, no agent hooks, `child_process` only in `server/runner.ts`.
