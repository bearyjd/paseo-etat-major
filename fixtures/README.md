# Fixtures

Test data for the Planning and Discover schemas, milestone and architecture views, and text sanitizer. The package excludes this directory. The recorded versions below describe fixture provenance. For current installation and verification instructions, see the deployment guide and pilot runbook. [Deployment guide](../README.md#deployment-host) · [Pilot runbook](../docs/TRACE-PILOT.md)

## workspace/ (synthetic, written for this repo)
A small invented project, `harbor`, in the exporter's workspace layout (Markdown with YAML frontmatter:
`visions/`, `milestones/`, `features/`, `tasks/`, `research/`, `decisions/`). All text here is original to this repo.
`inputs/prs.json` is a hand-written recorded-pull-request input that gives two tasks open pull requests.

## milestone-workspace/ (frozen copy)
A copy of the pilot milestone record `m1` at `horizon: now`, the state that `exports/pilot-roadmap.json` recorded.
The milestone move, draft, editor, status and propose tests use it, so that edits to the live record under
`pilot/milestones/` do not change their results. Keep it consistent with that recording.

## task-workspace/ (frozen copy)
A copy of the pilot task record `0012` at `status: ready`, the state that `exports/pilot-roadmap.json` recorded.
The review patch and GitHub review tests use it, so that edits to the live record under `pilot/tasks/` do not
change their results. Keep it consistent with that recording.

## exports/ (recorded)
Real output of the exporter, not edited by hand. Recorded with etat-major 0.1.0 (commit 1f8125f, which includes the
`etat-major/planning@1` schema marker). Replace the placeholders with absolute paths on your machine.

    PYTHONPATH=<etat-major>/src python3 -m etat_major.cli export planning --json \
      --workspace=<repo>/fixtures/workspace --project=harbor > fixtures/exports/harbor.json

    PYTHONPATH=<etat-major>/src python3 -m etat_major.cli export planning --json \
      --workspace=<repo>/fixtures/workspace --project=harbor \
      --prs=<repo>/fixtures/inputs/prs.json > fixtures/exports/harbor-prs.json

- `harbor.json`: tasks in `done`, `ready`, `draft`, `blocked`.
- `harbor-prs.json`: the same plus `in-progress` (draft PR) and `review` (ready PR), so all six derived states appear.
- The exporter output contains no absolute paths (checked). Neither recording has the optional `meute`,
  `manual_review` or `execution_links` keys; tests add those inline.

## exports/harbor-0.6.json (recorded)
Real `export planning` output of the harbor workspace from État-major 0.6.1 (commit 7863803), not edited by hand.
It is the only recording with milestone `checkpoints`, `depends_on` and the 16-hex `revision` on milestones, task details
and feature details. The workspace milestone `m1` now declares three checkpoints (`pr`, `check`, `acceptance`) so the
recording has some; the older recordings below predate that and are kept because the plugin still accepts 0.1.0 exporters.

    PYTHONPATH=<etat-major>/src python3 -m etat_major.cli export planning --json \
      --workspace=<repo>/fixtures/workspace --project=harbor > fixtures/exports/harbor-0.6.json

