# Paseo État-major roadmap

**Updated · 7 December 2026**

Help maintainers and reviewers of agent-assisted projects answer three questions from a task in Paseo: why are we doing it, what does the delivery evidence show, and what still needs a human decision? Start with one Git-backed project and one trace from research through decision, feature, task, and evidence. État-major owns the records and derivation rules. Paseo provides the review surface and owns session access. [État-major traceability model](https://github.com/bearyjd/etat-major/blob/main/docs/TRACEABILITY.md)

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

## Current release and pilot status

- **v0.8.2.** Planning, Discover and Milestones support the État-major 0.4.x and 0.5.x exporters. The sidebar shows the project name before Planning opens and keeps counts and return links scoped to that project. Task review already supports a verified public GitHub editor handoff and optional draft PR publishing. [Release](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.8.2) · [Feature guide](README.md#what-you-can-do)
- **v0.9.0.** Discover can generate and copy a project research brief with exporter `>=0.5.1 <0.6.0`. The NetLens browser check matched the CLI output at desktop and phone widths. A complete run from external research to a reviewed roadmap change is still pending. [v0.9.0 release](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.9.0) · [Feature PR](https://github.com/bearyjd/paseo-etat-major/pull/38)
- **Pilot.** The trace passed on native Android and the GitHub editor handoff passed on compact-width web. Both reviewers’ timing runs are pending. [Pilot runbook](docs/TRACE-PILOT.md)

## What's next

| Horizon | Work | How we'll know it works |
| --- | --- | --- |
| **Now** | Verify an installation from the v0.9.0 tag with exporter `v0.5.1`. [Tagged release](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.9.0) | A reviewer opens Discover, generates and copies the brief on a real project at desktop and compact widths, and sees the older-exporter guidance when the brief is unavailable. |
| **Next** | Run one full research-to-roadmap handoff and finish the two-reviewer trace pilot. [Pilot runbook](docs/TRACE-PILOT.md#run-the-research-to-roadmap-pilot) | Verify sources, import findings, review a roadmap patch in Git, and see the merged change in Planning. Record timing and evidence misreads using the pilot gate below. |
| **Later** | Use pilot findings to prioritize improvements to review navigation and missing-evidence messages. | Fix the first recurring point of confusion and rerun that exercise. Consider live evidence or release correlation when a real pilot case and an upstream contract support it. |

## Milestones by version

See the [changelog](CHANGELOG.md) for the full set of changes in each tag.

| Priority | Proposed increment | Acceptance |
| --- | --- | --- |
| **Released · 1. Planning and Discover** | Shipped in `v0.1.0` and verified from the public Git tag on an isolated host. | Finish the native phone and real-project acceptance checklist. [Manual acceptance](README.md#manual-acceptance) |
| **Released · 2. Connect the first trace** | Navigate from a task to its feature, decision, and cited finding, then back to the linked tasks and human acceptance. [Trace PR](https://github.com/bearyjd/paseo-etat-major/pull/12) | The trace passed real-project web and native Android rehearsals. The Harbor rehearsal covered missing source evidence. Collect reviewer timing and scores. |
| **v0.2.0 · 3. Show what a milestone needs** | The Now/Next/Later view uses État-major v0.3.0 to display milestones, blockers, and acceptance items. [Milestone export](docs/MILESTONE-EXPORT.md) | Verify on the real pilot that a reviewer can pick a milestone, identify a blocker, and inspect remaining evidence. Native phone and reviewer timing are open. |
| **v0.3.0 · 4. Connect code and existing sessions** | Inspect a feature's declared code components and recorded Understand evidence. Open a uniquely labelled session on the selected Paseo host and return to the originating task from the sidebar. [Code targets](README.md#code-targets) · [Open a linked session](README.md#open-a-linked-session) | A matching recording shows its revision and coverage. Missing artifacts or differing revisions explain the gap. Session navigation requires a unique visible match and the return restores the exact task. |
| **v0.4.0 · 5. Propose a review outcome** | Tasks awaiting review offer approval, rejection, and rework. A reviewer previews the proposed task change as a Git patch. [Review a task](README.md#review-a-task) | Approval records the reviewer and date in the patch. Rejection or rework includes a reason. The outcome goes through Git review. |
| **v0.5.0 · 6. Create a draft review PR** | Publish the previewed change to a configured GitHub repository and open the resulting review PR from Paseo. [Draft PR setup](README.md#create-a-github-draft-pr) | Confirm the destination and exact task change before publishing. A retry resolves to the existing review branch and PR. |
| **v0.6.0 · 7. Follow the review outcome** | Show the latest review PR created from the task on this daemon and its status when the task reopens. [Review workflow](README.md#create-a-github-draft-pr) | An open draft leads back to its PR. After a rework proposal merges, session navigation comes first. |
| **v0.7.0 · 8. Put acceptance criteria beside review actions** | Show the task’s authored acceptance criteria on its Review and Done screens. [Review a task](README.md#review-a-task) | A reviewer sees what to verify before choosing an outcome. Completed tasks show the recorded reviewer and date when Planning confirms acceptance. |
| **v0.8.0 · 9. Open a review through GitHub’s editor** | Verify the preview against the public repository, then copy the proposed task file and open its editor under the reviewer’s GitHub sign-in. [GitHub editor setup](README.md#open-a-pull-request-in-githubs-editor) | The editor opens the matching file, the copied proposal matches the patch, and a changed source file stops the handoff. |
| **v0.8.1–v0.8.2 · 10. Support newer exporters and identify the project** | Read exports from État-major 0.4.x and 0.5.x. Show the configured project in the sidebar and scope counts and session returns to it. [Compatibility](README.md#deployment-host) · [Sidebar PR](https://github.com/bearyjd/paseo-etat-major/pull/36) | The project name is visible before Planning loads, and the sidebar shows counts and return actions only for the selected project. |
| **v0.9.0 · 11. Start project research in Discover** | Generate a project brief from the vision for competitor research, feature ideas, and draft milestones. [Research brief workflow](README.md#project-research-brief) | On NetLens at desktop and phone widths, the preview and copied text match the CLI brief. |

The plugin reads bounded, versioned exports and prepares task changes for Git review. Work on live evidence collection or release-tag correlation starts with an upstream contract and a concrete pilot need. Issue synchronization, workspace writes, agent scheduling, and transcript capture are outside this roadmap. [Plugin security model](https://github.com/bearyjd/paseo-etat-major/blob/main/SECURITY.md) · [Upstream delivery roadmap](https://github.com/bearyjd/etat-major/blob/main/docs/DELIVERY-ROADMAP.md)

## Pilot and decision criteria

[Trace pilot runbook](docs/TRACE-PILOT.md) includes the case selection, timing sheet, and latest rehearsal result.

Use one real project with an approved decision, a rejected alternative, and tasks with different evidence states. Ask a maintainer and a second reviewer to find the rationale, show the strongest available proof, and name the unresolved acceptance item. Time the same exercise in their current workflow and in the plugin. Use different but comparable tasks for the second pass to reduce recall bias.

Proposed gate for expanding beyond the trace: both reviewers answer all three questions correctly without assistance, the plugin reduces median time by at least 30%, and neither reviewer mistakes missing evidence or a merged PR for human acceptance. Record times and misreads locally. If the pilot misses the gate, improve navigation and evidence labels before adding more views.
