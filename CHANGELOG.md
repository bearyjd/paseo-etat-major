# Changelog

The entries below describe the changes shipped in each public plugin tag. [GitHub releases](https://github.com/bearyjd/paseo-etat-major/releases) · [Roadmap](ROADMAP.md)

## Unreleased

- **Start a proposal from a reviewed finding.** A finding in a `reviewed` research record in Discover now offers **Draft from this finding**. An unreviewed or superseded record says why it does not. Brainstorm opens on Proposals with the finding shown and a short form for a feature, or for a milestone and its first feature, with the citation already linked. The citation goes on the feature because a milestone record holds no research links. État-major still builds the patch, and the plugin shows it only when it contains the citation. **Prepare patch** and **Create draft PR** first run a new Discover export and refuse if the record lost its review or the finding changed. Text already in Proposals, or links ticked for it, are replaced only after you say so, and **Close brainstorm** returns to the same finding. Nothing is sent or written by opening or filling in the form.
- **A merged change that has not reached the workspace is now shown.** After a pull request made with **Create draft PR** is merged, **Needs you** keeps a row for it until the workspace on the host has the change, for every kind: task reviews, milestone edits, decisions, source reviews, Brainstorm patches, and acceptance and dependency edits. The row says to pull the workspace on the host and tap **Refresh**. A tap opens the record inside the plugin, and after the pull and **Refresh** the same place shows the new data; a new decision or research record that is not in the export yet opens by itself once it is. The task and milestone pages say the same, and a milestone is paused for every kind of edit until its merged change arrives, not only for a move. A later edit of the same record is no longer mistaken for a missing pull, and a record renamed on GitHub is still followed. When the plugin cannot tell, it says so. It compares Git hashes of the record's files with read-only GitHub requests; it never pulls or writes. **Refresh** on the Board now also reads research and decisions again, and a **Refresh** in Discover updates the Board's list when you return.
- **Needs you follows every proposal.** Decision, source review, Brainstorm, acceptance and dependency drafts made with **Create draft PR** are now listed in **Needs you** while their pull request is a draft or open, beside task reviews and milestone edits. A tap opens the pull request on GitHub. A status that cannot be read is listed as such, never as merged or closed. A merge is not shown as acceptance. There is still one check per Planning refresh, with no retry or polling, so a new proposal shows after the next **Refresh**. Pull requests published before this change are not listed. If the link cannot be saved, the screen that published the draft says so.
- **Acceptance and dependency edits can end in a draft pull request.** When draft publishing is configured, **Edit task acceptance and dependencies** and **Edit feature acceptance** offer **Create draft PR** beside **Copy Git patch**, through the same publisher as milestone edits. It takes its own tap after the patch and the repository are shown, and publishes only that one file: the patch is prepared again and refused if the record, the edit or the destination changed, or if the patch would touch anything but the edited lists. A retry finds the same branch and pull request. Changing the form now drops the old preview, and long items and large text no longer run past a phone screen.
- In the milestone detail, each acceptance item row and each feature card now shows the feature's id and title, so you can tell which card an item belongs to. A feature without a title shows its id once. Display only.
- **Discover can generate a feature comparison or a market brief** (exporter 0.9.0 or newer, which is not released yet). Beside **Generate project brief**, choose **Competitors and roadmap** (the current brief, still the default), **Feature comparison** or **Market**. Preview, **Copy brief** and **Send to session** work as before: choosing a kind asks and sends nothing, and sending still needs its own **Send brief** tap after the full text is shown. The kind is one of three fixed values, checked at the RPC and again in the runner, and each maps to one fixed argument. Exporters from 0.5.1 to 0.8.x keep the current brief and Discover says what the other two need. Exporters older than 0.5.1 are still refused for every project brief, and Discover now says so instead of saying the project brief works. The Brainstorm brief step keeps the current brief only.
- The plugin now accepts exporters `>=0.1.0 <0.10.0`, and the project research brief `>=0.5.1 <0.10.0`. Checked against État-major's default branch, a development build at commit `2e7e40e` and not a tagged release. It still reported `0.8.0`, so only the version string was faked. Its three briefs and the import preview of a comparison answer are recorded in `fixtures/exports/0.9-dev-*`; its Planning, Discover and Understand exports of the fixtures were byte for byte the same as the 0.7.0 recordings.
- The milestone detail lists the acceptance items of its features, each with its id and feature, beside the milestone's checkpoints, each with its id, proof type and state, for a person to compare. The records do not link the two, and the plugin derives no link. The view says when the export left data out. It needs no exporter update.
- Discover can draft a proposed decision from a feature and reviewed findings. With reviewed findings, Draft decision queues the prompt in the uniquely labelled session. Check for the answer reads a matching decision reply into editable fields before Git review. Copy and paste remain available. Project briefs still read no reply.
- The **Needs you** card now warns that an evidence source is not connected even when it lists other rows. It used to warn only when the list was empty, so a single research row could hide that PR or release evidence was never read. Found on a Pixel 8 Pro with the pull requests file cleared.

## 0.11.13 (2026-12-20)

- **Works with Paseo 0.22.** The plugin was built against Paseo plugin SDK 0.19.1 and declared support only below Paseo 0.22.0, so Paseo 0.22 refused to load it. It now builds against SDK 0.22.1 (`@getpaseo/client`, `@getpaseo/plugin` and `@getpaseo/protocol`, all pinned to the same version) and declares Paseo `>=0.17.4 <0.23.0`. The lower bound is unchanged because État-major uses no API added after SDK 0.19.1, and every SDK symbol it imports has the same type in 0.19.1 and 0.22.1. The one API change that touched the plugin is that a workspace can now belong to no project: the Command Center item **État-major for this workspace** then opens État-major without a project folder instead of passing a null one. Verified without a Paseo 0.22 daemon: type check and the full test suite pass against SDK 0.22.1, and the published 0.19.1 and 0.22.1 type definitions were compared. Not verified: loading, Planning, Discover, refresh and Send to session on a live Paseo 0.22 daemon or app, and any behaviour change inside 0.22 that its type definitions do not show; the host this was prepared on still runs Paseo 0.21. This build also carries the simplified-UI changes first shipped as 0.11.12.

## 0.11.12 (2026-12-19)

- This is a walk build for the owner, not the pilot build: it holds the first slices of the simplified UI, which are kind and id on the Needs you rows, one tab bar and one Refresh, and a task screen ordered into why, evidence and what needs a human. The content, the row set and the review actions are unchanged.

- **The task screen now answers three questions in order.** A task opens with **Why this task** (feature, decisions and cited findings, as before), then **What the evidence shows**, then **What still needs a human**; before, the actions and evidence came first and the reason came last. The evidence block now says what its count counts, for example "0 of 7 evidence steps verified. Verified: none. Not verified: generated, committed, tested, reviewed, merged, shipped, accepted.", marks each of the seven steps verified or not verified, and keeps the human acceptance state and the "Merged is not accepted" line. The human block says that acceptance is a separate human record and that a merged pull request or a delivered state is not human acceptance, shows the acceptance criteria before the buttons, and then the review PR status, the linked session and the Approve, Reject and Request rework actions with their next steps exactly as before. Nothing was removed or collapsed. Order and wording only: no new request, setting, stored state or export field; the Needs you card, tab bar, board, Discover and Milestones are unchanged.
- **One tab bar and one Refresh.** Every page now opens with the same bar: **Board** (the old Planning page), **Discover**, **Milestones**, **Brainstorm** and a **Settings** gear. The selected tab is bold and underlined and reported as selected to screen readers; every tab is at least 48 high and the bar fits one row at 360 wide. The six identical header buttons are gone. **Switch project** now sits under the project name, and while an export runs it says "Waiting for the export to finish." Each page has one reload button, **Refresh** (it reads **Try again** while the page shows an error, as the error hints say); the in-app hints that told you to tap Try again after a merge or when an export is old now say Refresh. The Brainstorm walk still shows no tab bar, only its own Close, so a tap cannot discard its draft. Navigation only: no new request, setting or stored state, and what each page shows is unchanged. The Milestones tab waits until the board has loaded, as the old button did.
- **Rows on the Needs you card show which record they are.** Under each title the row now shows the record's id in the form the rest of the app uses (`netlens/0093` for tasks and features, `0093` for research and decisions, `#17` for a proposal PR), with the decision date or the research finding count when the Discover view already has it, and the chip names the kind of record (Task, Feature, Decision, Research, Proposal, Records error) instead of repeating the reason, so three rows titled alike can be told apart. Each row's spoken label reads kind, id, title and reason. Display only: the rows, their order, reason text and tap behaviour are unchanged, and no export, schema or RPC changed. ROADMAP no longer calls v0.11.10 the frozen pilot build.

## 0.11.11 (2026-12-19)

- **A refused executable now shows the fix for its permissions.** When the refusal is "writable by others" or "a parent directory is not trusted", the error shows two fixed lines to copy, `chmod -R go-w <the folder that holds your etat-major install>` and `find <that folder> -perm /022 -not -type l`, with a **Copy commands** button, and the same lines appear under the Executable field in Settings. You fill in the folder and run them in your own terminal; nothing in the plugin runs them. "Writable by others" also says to create the environment under `umask 022` next time, and an owner refusal says to install the exporter as the user that runs the Paseo daemon, with no command. It shows wherever the refusal is shown (Planning, Discover, the trace sections, Brainstorm and the brief card). The text is constant, so no path, user or system error is shown; the refusal itself, the validator and what it accepts are unchanged. This implements option A of `docs/EXE-FIX-HINT.md`; option B (a command built from your path) is not built. Not yet checked by a person on a phone at the largest font size.

- **The project brief failure card says who fixes the error.** When **Generate project brief** fails, the card now says whether Settings or the host fixes it, with the same sentences as the other error cards. **Open Settings** shows on Discover only for problems a Settings field can fix (not set up, executable path, workspace path, the recorded-file fields, an executable that is not etat-major); host-only problems say "This is fixed on the host." with a documented check and show no button. In the Brainstorm research brief step, which has no path to Settings so a draft is not lost, a Settings-fixable error says to close the brainstorm to open Settings. The old "Check the project's vision and run the CLI for details." line is gone. Wording and one existing button: no new RPC, stored state or control; no path, user id or system error is shown.

## 0.11.10 (2026-12-18)

- This build changes wording and layout only: what happens next after a patch or draft PR, patch screens that put the action first, Brainstorm saying what each step feeds, and setup errors saying who fixes them. It does not change which records or rows appear.

- **Setup errors and linked-session dead ends say who fixes them.** Each error card now says whether Settings or the host fixes the problem. **Open Settings** shows on Planning and Discover (on the first-load error and on the failed-refresh banner) and on the task and decision trace sections only for problems a Settings field can fix (not set up, executable path, workspace path, the three recorded-file fields, an executable that is not etat-major); host-only problems (exporter version, permissions, ownership, workspace or exporter failures, an unreachable plugin host) open with "This is fixed on the host." and name only a check the README documents, such as `etat-major --version` or `git pull`, and show no Settings button. In the Brainstorm context step, which has no path to Settings so a draft is not lost, a Settings-fixable error says to close the brainstorm to open Settings. The closed set of refusal reasons is unchanged and no path, user id or system error is shown. When **Open linked session** finds no session, the message gives the README labelling command with the task's id and says the screen stays on the task; the sidebar entry now reads **Return to task 0003** (the task number). Wording only: no new control, RPC or stored state, and the executable trust check is unchanged.

- **Brainstorm says what each step feeds.** Under the step title, one line now says what the step contributes: Import findings and Link findings "Goes into the patch" (the import once previewed, the links as research links), Proposals "Goes into the patch. Needed to prepare it.", Approaches, Questions and Why this order "Notes only, not in the patch", What exists and Research brief "Reference only", and the Patch step names what it is built from. "Optional" marks the steps that can be skipped and still prepare a patch. `tests/brainstorm-ui.test.ts` fills every field with a marker and checks each line against what the walk sends to the patch builder and what the notes contain. Import findings now shows **Copy import patch** and its answer before the patch (still visible and selectable), and a copy failure notice on either Brainstorm screen stays visible if its patch or preview goes away. The draft is still not stored. No new control, RPC or stored state.

- **Patch screens: action first, answer beside it.** On the task review, milestone move and edit, record edit, Brainstorm, source review and Decision patch screens, the action (**Create draft PR** when publishing is configured, else **Copy Git patch**) now comes before the patch text, with **Copy Git patch** after it, and the answer (for example **Git patch copied.**) and the next-step text sit directly under the buttons instead of below a long patch. In Brainstorm the copy confirmation is now under **Copy Git patch** (or **Copy notes**), not below the **Your notes** card. The patch stays visible and selectable by default. Layout only: no action, wording of the patch or text of the notes changed, except that Brainstorm's draft PR sentence now says the diff is below. No new control, RPC or stored state.

- **Next-step text after a patch or a draft PR.** After **Create draft PR** (task review, milestone, Brainstorm) the screen says to merge the pull request on GitHub, pull the workspace on the host, then tap **Try again**. After **Copy Git patch** it names `git apply --check` and `git apply` (Brainstorm adds `etat-major workspace validate`) and the same pull and **Try again**. Nothing is shown before the action, and the text states no result: it does not say a merged pull request is human acceptance, and it does not claim to know whether the host pulled. The **Review task** card now says that each choice only prepares a Git patch and does not change the workspace. No new control, RPC or stored state.

## 0.11.9 (2026-12-18)

- Checked the plugin against État-major's default branch (a development build at commit `211bdea`, which still reported `0.7.0`; only the version string was faked): the exact commands the runner runs for Import findings, Link findings, source review and Decision proposal all produced patches that the plugin accepts. Added recordings of those patches (labelled as a development build, not a tagged release) and `tests/exporter-0.8-compat.test.ts`, which also checks that 0.8.0 exporters run every 0.8.0 feature, 0.7.x ones get the plain message, and 0.9.0 and 1.0.0 are refused. The accepted range was already `>=0.1.0 <0.9.0` (brief `>=0.5.1 <0.9.0`); corrected two stale range lines in the README and the exporter code map. No behaviour change, no version bump. The tagged État-major v0.8.0 is the same source: the only change under `src/` between that commit and the tag is the `__version__` line.

- **Send to session on the project brief** (Paseo 0.18.2 or newer). On a generated brief, **Send to session** finds the one session labelled `etat-major-research=<project>`, shows the full brief and the target, and sends it only when you tap **Send brief**, queued behind any running turn. No env or credential is passed, no session is created, no reply is read and nothing runs in the background. No labelled session shows the `paseo agent update` command to label one, and a rejected send falls back to **Copy brief** and **Open session**. The plugin still supports Paseo `>=0.17.4 <0.22.0`; only sending needs 0.18.2, the release that lets a plugin queue a message from a non-agent sender, and older hosts keep Copy brief. `tests/guard.test.ts` allow-lists exactly one module, `client/research-send.ts`, for the send. No exporter change is needed: the brief is the existing project brief.

- **Discover can record a human source review and propose a Decision** (exporter 0.8.0 or newer). On a research record, **Record a source review** takes the reviewer name and review date that you type (nothing is prefilled), the evidence class you chose for each finding with a source URL, and, for a source with no recorded date, the publication date you found. **Preview patch** runs `etat-major research review propose` and shows the patch with **Copy Git patch**. **Propose a decision** on the Discover screen takes the question, chosen option, rationale, alternatives and research references, and runs `etat-major decision propose`. Neither patch ever sets a record to `reviewed`, writes `decided_by` or `decided_on`, or approves anything: the plugin checks that the returned patch changes only that one record, keeps its status and body, and carries the name and date you typed (or, for a Decision, is one new `proposed` file). You set the status and record the decision yourself where you apply the patch. With draft publishing configured, **Create draft PR** publishes exactly the previewed patch on its own tap; it never merges. Older exporters get a plain message and keep every other behaviour.
- New RPCs `etat-major.research.review-prepare`, `etat-major.research.review-create-draft`, `etat-major.decision.prepare` and `etat-major.decision.create-draft`. No new dependency and no new process other than the runner's.
- Link findings now splices the links into the pasted proposals instead of re-serialising them, so big integers, escapes and formatting are kept. A workspace that cannot be copied for the link check now says why (`workspace-too-large`) instead of the generic connection message.

- **Brainstorm now has Import findings and Link findings steps** (nine steps in all). Paste a research answer and preview `etat-major research import --preview`: the patch, the research id and the findings it lists, with **Copy import patch**. Then tick which findings support each proposed feature; the plugin writes `research:<id>#fN` links into the proposals it sends to `research roadmap-preview`, which it checks against a private copy of the workspace that already holds the previewed research. The Patch step shows and copies the import patch followed by the roadmap patch.
- **Create draft PR for the combined patch**, only when draft publishing is configured, after the full diff is shown, for the unchanged preview. It adds new files only and never merges, reviews a finding or records a Decision.
- These steps need exporter 0.8.0 or newer and give a plain message with older exporters, which keep every other behaviour. The plugin now accepts exporters `>=0.1.0 <0.9.0`, and the project research brief `>=0.5.1 <0.9.0`.
- New RPCs `etat-major.research.import-preview` and `etat-major.research.create-draft`. No new dependency and no new process other than the runner's.

## 0.11.8 (2026-12-18)

- The **Needs you** card now checks your proposal pull requests once per Planning export, and once more after **Try again**; it no longer asks again each time you come back to the list from a task, Discover or Milestones. The one automatic retry of a failed proposal check is gone: the server keeps a PR it could not read for 30 seconds, so the retry read the same answer. A failed check now says "Proposal PR status could not be checked." until you tap Try again (which can read the same answer if it comes within 30 seconds). A proposal PR made on a task screen shows on the list after the next Try again. Known limit: after Try again on the Discover tab, the card keeps the Discover result it loaded earlier until Planning's own Try again.

## 0.11.7 (2026-12-18)

- **Summary of what you get.** Planning opens with a **Needs you** card at the top: one row per thing that needs a person (records errors, tasks in Review, merged tasks with no human acceptance, open or postponed decisions, research to review, proposal pull requests that are still open), each with the reason first. If an evidence source is missing the card is a warning, not "nothing to do". There is nothing to approve or dismiss from the card. The sidebar reads "{n} need you" and the board starts on the Review lane when a task is in review. Exporters older than 0.7.0 still work; the accepted range is unchanged (`>=0.1.0 <0.8.0`).

- The **Needs you** card now lists your open proposal pull requests and the sidebar says how many things need you. After the Discover load has settled, the card calls one new read-only RPC, `etat-major.proposals.pending`, which reads the plugin's saved review and milestone PR links, checks at most ten of them per call (newest first) through the existing verified GitHub status request, and returns only `{kind, subject, number, state}`. A draft or open proposal PR is a row, "Your proposal PR #n is open. Merge it on GitHub, then pull the workspace on the host", that opens the task or milestone holding its **View review PR** link; a merged or closed one leaves the list. Without GitHub configured there are no such rows and no message; if the check fails the card says "Proposal PR status could not be checked." in muted text and never shows "Nothing needs a decision right now."; more than ten links makes the card say "List may be incomplete.". States are cached in memory for five minutes and cleared when a new proposal PR is made; nothing polls or writes. The row does not wait for the export to reflect a merge, because the export has no field that says so. The sidebar short label reads "{n} need you" when the Planning export alone gives the card one or more rows (records errors, tasks in Review, merged tasks with no acceptance), and keeps "{n} tasks" otherwise; Discover and proposal rows are never counted.
- The **Needs you** card now also checks Discover. After Planning has settled it loads the Discover export (the same cached request the Discover tab uses) and lists open or postponed decisions, proposed features with no decision, a decision approved while the feature still reads proposed, research not source-reviewed, and reviewed research with an unsourced finding. Discover loads only after Planning and its changes check, one exporter at a time, and a BUSY answer is retried once. While it loads the card says "Checking decisions and research."; if it fails the planning rows stay and the card says "Decisions and research could not be checked. Try again." The calm "Nothing needs a decision right now." now appears only when Discover loaded, nothing is listed and no evidence source is missing. A decision row opens Discover on that decision; research and feature rows open Discover. The card has no dismiss, approve or mark-reviewed control. The card's Show all, blocked-tasks and Open Settings controls are now at least 48 high, and Discover and Brainstorm wait while the card's Discover request runs.
- Planning now opens with a **Needs you** card above the task lanes. It lists, in a fixed order, the records that need a person: blocking records errors, tasks in Review, and merged tasks with no recorded human acceptance. Each row gives the reason first (for example "In review. 5 of 7 evidence items unverified: generated, committed, tested."), then the record title, then a type chip. The header shows the count and how old the export is. The first five rows show and **Show all** opens the rest in place. Tapping a task row opens that task exactly as a lane row does; a records-error row only shows its full message. If nothing needs a decision but some evidence sources are not connected, the card is a warning with an **Open Settings** button, not a calm "nothing to do" message. A muted line links to the Blocked lane when tasks are blocked. The board now starts on the Review lane when a task is in review, unless you already picked a lane. The card has no approve, reject, accept, dismiss or snooze control, stores nothing and adds no new request. Discover decisions and research, and your proposal pull requests, are added by the next two entries. The "decision approved, feature still proposed" reason now reads "Decision approved; the feature record still says proposed".

## 0.11.6 (2026-12-17)

- **Prepare patch** now adds the optional `"schema": "etat-major/roadmap-proposal@1"` marker to the pasted proposal, but only when the detected exporter is 0.7.0 or newer. Exporters 0.1 to 0.6.x refuse unknown keys, so they get the text exactly as pasted. The marker is inserted right after the opening brace and nothing else changes (layout, key order, line numbers). A pasted object that already has a `schema` key, whatever its value, is passed through unchanged for État-major to validate and is never overwritten; arrays, other JSON and invalid text are passed through unchanged. The patch preview, copy path and temporary-file cleanup are unchanged. No new dependency, network call or write. Checked against the real exporter v0.7.0: the same proposal with and without the marker gives an identical patch, a pasted bogus `schema` is refused by État-major, and a call without the marker still works.

## 0.11.5 (2026-12-16)

- When the Paseo daemon's user cannot be determined, the refusal now has its own reason, `OWNER_UNKNOWN` ("the plugin could not tell which user the Paseo daemon runs as"), instead of `WRONG_OWNER` ("owned by another user"), which was misleading. The executable is refused exactly as before; only the reason text changes. The project research brief panel now shows the same per-reason message as the other screens when the executable is refused. New tests cover the executable check before a proposal runs, the reason shown on the Planning screen, and a forced refresh that returns an identical export.
- When the configured executable is refused, the error now says which rule failed: not a clean absolute path, not named `etat-major`, missing or not a regular file, owned by another user, writable by others, a parent directory writable by others or owned by another user, inside the workspace, or accepted but would not start. The error code stays `EXE_INVALID`; the reason is an extra optional field (`reason` on the planning and Discover results, `lastErrorReason` on status) drawn from a fixed list, so it never carries a path, user name, id or system error text, and an older client simply shows the general message. What is accepted and refused is unchanged.
- Correction: the `EXE_INVALID` hint said the executable must be inside a venv. Nothing checks that. The runner sets `PYTHONNOUSERSITE=1`, so user-site packages are not loaded; a venv is the recommended install. The hint and README now say so.
- Note on 0.11.4: État-major `v0.7.0` is now tagged upstream (commit `0940ff0`). The 0.11.4 recordings came from release-candidate commit `022e97e`, whose exporter source is identical to the tag (the two differ only in `CHANGELOG.md` text). Re-running the tagged exporter on the recorded inputs reproduced all four recordings byte for byte, so they are unchanged.

## 0.11.4 (2026-12-16)

- Accept État-major 0.7.x exporters. The plugin accepts exporters `>=0.1.0 <0.8.0`, and the project research brief requires `>=0.5.1 <0.8.0`.
- Correction to 0.11.3: proven checkpoints with recorded `proofs` need exporter `0.7.0` or newer, not `0.6.3`.
- Add recordings of the 0.7.0 release-candidate exporter (not a tagged build) (Planning with and without proven checkpoints, Discover and Understand) and a test that validates them with the plugin's schemas. The 0.7.0 exporter was checked against the plugin from the release-candidate commit; no incompatibility was found.
- A task or feature change proposal patch that carries git extended headers (mode change, rename, delete or symlink) is refused, and a task or feature file with a space in its name is accepted. The record patch is checked with the same validator as milestone patches.
- A task you opened by pressing a row on Planning now stays open when you leave Planning for another page and come back, instead of showing "Choose the task again after refreshing Planning.". This holds only when the reloaded export is unchanged: a changed export, or Try again, still replaces the board and asks you to choose the task again. A successful reload on return also clears a leftover "last export that loaded" refresh-failed banner. Added after the fact: this change shipped in 0.11.4 ([#101](https://github.com/bearyjd/paseo-etat-major/pull/101)) but was not noted then. Tests cover leaving for Discover and coming back.

## 0.11.3 (2026-12-16)

- A milestone proposal patch that carries git extended headers (mode change, rename, delete or symlink) is refused, and a milestone file with a space in its name is accepted. [Patch validation](https://github.com/bearyjd/paseo-etat-major/pull/100)
- Milestone checkpoints from État-major exporter `0.7.0` or newer (this entry first said `0.6.3`; see the 0.11.4 correction), which can report a checkpoint as `proven` with its recorded `proofs`, no longer make the milestone export fail validation. A proven checkpoint shows its proof refs as plain text; an unverified one still says so, and no percentage or progress count is shown. Older exporters, with `unverified` checkpoints and no `proofs`, work as before. A `proven` checkpoint without refs, an `unverified` one with refs, or an unknown state is refused as malformed. Editing a milestone's checkpoints sends only id, title and proof kind, so recorded proofs are never rewritten by the plugin.

## 0.11.2 (2026-12-16)

- **Switch project** gets a filter box, **Sort: Name** and **Hide projects without records** once there are four or more projects, with a count of how many are listed.

## 0.11.1 (2026-12-16)

- **Switch project** also lists every Paseo project that has no État-major records yet, after the ones that do, so a new project can be started from the switcher. Such a project is named from its folder and shows an empty board until it has records.

## 0.11.0 (2026-12-15)

- **Switch project** on the État-major screen lists the Paseo projects that hold records and changes to one in a tap. The Command Center has **État-major for this workspace**, which opens the records of the workspace's project. Settings you leave are remembered, so switching back keeps their recorded inputs and GitHub editor.

## 0.10.4 (2026-12-15)

- Add **Brainstorm**, a guided walk from what exists to a Git patch of new milestones and proposed features: context, research brief, two or three approaches, up to five clarifying questions, prioritization rationale, a paste box for the proposals JSON and the patch with its notes. État-major's `research roadmap-preview` checks the proposals and builds the patch; a refusal names the field. The patch is shown and copied only, and the draft is not stored.

## 0.10.3 (2026-12-14)

- A proposal for a record that changed since the export is now reported as stale with the real État-major 0.6.x exporter, whose refusal names the file and field. [Compatibility pin](https://github.com/bearyjd/paseo-etat-major/pull/83)
- After a merged milestone move, the milestone stays open in its new horizon when Planning refreshes instead of dropping back to the list. The merged note now says to pull the workspace on the host and tap **Try again**. The README shows how to keep the workspace current with a fast-forward-only pull.

## 0.10.2 (2026-12-14)

- Planning and Milestones warn when État-major has changed records since the last export, so a stale board is visible before you propose a change from it. Needs an exporter that sends record revisions (0.6.0).

## 0.10.1 (2026-12-14)

- The roadmap Timeline no longer says bars run between dates when no milestone has a target date.

## 0.10.0 (2026-12-13)

- A milestone move asks État-major's `milestone propose` for its patch when the export carries a milestone `revision`, and refuses a record that changed since the export as stale. Needs an exporter with the command; older exporters keep the horizon-only patch.
- **Edit details** on a milestone proposes a new outcome, target date (or its removal) and checkpoint list as a Git patch built by État-major, with the same preview, copy and draft PR flow. Needs an exporter with `milestone propose`.
- Edit a task's acceptance items and dependencies, or a feature's acceptance items, from a milestone. État-major builds the patch with `record propose`; it is previewed and copied only. Needs exporter 0.6.0 or newer.
- Accept État-major 0.6.x exporters. The plugin accepts exporters `>=0.1.0 <0.7.0`, and the project research brief requires `>=0.5.1 <0.7.0`.

## 0.9.9 (2026-12-13)

- Add a roadmap overview to Milestones. **Lanes** shows Now, Next and Later as lanes (stacked on a phone, columns on a wide screen). Each milestone card has a progress bar built from its linked tasks (done, in review, in progress, blocked, to do), the same counts as text, unverified checkpoints and the target date. **Timeline** draws a bar from the export date to each target date, marks overdue milestones, and lists milestones without a target date below. The existing **List** view remains. Selecting a card opens the milestone detail. The views use plain React Native elements, so no chart dependency is added. [#73](https://github.com/bearyjd/paseo-etat-major/pull/73)

## 0.9.8 (2026-12-13)

- Open a milestone horizon move in GitHub's editor. When **Settings → GitHub editor** is set, the move preview offers **Prepare GitHub edit**. The daemon checks the file on the public repository, then the milestone view can copy the proposed file and open the editor under your own GitHub sign-in. The plugin writes nothing, and the check is refused if the milestone changed since the preview. [#70](https://github.com/bearyjd/paseo-etat-major/pull/70)

## 0.9.7 (2026-12-13)

- Remember the pull request when a milestone move is published as a draft. Reopening the milestone shows **Milestone PR #N** with its Draft, Open, Merged or Closed status. Moves are paused while the proposal is waiting for review, while its status cannot be read, and after it merges until Planning shows the new horizon. The daemon stores each link in a private `milestones` directory beside the review links. [#67](https://github.com/bearyjd/paseo-etat-major/pull/67)

## 0.9.6 (2026-12-12)

- Publish a milestone horizon move as a draft pull request. When draft PR publishing is configured, the move preview offers **Create draft PR**. The server re-reads the milestone file and checks the preview digest first, so an edit after the preview is refused. The branch uses its own `etat-major/milestone/` prefix, a closed pull request is reported instead of presented as new, and task review drafts are unchanged. [#60](https://github.com/bearyjd/paseo-etat-major/pull/60)
- Show each milestone checkpoint in the milestone detail as unverified, with the proof that would close it. Label research findings of kind `ux` as UI and UX. Both need an exporter newer than v0.5.1 (État-major #77 and #79). Older exporters still load and show neither. [#61](https://github.com/bearyjd/paseo-etat-major/pull/61)

## 0.9.5 (2026-12-12)

- Propose a milestone's horizon change from its detail. **Move to** prepares a bounded Git patch that changes only the `horizon` line, shows it, and copies it on request. The plugin writes nothing, refuses a move when the source file no longer matches the export, and keeps the patch from outliving a refresh. [#58](https://github.com/bearyjd/paseo-etat-major/pull/58)
- Describe the plugin as the Paseo interface to État-major, which is where roadmaps and milestones are brainstormed and built, and add the proposed split and staged plan for wider modification. [#57](https://github.com/bearyjd/paseo-etat-major/pull/57)
- Record the native Android check of the task, decision and Code targets trace in the pilot runbook. [#56](https://github.com/bearyjd/paseo-etat-major/pull/56)

## 0.9.4 (2026-12-12)

- Keep an open decision or research record in Discover after refreshing. If the original record is missing or its ID is ambiguous, return to the list with an explanation. [#54](https://github.com/bearyjd/paseo-etat-major/pull/54)

## 0.9.3 (2026-12-11)

- Support Paseo 0.21.x while retaining the existing minimum and exporter requirements.
- Coordinate manual refreshes with the task and decision traces. Planning waits for Discover while a task trace loads, and Discover waits for Planning while decision delivery loads.

## 0.9.2 (2026-12-11)

- Keep the selected Planning task open when a refresh reorders tasks or moves it to a different lane. Rows without a unique project task ID can be inspected in their current export and are cleared on refresh. [#50](https://github.com/bearyjd/paseo-etat-major/pull/50)

## 0.9.1 (2026-12-11)

- Support Paseo 0.20.x so existing État-major installations can load after a host update. The minimum stays at Paseo 0.17.4, and the exporter requirements are unchanged.

## 0.9.0 (2026-12-07)

- Generate a project research brief from **Discover** using the configured project's vision. The brief asks for competitor findings, feature ideas, and draft milestones. Review the read-only preview and copy it to a research tool. Use the upstream CLI to import findings as an unreviewed draft and preview a Git patch for proposed roadmap changes. Requires État-major exporter `>=0.5.1 <0.6.0`. [#38](https://github.com/bearyjd/paseo-etat-major/pull/38)
- Keep the preview scoped to the active project settings. Retry if the settings change during generation, and use the CLI for briefs that exceed the preview limit. [#38](https://github.com/bearyjd/paseo-etat-major/pull/38)

## 0.8.2 (2026-12-07)

- Show the configured project name in the sidebar before opening Planning. [#36](https://github.com/bearyjd/paseo-etat-major/pull/36)
- Scope task counts and pending **Return to task** actions to the active project so its sidebar displays the matching task state. [#36](https://github.com/bearyjd/paseo-etat-major/pull/36)
- Document how to preserve custom plugin runtime IDs when updating on Paseo versions that require removing and reinstalling. [#37](https://github.com/bearyjd/paseo-etat-major/pull/37)

## 0.8.1 (2026-12-07)

- Accept État-major 0.4.x and 0.5.x exporters for Planning, Discover, and Milestones. The plugin accepts exporters `>=0.1.0 <0.6.0`. [#33](https://github.com/bearyjd/paseo-etat-major/pull/33)
- Document which exporter to pair with each current plugin tag. [#34](https://github.com/bearyjd/paseo-etat-major/pull/34)

## 0.8.0 (2026-12-06)

- Configure a public GitHub repository and its workspace folder. From a task review preview, verify the source file against the default branch, copy the proposed file, and open its GitHub editor. Use your browser sign-in to start a pull request. A changed source file asks the reviewer to make a new preview. [#32](https://github.com/bearyjd/paseo-etat-major/pull/32)

## 0.7.0 (2026-12-06)

- Show authored acceptance criteria on tasks in **Review** and **Done**. Show the reviewer and acceptance date when Planning records human acceptance. [#31](https://github.com/bearyjd/paseo-etat-major/pull/31)

## 0.6.0 (2026-12-06)

- Save the latest review PR created by the plugin on that daemon. Reopen or refresh the task to see whether its PR is Draft, Open, Merged, or Closed, and view the original reviewer and reason while the PR still matches the proposal. [#29](https://github.com/bearyjd/paseo-etat-major/pull/29)
- After a request for rework merges, show **Open linked session** first on clients that support session navigation. [#29](https://github.com/bearyjd/paseo-etat-major/pull/29)

## 0.5.0 (2026-12-06)

- Configure draft publishing for one GitHub repository with a daemon-owned fine-grained token. Confirm the task preview, then create and open a draft PR against the default branch. Publishing verifies the original file on GitHub, and retrying the same proposal returns its existing PR. [#27](https://github.com/bearyjd/paseo-etat-major/pull/27)

## 0.4.0 (2026-12-06)

- Choose **Approve**, **Reject**, or **Request rework** for a task in Review. Preview and copy a Git patch. Approval proposes a Done status with reviewer and UTC date. Rejection and rework append a dated reason. [#25](https://github.com/bearyjd/paseo-etat-major/pull/25)

## 0.3.0 (2026-12-06)

- Inspect declared code targets in Planning or the task trace. See paths, summary provenance, review state, and missing or ambiguous component references. [#18](https://github.com/bearyjd/paseo-etat-major/pull/18)
- Read an optional Understand recording for Floorplan and Trail revisions, ownership coverage, component inventory, and missing or mismatched evidence. [#19](https://github.com/bearyjd/paseo-etat-major/pull/19)
- Open a uniquely labelled and visible Paseo session on the selected host. The sidebar can return to the originating task. [#20](https://github.com/bearyjd/paseo-etat-major/pull/20)

## 0.2.0 (2026-12-06)

- Open **Milestones** from Planning. Browse Now, Next, and Later, inspect dependencies, linked features and tasks, delivery evidence and acceptance criteria, and open a task from its milestone. Older exporters and incomplete roadmap snapshots get a visible status. [#16](https://github.com/bearyjd/paseo-etat-major/pull/16)
- Support État-major 0.3.x alongside 0.1.x and 0.2.x. Use État-major v0.3.0 for milestones. [#16](https://github.com/bearyjd/paseo-etat-major/pull/16)

## 0.1.0 (2026-12-04)

First public release. Supports Paseo `>=0.17.4 <0.20.0` with SDK 0.19.1, and État-major 0.1.x and 0.2.x for Planning and Discover. [Exporter support](https://github.com/bearyjd/paseo-etat-major/pull/10) · [Release preparation](https://github.com/bearyjd/paseo-etat-major/pull/13)

- Open mobile-first Planning from the sidebar. Browse task lanes and counts, freshness and workspace issues, task evidence, features, and sources. The screens and sidebar use the host theme. [#5](https://github.com/bearyjd/paseo-etat-major/pull/5)
- Configure the executable, workspace, and project per host. Planning and Discover have separate caches and manual refresh controls. The runner validates the executable path, invokes it without a shell, bounds and validates output, and cleans up its process group. [Runner](https://github.com/bearyjd/paseo-etat-major/pull/3) · [Settings and cache](https://github.com/bearyjd/paseo-etat-major/pull/4)
- Discover view shows decisions and research with review status, provenance, and citation state. Source URLs are selectable as plain text. Affected records stay visible when the workspace reports issues. The `DISCOVER_UNSUPPORTED` error explains when an exporter needs updating. [#8](https://github.com/bearyjd/paseo-etat-major/pull/8)
- Follow a task to its feature, decisions, and cited findings, then return through **Delivery**. Missing, omitted, stale, and failed evidence remains visible, and merged work is displayed separately from human acceptance. [#12](https://github.com/bearyjd/paseo-etat-major/pull/12)
- Add optional recorded `prs` and `releases` inputs. PR recordings populate **In progress** and **Review**. Release recordings report source status and leave shipped evidence unverified. Invalid input paths return `INPUT_INVALID`. [#7](https://github.com/bearyjd/paseo-etat-major/pull/7)
