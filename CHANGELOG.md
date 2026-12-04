# Changelog

## Unreleased

- Discover says "N issues found in research or decision records" instead of "failed to load": the count is of
  workspace issues, and an affected record still shows.
- Trace between the two views: from a task to its feature, decisions and cited findings, and from a decision or
  research record back to tasks, with recorded evidence and human acceptance. Missing, omitted, stale and failed
  data are shown as such.
- Support Paseo 0.18.x (`>=0.17.4 <0.19.0`); build against SDK 0.18.1.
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

## 0.1.0

First release. Read-only État-major planning view for Paseo (SDK 0.17.4, Paseo `>=0.17.4 <0.18.0`).

- Sidebar row and a mobile-first Planning screen: issues banner, stale banner, task lanes with counts, evidence detail,
  features and sources.
- Screen, settings page messages and sidebar summary take their colors from the host theme.
- Host-scoped settings (`executable`, `workspace`, `project`) and three RPCs: `etat-major.planning.get`,
  `etat-major.planning.refresh`, `etat-major.status.get`.
- Runner for the pinned `etat-major` executable: validated path, scrubbed environment, no shell, timeouts, process-group
  cleanup, one export at a time, in-memory cache, rate-limited refresh.
- Zod schema for the `etat-major/planning@1` export; all payload text sanitized and rendered as plain text.
- Fixed error codes with one sentence and hint each.
- Tests include a static guard: no network, no agent hooks, `child_process` only in `server/runner.ts`.
- Not included: tag, GitHub release, live-host acceptance (see README "Unproven").
