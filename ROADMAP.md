# Paseo État-major roadmap

**Updated · 24 December 2026**

This plugin is the main way to navigate, explore and change an État-major project from Paseo, on a phone or a computer. État-major owns the records, the derivation rules and roadmap authoring. Paseo owns sessions and access. [Who does what](docs/PRODUCT-SPLIT.md)

From any task, a maintainer or reviewer should be able to answer three questions: why are we doing it, what does the delivery evidence show, and what still needs a human decision? They should then be able to propose a change, review it, and return to where they were.

Horizons are an order, not dates. Version numbers after v0.14.0 are proposals. Shipped work is in the [changelog](CHANGELOG.md).

## Where we are

| Part of the loop | On `main` | Gap |
| --- | --- | --- |
| **Find what needs you** | **Needs you** follows every proposal published from the plugin | Pull requests opened by hand from a copied patch are not followed. |
| **Explore** | Task to decision to finding and back, milestones as lanes or timeline, code targets, changes since a review | Changes since a review need État-major 0.9.0 or newer. |
| **Propose a change** | Every record edit can end in a draft PR, and a reviewed finding can start a proposal | Not checked against live GitHub for the newest kinds. |
| **Return to the result** | The plugin says when a merged change has not reached the workspace | Someone must still pull the workspace on the host. |
| **Proof that it helps** | Trace checked on a Pixel 10 Pro Fold, and rehearsals on desktop and compact web | Agents did all four pilot runs and answered correctly, but no person has done a timed run, so it is not known whether the plugin saves time. The phone check of v0.12.0 is not written up in the runbook yet. |

The latest release is v0.14.0. Everything newer is unreleased. The [changelog](CHANGELOG.md) lists it.

## Now: prove what exists

The features first planned for after the pilot were built early, at the maintainer's request. What is missing now is evidence that they work on a phone and help a reviewer. Add nothing more until this is done, apart from fixes.