## exports/harbor-0.7*.json (recorded)
Real output of the État-major 0.7.0 exporter (recorded from release candidate commit 022e97e; upstream tag `v0.7.0` is commit 0940ff0, whose exporter source is identical, and re-running the tagged exporter on these inputs reproduced every recording byte for byte), not edited by hand. Exports contain no absolute paths (checked by `tests/exporter-0.7-compat.test.ts`, which also validates each with the plugin's schemas).
`proven-workspace/` is `workspace/` plus three tasks that each name milestone `m1` and a checkpoint (`checkpoint: c1`, `c2`, `c3`); `inputs/prs-proven.json` records the merged pull requests (one with a passing check) that prove `c1` and `c2`, and task 0008's recorded acceptance proves `c3`. `inputs/harbor-components.yaml` declares two components for the Understand recording, which has no Floorplan or Trail artifact.

    etat-major export planning --json --workspace=fixtures/workspace --project=harbor > fixtures/exports/harbor-0.7.json
    etat-major export planning --json --workspace=fixtures/proven-workspace --project=harbor \
      --prs=fixtures/inputs/prs-proven.json > fixtures/exports/harbor-0.7-proven.json
    etat-major export discover --json --workspace=fixtures/workspace --project=harbor > fixtures/exports/harbor-discover-0.7.json
    etat-major export understand --json --workspace=fixtures/workspace --project=harbor \
      --components=fixtures/inputs/harbor-components.yaml > fixtures/exports/harbor-0.7-understand.json

## exports/0.8-dev-*.patch and inputs/research-answer.md (recorded, development build)
Real output of État-major's default branch at commit 211bdea (a development build that precedes any 0.8.0 tag). This was a development build, and the tagged release is the same source: between `211bdea` and the tag `v0.8.0` the only change under `src/` is the `__version__` line (checked 2026-12-18 with `git diff 211bdea v0.8.0 -- src`). The development build reported `0.7.0` itself, so the plugin's tests fake only the version string. The plugin's runner made these calls with the arguments it passes (`research import FILE --workspace --preview`, `research review revision` and `research review propose`, `decision propose`, `research roadmap-preview`), on a copy of `workspace/` (for the review, the same copy with the import patch applied; for the combined patch, the roadmap check ran on a copy that held the previewed research). `tests/exporter-0.8-compat.test.ts` checks each with the plugin's own parsers. The planning, discover and understand exports of this build were byte for byte the same as the `harbor-0.7*.json` recordings, so none were added. The proposal for the roadmap patch was one feature (`0099`, title `Alert timeline`) linking `research:0004#f1`; the review typed reviewer `Test Reviewer`, date `2026-12-18` and evidence `firsthand` and `author` for `f1` and `f2`; the decision chose `Yes, a timeline` with evidence `research:0001#f1`.

## exports/0.9-dev-* and inputs/research-answer-comparison.md (recorded, development build)
Real output of État-major's default branch at commit 2e7e40e: a development build that precedes any 0.9.0 tag, not a tagged release. It reported `0.8.0` itself, so the plugin's tests fake only the version string. `inputs/research-answer-comparison.md` is a copy of that commit's `tests/fixtures/research/comparison.md`. The planning, discover and understand exports of this build were byte for byte the same as the `harbor-0.7*.json` and `harbor-discover-0.7.json` recordings, so none were added. `tests/exporter-0.9-compat.test.ts` checks these files with the plugin's own runner and parsers. The tagged 0.9.0 (`7f39957`) gave the same files byte for byte on 2026-12-24, so they were not replaced.

    etat-major research brief project:harbor --workspace=fixtures/workspace --out=fixtures/exports/0.9-dev-brief-competitor.md
    etat-major research brief project:harbor --workspace=fixtures/workspace --out=fixtures/exports/0.9-dev-brief-comparison.md --type=comparison
    etat-major research brief project:harbor --workspace=fixtures/workspace --out=fixtures/exports/0.9-dev-brief-market.md --type=market
    etat-major research import fixtures/inputs/research-answer-comparison.md --workspace=fixtures/workspace --preview \
      > fixtures/exports/0.9-dev-import-comparison.patch

## exports/0.9-dev-changes-*.json and exports/0.9-dev-context-pack.md (recorded, development build)
Real output of État-major's default branch at commit a87d0f5: a development build that precedes any 0.9.0 tag, not a tagged release. It reports `0.8.0` itself. `record-0.9-dev.sh` makes them, with fixed dates so that the commit ids are the same every time:

    sh fixtures/record-0.9-dev.sh <etat-major executable>

No folder above the temporary directory may hold a `.git` entry, or the no-history recording gives another reason. Set `TMPDIR` if one does.

It copies `proven-workspace/` into a new Git repository, commits it (with an acceptance on feature 0001 that only this recording has, and without decision 0004), then edits reviewed records. The names and dates in it are synthetic.

- `0.9-dev-changes-discover.json`: research 0001 changed, decision 0001 unchanged, 0002 changed and not committed, 0004 `unverified` because it is in no commit.
- `0.9-dev-changes-planning.json`: feature 0001 and task 0001 changed, task 0008 unchanged.
- `0.9-dev-changes-no-history.json`: a Discover export of the same workspace before it is a repository, so every reviewed record is `unverified`.
- `0.9-dev-context-pack.md`: `task context task:harbor/0001`.

`tests/review-changes.test.ts` and `tests/context-pack.test.ts` read them. The tagged 0.9.0 (`7f39957`) gave the same files byte for byte on 2026-12-24, so they were not replaced.

## exports/harbor-discover.json (recorded)
Real `export discover` output, not edited by hand. Recorded with etat-major 0.1.0 (commit 570b31d).

    PYTHONPATH=<etat-major>/src python3 -m etat_major.cli export discover --json \
      --workspace=<repo>/fixtures/workspace --project=harbor > fixtures/exports/harbor-discover.json

It holds reviewed, unreviewed and superseded research, one finding without a source, and approved, rejected, proposed
and postponed decisions. Decision 0002 writes its question and rationale as folded (`>`) block scalars and one
`why_not` as a literal (`|`) one; the exporter writes their newlines as the characters `\u000a`. The workspace passed
`workspace validate`, and both planning recordings above came out byte for byte the same with these research and
decision records. A `missing` citation would be a workspace error, so tests add that case inline.

## exports/discover-hostile.handcrafted.json (HAND-CRAFTED, not recorded)
Discover payload shape, built to attack the screen: the same character classes as below, markup, `javascript:` source
URLs and oversized strings. Never produced by the exporter.

## exports/pilot-roadmap.json (recorded)

Planning output of État-major v0.3.0 against [the real pilot workspace](../pilot/README.md).
It contains a Now milestone, two tasks with merged PRs awaiting human acceptance, and the trace feature's declared components. To regenerate it, run
`etat-major export planning --json --workspace=<repo>/pilot --project=paseo-etat-major --prs=<repo>/pilot/prs.json`
with that exporter tag.

## exports/pilot-understand.json (recorded)

État-major v0.3.0 exported this recording using a Floorplan v0.11.0 scan and build of a disposable
`git archive` of plugin commit `7aeebd2937b1b89b51f4dc0afd41531878517558`. The Floorplan input used
nodes for `client`, `shared`, `server`, the two plugin entry files, and `tests`. The same commit was
passed as the source and Floorplan revision. The pilot workspace supplied the two component declarations
that own 27 of the 71 recorded paths. Trail was omitted. The [Floorplan runner guide](https://github.com/bearyjd/etat-major/blob/v0.3.0/docs/FLOORPLAN-RUNNER.md)
describes scan and build. The [pilot workspace](../pilot/README.md) holds a later capture at the v0.3.0 plugin tag.

## exports/hostile.handcrafted.json (HAND-CRAFTED, not recorded)
Same payload shape, but written by hand to attack the renderer: bidi and C0/C1 control characters, `<script>`,
`[x](javascript:alert(1))`, invisible, tag and variation-selector characters, long combining runs, newline runs, Markdown and HTML, a 10,000-character title, oversized refs. It carries a `_note` key
(stripped by the schema) saying so. It is never produced by the exporter.

## exports/netlens-m4.handcrafted.json (HAND-CRAFTED, not recorded)
Planning payload shape, written by hand from the public NetLens records at `netlens-android` commit `92ceb5b`: milestone `m4`
with checkpoints `c1` and `c2`, and feature `0092` with acceptance items `a1` to `a3`. The five draft tasks are left out.
Tests use it to show acceptance items beside checkpoints. It carries a `_note` key saying so.

## exports/0.9-dev-advice-* (recorded, development build)
Real output of État-major after 0.9.0: `advice prompt` and `advice decide` on État-major's demo workspace with its `docs/examples/netlens-advice-feature.md` added as feature 0040. `0.9-dev-advice-decision-input.json` is `docs/examples/netlens-advice-decision.json`. The `overruled` patch uses the same input with the answer `reject` and the note `NOTE`; the `confirmed` patch uses a source the person opened. The names say `0.9-dev` because the build reported `0.9.0`. The 0.10.0 release candidate gave these files and the other `0.9-dev-*` recordings byte for byte on 2026-12-27.
