# Paseo État-major roadmap

**Updated · 5 December 2026**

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

## Baseline

The first public release includes Planning, Discover, and links between tasks, decisions, and cited research. A recorded release file shows source status. Shipped evidence still requires local Git data outside the plugin's current export configuration. Installation and trace navigation passed on the bundled Paseo 0.19.1 web client at desktop and compact widths with the Harbor fixture. Native phone and real-project acceptance remain open. [v0.1.0](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.1.0) · [Verification](README.md#verification)

## Delivery milestones

| Priority | Proposed increment | Acceptance |
| --- | --- | --- |
| **Released · 1. Planning and Discover** | Shipped in `v0.1.0` and verified from the public Git tag on an isolated host. | Finish the native phone and real-project acceptance checklist. [Manual acceptance](README.md#manual-acceptance) |
| **Released · 2. Connect the first trace** | Navigate from a task to its feature, decision, and cited finding, then back to the linked tasks and human acceptance. [Trace PR](https://github.com/bearyjd/paseo-etat-major/pull/12) | Run the real-project pilot below on web and phone. Cover a rejected alternative, a missing citation, and a merged task awaiting acceptance. |
| **Next · 3. Show what a milestone needs** | Add a compact Now/Next/Later view with milestones, blockers, and open acceptance items. Review the proposed Planning export extension upstream so the client can reuse État-major's milestone and dependency semantics. [Milestone export proposal](docs/MILESTONE-EXPORT.md) | A reviewer can pick the next milestone, name the dependency holding it up, and inspect the remaining evidence from phone or web. Stale or partial recordings cannot make a milestone appear verified. |
| **Later · 4. Connect code and existing sessions** | If the trace pilot shows demand, add a feature-to-component inspector using versioned upstream recordings. Separately validate an explicit open-existing-session action with the supported Paseo SDK and host-side authorization. [Upstream Understand MVP](https://github.com/bearyjd/etat-major/blob/main/docs/UNDERSTAND-MVP.md) | A matching recording shows the component and revision, while stale or missing recordings explain the gap. A session action opens only an authorized existing session and can return to the original task. |

The plugin remains a read-only consumer of bounded, versioned exports. Work on live evidence collection or release-tag correlation starts with an upstream contract and a concrete pilot need. Issue synchronization, workspace writes, agent scheduling, and transcript capture are outside this roadmap. [Plugin security model](https://github.com/bearyjd/paseo-etat-major/blob/main/SECURITY.md) · [Upstream delivery roadmap](https://github.com/bearyjd/etat-major/blob/main/docs/DELIVERY-ROADMAP.md)

## Pilot and decision criteria

[Trace pilot runbook](docs/TRACE-PILOT.md) includes the case selection, timing sheet, and latest rehearsal result.

Use one real project with an approved decision, a rejected alternative, and tasks with different evidence states. Ask a maintainer and a second reviewer to find the rationale, show the strongest available proof, and name the unresolved acceptance item. Time the same exercise in their current workflow and in the plugin. Use different but comparable tasks for the second pass to reduce recall bias.

Proposed gate for expanding beyond the trace: both reviewers answer all three questions correctly without assistance, the plugin reduces median time by at least 30%, and neither reviewer mistakes missing evidence or a merged PR for human acceptance. Record times and misreads locally. If the pilot misses the gate, improve navigation and evidence labels before adding more views.