| # | Work | Done when | Depends on |
| --- | --- | --- | --- |
| 1 | **Freeze the pilot build.** The maintainer chose `main` (decision 1 below). | Only fixes go in until the pilot is done. | Maintainer |
| 2 | **Walk that build on a phone.** Cover the task screen, **Needs you**, tab bar, milestone detail, Brainstorm, **Send to session**, **Draft decision** and one real draft PR through to the merged and pulled state. | The maintainer records the device, versions and result of each step, and every blocking problem is fixed. | 1 |
| 3 | **Release v0.12.0.** | The tag installs on a Paseo 0.22 host, Planning, Discover, refresh and **Send to session** work there, and the runbook names the exact versions. | 2 |
| 4 | **Run the two-reviewer pilot.** The maintainer and Codex each do two runs, using the [runbook](docs/TRACE-PILOT.md#run-and-score-the-pilot). | All four rows of the scoring table are filled in, with every misread, and compared with the [gate](#pilot-and-decision-criteria). **Run by agents on 2026-12-24:** 12 of 12 answers correct. The gate's time condition is [not measured](docs/TRACE-PILOT.md#result-of-the-2026-12-24-runs), because it needs a person. | 3 |
| 5 | **Complete one real research loop on NetLens.** Go from brief to import, source review, decision, adopted work and the refreshed roadmap. | A maintainer has reviewed the sources and decided on the Ping-gap proposal, and the result shows in Milestones. | Maintainer. Can run beside 4. |
| 6 | **Close milestone `m1`.** Record human acceptance, or a rework reason, for tasks 0012 and 0013. | Planning shows the recorded outcome, not just the merge. | 4 |

## Built early, waiting for proof

| Work | Change | Still to prove |
| --- | --- | --- |
| Draft PRs for acceptance and dependency edits | [#154](https://github.com/bearyjd/paseo-etat-major/pull/154) | A real draft PR, made from a phone |
| Follow every proposal | [#155](https://github.com/bearyjd/paseo-etat-major/pull/155) | Live GitHub status in **Needs you** |
| Say when a merged change is not in the workspace yet | [#156](https://github.com/bearyjd/paseo-etat-major/pull/156) | One real merge, pull and refresh |
| Start a proposal from a reviewed finding | [#157](https://github.com/bearyjd/paseo-etat-major/pull/157) | One real finding taken to a patch in a running Paseo app |
| Optional **Repository folder**, so a task can show that it was shipped. A maintainer-approved exception to the freeze, after the pilot runs missed a release. | [#165](https://github.com/bearyjd/paseo-etat-major/pull/165) | A real project with its own clone and recordings |
| **Get a recommendation**: a recommendation, the case against it and a way ahead, answered with one tap. A maintainer-requested exception to the freeze. | [#169](https://github.com/bearyjd/paseo-etat-major/pull/169), [#170](https://github.com/bearyjd/paseo-etat-major/pull/170) | A real session on a real feature, and a phone check. |
| Changes since a review, and the task context pack | [#158](https://github.com/bearyjd/paseo-etat-major/pull/158) | Checked in a phone-sized browser with the tagged État-major 0.9.0 on 2026-12-24. Still to do on a real phone |
| Tab names and **Needs you** record lines that are not cut off on narrow screens or with large text | [#167](https://github.com/bearyjd/paseo-etat-major/pull/167) | Checked in a phone-sized browser on 2026-12-25. Still to do on a real phone with large text |

## Next: act on what the pilot shows

1. Fix the first recurring confusion, and rerun that exercise.

## Later: explore further

Each item waits for its trigger. The plugin does not derive data that État-major does not export.

| Work | Trigger |
| --- | --- |
| **What a finding or decision led to.** Follow research forward to features, tasks and evidence. | The pilot shows that the current **Delivery** links are not enough. |
| **Proof per acceptance item.** Show which items have a recorded passing test, and at which revision. | The [upstream work](https://github.com/bearyjd/etat-major/pull/135) is released and exported, and a real project records such tests. |
| **Large projects.** Improve search, filtering and load time. | A real project is slow or hard to scan. Record its size and the problem first. |
| **Direct workspace updates.** | See decision 3 below. |

## Decisions for the maintainer

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Which commit is the pilot build? | Decided 2026-12-23: `main`, prepared in [#151](https://github.com/bearyjd/paseo-etat-major/pull/151). v0.12.0 is tagged from it after the phone walk. |
| 2 | Who is the second reviewer? | Decided 2026-12-22: Codex. It tests whether the evidence is clear and correct. It does not show how fast a second person is, and it cannot record human acceptance. |
| 3 | May the plugin change the workspace, even just to pull a merged change? | Not yet. The plugin now says when a pull is needed. Reconsider if the manual pull still blocks reviewers. It would mean rewriting the read-only rule in [SECURITY.md](SECURITY.md), and any write should go through État-major with a confirmed preview. |

## Standing work

- **Compatibility.** Check each new Paseo and État-major minor version before widening the declared range. Record what was run on a live host and what was only type-checked.
- **Phone and computer.** Every new flow works at 360 px and desktop widths, and with large text.
- **Honest evidence.** Missing evidence stays visible, and a merge is never shown as human acceptance.

## Not planned

- Writing roadmap content or ranking priorities. That belongs in État-major or with a person.
- Progress percentages, velocity or a fuller kanban.
- Issue synchronization with GitHub, Linear or Jira.
- Scheduling agents, creating sessions or capturing transcripts.
- Merging pull requests or accepting work automatically.

## Pilot and decision criteria

[Trace pilot runbook](docs/TRACE-PILOT.md) includes the case selection, timing sheet, and latest rehearsal result.

Use one real project with an approved decision, a rejected alternative, and tasks with different evidence states. Ask the maintainer and Codex, as second reviewer, to find the rationale, show the strongest available proof, and name the unresolved acceptance item. Time the same exercise in their current workflow and in the plugin. Use different but comparable tasks for the second pass to reduce recall bias.

Proposed gate for expanding beyond the trace: both reviewers answer all three questions correctly without assistance, the plugin reduces the maintainer's time by at least 30%, and neither reviewer mistakes missing evidence or a merged PR for human acceptance. Codex's times are recorded but do not count towards the gate. With one person and one run per workflow, the time result is a signal, not proof. Record times and misreads locally. If the pilot misses the gate, improve navigation and evidence labels before adding more views.

## Competitive landscape

The comparison covers documented workflows and informs product priorities. Adoption and usability still need a pilot with real reviewers.

| Tools | What they already do well | Roadmap implication |
| --- | --- | --- |
| GitHub Projects, Linear, Shortcut | GitHub Projects provides issue and PR-backed boards and roadmaps. Linear offers milestone timelines and PR-driven issue transitions. Shortcut links commits, branches, and PRs to stories and automates transitions. [GitHub Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects) · [Linear milestones](https://linear.app/docs/project-milestones) · [Linear GitHub integration](https://linear.app/docs/github) · [Shortcut GitHub integration](https://www.shortcut.com/integrations/github/) | Put effort into the proof behind a task state and which acceptance items are still open. Keep the board lightweight. |
| Jira Product Discovery, Productboard | Jira Product Discovery captures external insights and tracks linked delivery issues. Productboard connects feedback to features and syncs delivery status with Jira. [Jira insights](https://support.atlassian.com/jira-product-discovery/docs/create-insights-from-external-sources) · [Jira delivery](https://support.atlassian.com/jira-product-discovery/docs/manage-the-delivery-tab/) · [Productboard insights](https://support.productboard.com/hc/en-us/articles/360056354514-Link-feedback-to-feature-ideas-via-insights) · [Productboard Jira integration](https://www.productboard.com/integrations/jira/) | Make citations, rejected alternatives, and the decision behind a feature easy to inspect from delivery work. |
| Backlog.md, OpenProject | Backlog.md already delivers a local Markdown-backed board with search. Self-hosted OpenProject connects work packages to PRs and shows job statuses. [Backlog.md](https://github.com/MrLesk/Backlog.md) · [OpenProject installation](https://www.openproject.org/docs/installation-and-operations/installation/) · [OpenProject GitHub integration](https://www.openproject.org/docs/system-admin-guide/integrations/github-integration/) | Git-backed storage and self-hosting are useful constraints. The workflow to test is whether reviewers can reconstruct the rationale and proof faster. |
| GitHub Spec Kit, OpenSpec | Spec Kit structures idea assessment, specs, planning, implementation, and verification. OpenSpec retains proposals, designs, and tasks alongside evolving specs. [Spec Kit](https://github.github.com/spec-kit/) · [OpenSpec](https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md) | Reuse État-major's existing records. Consider read-only import only after a pilot identifies repeated demand for a format. |
| Vibe Kanban, Entire | Vibe Kanban uses worktrees to isolate agent attempts and shows execution logs. Entire associates captured agent-session checkpoints with Git work. [Vibe Kanban](https://github.com/BloopAI/vibe-kanban/blob/main/docs/core-features/monitoring-task-execution.mdx) · [Entire checkpoints](https://github.com/entireio/cli/blob/main/docs/architecture/sessions-and-checkpoints.md) | Keep execution in Paseo. A later handoff should return the reviewer to the exact task and use Paseo's access checks. |
| Backstage TechDocs | TechDocs makes Markdown documentation stored alongside code visible from the software catalog. [Backstage TechDocs](https://backstage.io/docs/features/techdocs/) | Start architecture navigation from a feature's named code targets, and show the revision and gaps in the recorded map. |
