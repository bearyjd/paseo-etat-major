# Client screens and trace

| Surface | Files | What to follow |
| --- | --- | --- |
| Sidebar | [`index.client.tsx`](../../index.client.tsx), [`summary-store.ts`](../../client/summary-store.ts) | The row shows the configured project name. Planning publishes project-scoped counts, and the row passes the selected project's pending session return as a task parameter. |
| Planning | [`PlanningScreen.tsx`](../../client/PlanningScreen.tsx), [`view-model.ts`](../../client/view-model.ts) | Select a lane, open a task, and inspect its seven evidence fields and human acceptance. |
| Discover | [`DiscoverView.tsx`](../../client/DiscoverView.tsx), [`DiscoverBoard.tsx`](../../client/DiscoverBoard.tsx), [`discover-view-model.ts`](../../client/discover-view-model.ts) | Select decisions or research, then open a record for rationale, citations, or findings. |
| Project research brief | [`ProjectResearchBrief.tsx`](../../client/ProjectResearchBrief.tsx) | Discover uses the settings revision to reset the board when the configured project changes and sends that revision with the generate request. The brief appears as selectable plain text. **Copy brief** invokes the app clipboard, and closing the preview discards pending copy feedback. |
| Milestones | [`MilestoneView.tsx`](../../client/MilestoneView.tsx), [`RoadmapLanes.tsx`](../../client/RoadmapLanes.tsx), [`RoadmapTimeline.tsx`](../../client/RoadmapTimeline.tsx), [`roadmap-chart-model.ts`](../../client/roadmap-chart-model.ts), [`roadmap-view-model.ts`](../../client/roadmap-view-model.ts) | Use the shared Planning snapshot to group milestones by horizon, inspect blockers and acceptance, and open a task. |
| Brainstorm | [`BrainstormWalk.tsx`](../../client/BrainstormWalk.tsx), [`BrainstormSteps.tsx`](../../client/BrainstormSteps.tsx), [`brainstorm-model.ts`](../../client/brainstorm-model.ts) | The walk holds its draft in component state only, loads Planning then Discover for context, and shows the patch or refused field with the notes. |
| Code targets | [`FeatureArchitecture.tsx`](../../client/FeatureArchitecture.tsx), [`architecture-view-model.ts`](../../client/architecture-view-model.ts) | Inspect declared components from Planning or the task trace. Resolve unique qualified IDs, show summary review and recorded revision gaps, and join inventory counts by ID and declared paths. |
| Session handoff | [`TaskSessionAction.tsx`](../../client/TaskSessionAction.tsx), [`session-handoff.ts`](../../client/session-handoff.ts) | Resolve one visible session using the selected host's Paseo SDK and the task label. Navigate with Paseo's agent action and keep the task ID in memory for the sidebar return. |
| Task review | [`TaskReviewWorkflow.tsx`](../../client/TaskReviewWorkflow.tsx), [`TaskReview.tsx`](../../client/TaskReview.tsx) | Reopen or refresh a linked review PR, then show the actions that fit its state. Preview and copy a patch, prepare a public GitHub editor handoff, or publish a draft PR from tasks in Review. |
| Task acceptance | [`TaskAcceptance.tsx`](../../client/TaskAcceptance.tsx) | Show authored criteria on tasks in Review and Done, with attribution when Planning records acceptance. |
| Settings | [`SettingsPage.tsx`](../../client/SettingsPage.tsx), [`settings-def.ts`](../../client/settings-def.ts) | Save the host-scoped paths and project with the settings revision. [`server/settings.ts`](../../server/settings.ts) validates the saved values. |
| Shared presentation | [`use-export.ts`](../../client/use-export.ts), [`styles.ts`](../../client/styles.ts), [`controls.tsx`](../../client/controls.tsx) | Discover and the trace sections use the shared export hook. Planning and the hook share `settleLoad`, which preserves the last successful view on a failed manual refresh. Controls and colors follow the host theme. |

## Trace navigation

1. Open a task in Planning. **Why this task** loads Discover through its existing RPC and shows the feature, decisions, and cited findings. **Open decision** takes the user to the matching decision.
2. Open a decision in Discover. **Delivery** reads the Planning export and shows linked tasks, recorded evidence, and human acceptance. **Open task** returns to that task in Planning.
3. Open a research record in Discover to see the decisions that cite it.

[`TraceSections.tsx`](../../client/TraceSections.tsx) loads the other view's export and exposes its freshness and retry state. [`trace-view-model.ts`](../../client/trace-view-model.ts) joins records and preserves uncertainty. [`links.ts`](../../client/links.ts) restricts navigation to valid IDs and requires a unique match. [`TraceBoards.tsx`](../../client/TraceBoards.tsx) renders the joins. Missing and duplicate records are surfaced in the UI. An unavailable export leaves related links unknown.

The view models use [`shared/sanitize.ts`](../../shared/sanitize.ts) before display. Source URLs are selectable plain text. [Trace screen tests](../../tests/trace-screen.test.ts) and [trace view-model tests](../../tests/trace-view-model.test.ts) cover navigation and evidence. [Theme tests](../../tests/theme-usage.test.ts) check host colors.
