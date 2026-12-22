# Paseo État-major roadmap

**Updated · 22 December 2026**

This plugin is the main way to navigate, explore and change an État-major project from Paseo, on a phone or a computer. État-major owns the records, the derivation rules and roadmap authoring. Paseo owns sessions and access. [Who does what](docs/PRODUCT-SPLIT.md)

From any task, a maintainer or reviewer should be able to answer three questions: why are we doing it, what does the delivery evidence show, and what still needs a human decision? They should then be able to propose a change, review it, and return to where they were.

Horizons are an order, not dates. Version numbers after v0.11.13 are proposals. Shipped work is in the [changelog](CHANGELOG.md).

## Where we are

| Part of the loop | Works today | Gap |
| --- | --- | --- |
| **Find what needs you** | **Needs you** card, sidebar count, one tab bar, project switcher | It follows only task review and milestone pull requests. |
| **Explore** | Task to decision to finding and back, milestones as lanes or timeline, code targets | You cannot see what changed in a record after a person reviewed it. |
| **Propose a change** | Task reviews, milestone moves and edits, acceptance and dependency edits, source reviews, decisions, new milestones and features | Acceptance and dependency edits are copy only, with no draft PR. |
| **Return to the result** | A merged milestone move reopens the milestone in its new horizon | Someone must first pull the workspace on the host, which breaks the loop on a phone. |
| **Proof that it helps** | Trace checked on a Pixel 10 Pro Fold, and rehearsals on desktop and compact web | No pilot run has been done yet. |

The latest release is v0.11.13. `main` also has unreleased work: decision drafts from reviewed findings, feature comparison and market briefs, acceptance items beside checkpoints, and a stronger missing-evidence warning. The two new briefs need État-major 0.9.0, which is not tagged yet.

## Now: ship the pilot build and run the pilot

New features wait until this is done. Only fixes for problems found in the walk or the pilot go in.

| # | Work | Done when | Depends on |
| --- | --- | --- | --- |
| 1 | **Walk `main` on a phone.** Cover the task screen, **Needs you**, tab bar, milestone detail, Brainstorm, **Send to session** and **Draft decision**. | The maintainer records the device, versions and result of each step, and every blocking problem is fixed. | Maintainer |
| 2 | **Release v0.12.0 as the pilot build.** Release what is on `main` and freeze it for the timed runs. | The tag installs on a Paseo 0.22 host, Planning, Discover, refresh and **Send to session** work there, and the runbook names the exact versions. | 1. The new briefs also need a check against a tagged État-major 0.9.0, but they do not hold the release. |
| 3 | **Run the two-reviewer pilot.** The maintainer and Codex each do two runs, using the [runbook](docs/TRACE-PILOT.md#run-and-score-the-pilot). | All four rows of the scoring table are filled in, with every misread, and compared with the [gate](#pilot-and-decision-criteria). | 2, and a way for Codex to use the plugin in a browser |
| 4 | **Complete one real research loop on NetLens.** Go from brief to import, source review, decision, adopted work and the refreshed roadmap. | A maintainer has reviewed the sources and decided on the Ping-gap proposal, and the result shows in Milestones. | Maintainer. Can run beside 3. |
| 5 | **Close milestone `m1`.** Record human acceptance, or a rework reason, for tasks 0012 and 0013. | Planning shows the recorded outcome, not just the merge. | 3 |

## Next: close the change loop

Proposed as v0.13.0. If the pilot misses its gate, fix the first recurring confusion and rerun that exercise before starting this.

| # | Work | Why | Done when |
| --- | --- | --- | --- |
| 6 | **Draft PRs for acceptance and dependency edits** | These are the only record edits that end at a copied patch, and applying a patch on a phone is impractical. | Publishing uses the same confirmed, digest-checked publisher as milestone edits, and a stale record is refused. |
| 7 | **Follow every proposal** | Decision, source review and Brainstorm drafts are not in **Needs you** after they are published. | Each open proposal from the plugin appears there with its status and opens its record or PR. |
| 8 | **Show when any merged change has not reached the workspace** | Milestone horizon moves already say this. Other milestone edits only say **Merged**, and other records say nothing. | Every record changed through the plugin says that its merged change is not in the workspace yet and what to do. After the pull and a refresh, it opens at the same place with the new data. |
| 9 | **Start a proposal from a finding** | Going from a finding to a draft feature or milestone means leaving Discover for Brainstorm. | A reviewed finding opens Brainstorm with its citation linked, and État-major still builds the patch. |

Items 6 to 8 come first because they complete changes the plugin already offers. They need no new État-major command.

## Later: explore further

Each item waits for its trigger. The first three also need État-major to export the data, because the plugin does not derive it.

| Work | Trigger |
| --- | --- |
| **Changes since review.** Show what changed in a record after a person approved it. | État-major adopts it from its [proposed feature roadmap](https://github.com/bearyjd/etat-major/pull/130) and exports it. |
| **What a finding or decision led to.** Follow research forward to features, tasks and evidence. | The [upstream trace work](https://github.com/bearyjd/etat-major/pull/129) merges, and the pilot shows that the current **Delivery** links are not enough. |
| **Proof per acceptance item.** Show which items have a recorded passing test, and at which revision. | État-major settles how a test names an acceptance item. |
| **Task context pack.** Send a task's goal, decisions and open questions to its linked session. | État-major can generate the pack, and a real handoff lost context without it. |
| **Large projects.** Improve search, filtering and load time. | A real project is slow or hard to scan. Record its size and the problem first. |
| **Direct workspace updates.** | See decision 3 below. |

## Decisions for the maintainer

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Is v0.12.0 the pilot build? | Yes, once the phone walk passes. More UI work before the pilot would delay the evidence that should steer it. |
| 2 | Who is the second reviewer? | Decided 2026-12-22: Codex. It tests whether the evidence is clear and correct. It does not show how fast a second person is, and it cannot record human acceptance. |
| 3 | May the plugin change the workspace, even just to pull a merged change? | Not yet. Ship item 8 first, and reconsider if the manual pull still blocks reviewers. It would mean rewriting the read-only rule in [SECURITY.md](SECURITY.md), and any write should go through État-major with a confirmed preview. |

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
