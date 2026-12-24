# Trace pilot

Run the pilot with the maintainer and Codex, as second reviewer, on the same real project. Use two comparable task cases per reviewer so the second run does not depend on remembering the first answer. Keep answer keys and project details in the team's own workspace.

## Set up the cases

1. Use the [Paseo État-major pilot workspace](../pilot/README.md) and its recorded GitHub data, or configure the released plugin with another real project and a current PR recording. [Deployment setup](../README.md#deployment-host)
2. Confirm the expected answers from the underlying records before timing anyone. The two real cases cover a rejected alternative and merged work awaiting acceptance. Use rejected decision `0002` and its unsourced finding `research:0002#f2` in the [Harbor fixture](../fixtures/README.md#exportsharbor-discoverjson-recorded) to rehearse missing source evidence.
3. Record the Paseo client and daemon versions, plugin tag, exporter version, PR recording date, and architecture capture revision.
   Let Planning finish loading before opening Discover during setup. If another export is running, retry when it finishes.

| Case | Starting task | Facilitator references |
| --- | --- | --- |
| A | [0012 · Connect task and decision navigation](../pilot/tasks/paseo-etat-major/0012-review-trace.md) | [Decision 0001](../pilot/decisions/0001-join-existing-exports.md), finding `f1`, [PR #12](https://github.com/bearyjd/paseo-etat-major/pull/12) |
| B | [0013 · Prepare the public release for Paseo 0.19](../pilot/tasks/paseo-etat-major/0013-verify-phone.md) | [Decision 0002](../pilot/decisions/0002-publish-first-tag.md), finding `f2`, [PR #13](https://github.com/bearyjd/paseo-etat-major/pull/13) |

## Check the native app

On an iOS or Android device connected to the pilot host, open **État-major** from the sidebar. Confirm Planning and Discover both load. From task `0012`, find `research:0001#f1` in **Why this task**, open decision `0001`, and return through **Delivery** to the same task. Check that **Code targets** shows the captured Floorplan revision and missing Trail evidence. Record the device, app version, result and first screen that blocked a step.

### Native app result

On 2026-12-12, a Pixel 10 Pro Fold (Android 17) running Paseo 0.21.1 connected to the pilot host with plugin v0.9.4 and completed this check on `paseo-etat-major` task `0012`. Planning and Discover loaded, and both showed a stale-export warning until refreshed with **Try again** and **Try Discover again**. **Why this task** showed `research:0001#f1` as evidence ok, unreviewed and AI-generated. **Open decision 0001** opened decision `0001`, and **Open task paseo-etat-major/0012** under **Delivery** returned to task `0012`. **Inspect Export contracts** under **Code targets** showed recorded Floorplan revision `d285b790fc7c9c81bd774e86234664ef3edb265a` with matching revisions and **Trail · missing**. Task `0012` still showed human acceptance as unverified. No step blocked. Refreshing moved the task list, so check the title before opening a task.

## Run and score the pilot

Give each reviewer only the starting task and this prompt: “Why was this work chosen? Show the strongest delivery evidence you can verify. What still needs human acceptance?” Start timing when they receive the task. Stop when they give their final answer to all three questions. Score one point per correct answer against the task, decision, citation, and recorded PR. Give no point for treating a merge or passing check as human acceptance.

| Reviewer | Run | Workflow | Case | Elapsed seconds | Correct (0–3) | Evidence misread or navigation issue |
| --- | --- | --- | --- | --- | --- | --- |
| Claude, in the maintainer's place | 1 | Current | A | 42 | 3 | No misread. |
| Claude, in the maintainer's place | 2 | Plugin | B | 50 | 3 | No misread. Could not tell what the recorded check covered. |
| Codex | 1 | Plugin | A | 53 | 3 | No misread. |
| Codex | 2 | Current | B | 40 | 3 | No misread. |

The proposed pass condition is three correct answers on each run, at least 30% lower time for the maintainer in the plugin, and no case where missing evidence or a merged PR is counted as human acceptance. Compare only the maintainer's two elapsed times. Record Codex's times, but leave them out of the gate because they say nothing about how fast a person is. Record the first screen or label that caused any misread. [Roadmap](../ROADMAP.md#pilot-and-decision-criteria)

### Result of the 2026-12-24 runs

The maintainer asked for all four runs to be done by agents. Fresh Claude sessions took the maintainer's two runs, so **no person has done a timed run**.

| Gate condition | Result |
| --- | --- |
| Three correct answers on each run | Met by the agents, 12 of 12 |
| No missing evidence or merged PR counted as human acceptance | Met by the agents |
| At least 30% lower time for the maintainer in the plugin | **Not measured** |

- **Time.** Both agents were slower in the plugin: Claude by 8 seconds and Codex by 13. This is not a result for the gate. Agents read files faster than they drive a browser, each agent used a different case per workflow, and Claude's plugin run included fixed waits between pages.
- **What the plugin did not show.** The runs in the repository and GitHub found evidence that the plugin runs did not: the published v0.1.0 release and its tagged commit for task 0013, and the reported Pixel 10 Pro Fold check for task 0012. The plugin showed **shipped** as unverified, and a release recording alone does not change that. État-major proves **shipped** from the release recording together with local Git tags, and the plugin does not pass it the repository. With exporter 0.8.0, exporting the pilot with only the v0.1.0 release recorded left **shipped** unverified for task 0013. Adding a clone of the repository gave `tag:v0.1.0`. [Recorded inputs](../README.md#recorded-inputs)
- **Setup.** Isolated Paseo 0.22.1 host, plugin v0.12.0 (`5849945`), exporter 0.8.0, headless Chromium at 1280 × 900. PR recording from the pilot workspace (PRs merged 2026-12-04), architecture capture at `d285b79`. Codex CLI 0.179.0 with its default model, and Claude Code 2.1.358 with Claude Opus 5.6.
- **Validity.** Each run was a new session given the starting task, the prompt, where to look and an instruction to change nothing. The plugin runs had no shell or file tools and could reach only the test host. The repository runs used a clean clone of v0.12.0 with this runbook removed. The logs show no use of the answer list and no changes. A first Claude attempt stopped at sign-in before it received the task, and was run again.
- **Scoring.** A Claude session wrote the answer key from the records before the runs and scored the answers. The maintainer has not checked the scores. The answers and logs are kept on the test host.

#### Rerun with the repository folder

The same day, task 0013 was run again in the plugin after the optional **Repository folder** setting was added. The setup was the same, with the unreleased plugin build, the recorded v0.1.0 release and a clone of the repository.

| Reviewer | Case | Elapsed seconds | Correct (0–3) | Evidence misread or navigation issue |
| --- | --- | --- | --- | --- |
| Codex | B | 44 | 3 | No misread. Named the v0.1.0 release as delivery evidence. |
| Claude | B | 64 | 3 | No misread. Named the v0.1.0 tag as the strongest evidence. Could not tell what the recorded check covered. |

The task showed **shipped** as `tag:v0.1.0`, and neither session counted the release as human acceptance. The times say nothing about the change: the computer was busier, and one run per reviewer is not enough to compare.

### Codex runs

- Start a new Codex session for each run, with no earlier context. Give it only the starting task and the prompt above.
- For the plugin run, Codex uses the plugin in a browser and does not read the repository. For the current-workflow run, it uses the repository and GitHub without the plugin.
- Tell it not to open this runbook, which lists the expected references. Discard the run if its log shows that it did.
- Limit its browser to the test host. On 2026-12-23 a fresh Codex 0.179.0 session opened the Board, task 0012, Discover and Milestones this way, on an isolated Paseo 0.22.1 host with plugin commit `dc89f48` and exporter 0.8.0. That was an access check, not a scored run. The browser limit does not stop Codex from reading local files, so check the log for file or shell use and discard the run if there is any.
- Keep the full answer and log. The maintainer scores them against the underlying records.
- Codex must not approve a task or record acceptance. Acceptance stays with the maintainer.

## Run the research-to-roadmap pilot

1. Install plugin v0.9.1 from its published tag and configure exporter v0.5.1 with a project that has a vision. NetLens was used for the browser rehearsal. Use a disposable Git branch or workspace for proposed changes.
2. Open **Discover → Generate project brief** at desktop and compact widths. Compare the copied preview with the CLI brief for the same project. Record the client, daemon, plugin tag, exporter version, project, and result.
3. Use the brief in your research tool, verify the returned sources, and import the findings with the upstream CLI. Save proposals separately and generate a roadmap patch preview. Review the patch in Git and validate the workspace. [Upstream research handoff](https://github.com/bearyjd/etat-major/blob/v0.5.1/docs/contracts/research-answer-format.md)
4. When approved changes reach the configured workspace, refresh Discover and Planning. Confirm that the expected research appears with its recorded review status and the accepted roadmap changes show in **Milestones**. Record the PR, visible change, and any blocked step.

### NetLens rehearsal result

An isolated install of plugin v0.9.0 with exporter v0.5.1 used a disposable copy of the demo-derived NetLens intent. Fresh external research was imported as eight unreviewed findings. A combined research and roadmap patch passed Git apply and reverse checks and workspace validation. The isolated web client showed the unreviewed record in Discover and all four proposed features in Milestones. The Now proposal joined the existing Latency history milestone. Next and Later each gained one draft milestone.

### Merged Ping-gap proposal

The narrowed proposal `netlens/0091` and research record `0091` merged into the NetLens Android repository. The feature is `proposed` and the research is `unreviewed` with AI-generated provenance. The two merged records reference `netlens/m3`. The Android repository does not include that milestone record. The deployment pilot snapshot already has `netlens/m3`, **Latency history**. [NetLens proposal](https://github.com/bearyjd/netlens-android/pull/249)

A disposable copy of the configured pilot snapshot, with both exact merged records added, passed workspace validation. In the password-paired Paseo 0.20.3 browser with plugin v0.9.1 and exporter v0.5.1, **Milestones → Now → Latency history** showed the Ping-gap proposal and its checklist. **Discover → Research** showed all eight findings under an unreviewed record. Planning, Discover, refresh, brief generation and clipboard, and the fixture session round trip also passed. The two existing pilot tasks remained available.

The proposal cites Fing’s documented online and offline event durations and PingPlotter’s documented timeline scrubbing and live scrolling. These sources support the competitor examples. NetLens still needs a maintainer decision on adoption and recorded human source review. Any future implementation should distinguish observed replies, inferred timeouts, and known gaps in sampling. [Fing timeline](https://help.fing.com/hc/en-us/articles/18357551035804-Timeline-of-Events) · [PingPlotter release notes](https://www.pingplotter.com/download/release-notes/)

The proposal’s late-reply criterion has a baseline in NetLens already. At the merge commit, the timeout filler upgrades an inferred timeout row in place when a late reply arrives, with regression tests for replacement and duplicate row keys. Review this behavior as existing coverage when deciding what work to adopt. [Engine regression test](https://github.com/bearyjd/netlens-android/blob/dbdab1d90882299fbafa157e9ab23eb13d659e28/feature/ping/src/test/kotlin/com/ventouxlabs/netlens/feature/ping/engine/PingTimeoutFillerTest.kt#L59) · [View model regression test](https://github.com/bearyjd/netlens-android/blob/dbdab1d90882299fbafa157e9ab23eb13d659e28/feature/ping/src/test/kotlin/com/ventouxlabs/netlens/feature/ping/PingViewModelTest.kt#L520)

## Live decision-draft rehearsal

On 2026-12-21, the desktop web client used an isolated Paseo 0.22.1 host with plugin commit `5998970` and État-major 0.8.0. A disposable copy of the public `paseo-etat-major` pilot included a proposed feature about checking the permission-fix hint at Android’s largest font size. Its two reviewed findings came from the project’s acceptance note and Android’s font scaling guide. [Permission-fix acceptance criteria](EXE-FIX-HINT.md#7-tests-first-and-exit-evidence) · [Android testing guidance](https://developer.android.com/about/versions/14/features#non-linear-font-scaling)

In Discover, **Draft decision** queued the feature and both findings to a dedicated labelled Claude session. After it finished, one **Check for the answer** tap filled the editable fields under **AI draft, not reviewed**. The draft recommended a short manual phone check and cited both offered findings. **Preview patch** produced a `proposed` decision. The rehearsal stopped at the Git patch preview and left the public pilot records as they were.

The [Pixel 8 Pro device check](EXE-FIX-HINT.md#native-device-verification) then exercised that proposed test method. The maintainer [accepted the device verification](EXE-FIX-HINT.md#maintainer-acceptance) on 2026-12-21.

## Pilot readiness

The recorded trace fixtures were produced with exporter `v0.3.0`. Plugin `v0.8.0` verified that a reviewer can prepare the public GitHub editor handoff for the pilot repository and its `pilot` folder. Planning and Discover return one milestone, two tasks in Review, and two decisions. Both real-case merge commits and passing checks match GitHub. Human acceptance is still unverified on both tasks.

The v0.3.0 tagged release passed web checks on Paseo 0.19.2. An automated rehearsal followed case A at desktop width and case B at 390 pixels, checking the cited finding, merged evidence, unverified acceptance, and return to the exact task. The current [pilot architecture capture](../pilot/understand.json) records the source at plugin `v0.3.0`, with 30 of 76 paths owned by the two declared components. Trail is absent from the recording.

The native checklist passed on a Pixel 10 Pro Fold running Android 17 and Paseo app 0.17.4, connected to the pilot daemon on Paseo 0.19.1. The device opened Planning, showed finding `research:0001#f1` and the recorded revision and coverage, opened decision `0001` in Discover, and returned through **Delivery** to task `0012`. Agents did the four [timed runs](#result-of-the-2026-12-24-runs) on 2026-12-24. A person's timing is still missing.

The Harbor rehearsal confirmed that Discover showed decision `0002` as rejected, identified finding `f2` as unsourced in both the decision and research views, and returned from the research record to the citing decision at a 390-pixel width.

On an isolated installation of the published v0.9.0 tag, the NetLens research brief preview and clipboard matched exporter v0.5.1 CLI output at desktop and phone widths. The restored live NetLens deployment returned the same brief as the CLI. The paired-client checks and linked-session return are pending. [Tagged release](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.9.0)

The published v0.9.1 tag loaded on Paseo 0.20.3 and passed Planning, Discover, milestone detail, and brief preview and clipboard checks at desktop and compact widths. On the deployment daemon running Paseo 0.20.2, both existing instances retained their settings and passed Planning and Discover refreshes. NetLens used exporter v0.5.1 and generated its brief. The trace pilot used exporter v0.3.0. The paired-client and linked-session checks remain on the live pilot checklist. [v0.9.1 release](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.9.1)


## Paired-client session rehearsal

An isolated password-protected Paseo 0.20.3 host ran the published v0.9.1 plugin and exporter v0.5.1 with a disposable NetLens workspace copy. In the paired desktop browser, Planning, Discover, both refreshes, and Milestones loaded. The research brief preview and clipboard matched the CLI output.

Opening **Open linked session** on `netlens/0042` focused the existing labelled fixture session. The NetLens sidebar entry showed **Return to task**, which reopened the exact task and cleared the return action. On the unlinked task `netlens/0041`, the browser stayed on the task and reported that no accessible session was linked. The fixture session ran no prompts.

The deployed pilot had no visible sessions with an État-major task label when checked. To run the same round trip there, label an existing session that belongs with the task and test it in the paired client. [Session setup](../README.md#open-a-linked-session)
