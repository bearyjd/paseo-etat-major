# paseo-etat-major

The Paseo interface to État-major. État-major is where you brainstorm and build roadmaps and milestones. This plugin is how you navigate and explore a project from Paseo and propose changes to it. Open the project from the sidebar to see Planning, trace tasks back to decisions and research in Discover, and prepare review changes for Git. Discover also generates a project research brief for use in a research tool. [How the work is split](docs/PRODUCT-SPLIT.md) The plugin supports Paseo `>=0.17.4 <0.23.0` (sending needs 0.18.2) and uses SDK 0.22.1.

[Latest release](https://github.com/bearyjd/paseo-etat-major/releases/latest) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Code maps](docs/CODEMAPS/architecture.md)

## What you can do

The sidebar shows the configured project name and keeps task counts and session returns scoped to that project.

| Start here | What you can do |
| --- | --- |
| **Planning** | Pick a task, see its delivery evidence and human acceptance, and follow **Why this task** to the decision and cited finding. [Trace](#trace) |
| **Milestones** | See Now, Next, and Later as lanes with task progress, or on a timeline by target date, browse them as a list, inspect blockers and acceptance criteria, and open a linked task. [Milestones](#milestones) |
| **Code targets** | Inspect declared code paths and any recorded architecture revision, coverage, and gaps. [Code targets](#code-targets) |
| **Discover** | Read decisions and research, follow **Delivery** back to the work, and generate a project research brief. [Discover](#discover-view) |
| **Brainstorm** | Walk from what exists to a Git patch of new milestones and proposed features. [Brainstorm](#brainstorm) |
| **Review** | Check acceptance criteria, then approve, reject, or request rework. Preview a Git patch, prepare a public GitHub edit, or open a draft PR if publishing is configured. [Review a task](#review-a-task) |
| **Open linked session** | Open the existing Paseo session for a task and return through its project's sidebar entry. [Session handoff](#open-a-linked-session) |

## Switch project

Tap **Switch project** on the État-major screen, then **Show** next to the project you want. The list holds the
projects you have shown before and every Paseo project on the host. Projects whose main folder has records come first: records in `docs/etat-major`,
`etat-major`, `pilot` or the folder itself mean a vision in `visions/<id>.md`, or a `milestones/<id>` or `tasks/<id>` folder (in the main folder itself, only a
vision counts). A project with no records yet is listed after them as "No État-major records yet", named from its folder (for example `My App` becomes `my-app`) and
pointing at its main folder. Showing it gives an empty board until the folder has records; add them, or enter the folder that holds them in Settings.

With four or more projects the list gets a filter box and sort buttons. The filter keeps projects that contain every word you type in their name, id or folder. **Sort: Name** puts them in alphabetical order; the default keeps projects with records first. **Hide projects without records** drops the ones that have none yet. The count shows how many are listed.
From a workspace, open the Command Center and run **État-major for this workspace**.

- The records of a project's main folder are read, also from one of its worktrees. To read another copy, such as a
  clone kept for this purpose, enter it once in Settings; it then stays in the list.
- A newly found project starts without recorded pull request, release and Understand files and without a GitHub
  repository, so its proposals are patches to copy until you name one. Name them in Settings; they are never read from a repository just because they are there.
- The executable is the same for every project. The selection is shared by every device that uses the host.

## Planning screen
Mobile-first single column (`client/PlanningScreen.tsx`). Every top-level page opens with one tab bar (`client/TabBar.tsx`):
**Board** (this page), **Discover**, **Milestones**, **Brainstorm** and a **Settings** gear. The selected tab is underlined and bold,
and every tab is at least 48 high. Inside the Brainstorm walk there is no tab bar, only its own Close, because leaving it discards
the draft. **Switch project** sits under the project name; while an export runs it is disabled and says "Waiting for the export to finish."
Below the tabs: project, export age, etat-major version, and one **Refresh** button per page (the only refresh; it reads **Try again**
while the page shows an error; disabled while an export runs; no polling). Discover has its own Refresh inside its view. Below it, in order: an issues banner
(blocking first), a "possibly stale" banner when the export is older than 15 minutes by the local clock, then one task
lane at a time under tabs with a count each (Draft, Ready, In progress, Review, Done, Blocked, plus Unrecognised only
when the payload has a state this plugin does not know). The board opens on the Review lane when a task is in Review, otherwise on the first lane that has tasks; a lane you pick is kept. `In progress` and `Review` stay empty unless the `prs` setting
names a recorded pull request file, or the `repository` setting names a clone with matching task branches or commits (see Recorded inputs below).
**Needs you** card (`client/NeedsYouCard.tsx`, rows from `client/decision-queue.ts`): at the top of the board, below the banners, it lists the records that need a person, in a fixed order with no scoring. Each row is one tap target (at least 48 high) with the reason first, such as which of the seven evidence items are unverified, then the record title, then the record's id (a task or feature as `netlens/0093`, research and decisions as `0093`, a proposal as `#17`, with the decision date or research finding count when the view already holds it) so rows with the same title can be told apart, then a chip naming the kind of record (Task, Feature, Decision, Research, Proposal or Records error) rather than repeating the reason. It shows the count, how old the export is, the first five rows, and **Show all**. A task row opens that task like a lane row; a records-error row shows its whole message and opens nothing. It lists tasks in Review, merged tasks with no recorded human acceptance, and blocking records errors, and counts blocked tasks in a muted line that opens the Blocked lane. When an evidence source is not connected the card is a warning that says how many, with an Open Settings button, whether or not other rows are listed; an empty list says nothing needs a decision only when every evidence source is connected. The board opens on Review when a task is in review, unless you picked a lane. The card deliberately has no approve, reject, accept, mark-reviewed, dismiss, snooze or seen control, no swipe or drag action, no stored state and no extra request: a row leaves only when the next export no longer matches its rule, and merged work is never shown as accepted. Once the Planning export has settled, the card also loads the Discover export (the same cached `discover.get` the Discover tab uses; a Planning refresh that ran drops that cache, so research and decisions are read again too) and adds decisions still open or postponed, proposed features with no decision, features a decision approved that the record still calls proposed, research not source-reviewed, and reviewed research with an unsourced finding. Exporters run one at a time, so Discover waits for Planning and the changes check, and a BUSY answer is retried once. While it loads the card says "Checking decisions and research."; if it fails it keeps every planning row and says "Decisions and research could not be checked. Try again."; "Nothing needs a decision right now." appears only when Discover loaded, nothing is listed and no evidence source is missing. A decision row opens Discover on that decision; research and feature rows open Discover without a selection. Refresh on Planning re-runs Planning and then loads Discover again. After the Discover load has settled (never before) the card also checks your proposal pull requests with one read-only call, `etat-major.proposals.pending`. A review or milestone proposal PR that is still a draft or open is a row, "Your proposal PR #n is open. Merge it on GitHub, then pull the workspace on the host", and a tap opens that task, or that milestone, where the existing **View review PR** link lives. A decision, source review, Brainstorm, acceptance or dependency proposal is a row too, such as "Your decision proposal PR #n is a draft.", and a tap opens its pull request on GitHub (if that fails, the row shows the address to copy). Each of these rows says that a merged PR is not human acceptance. If the status of one cannot be read, its row says so and never calls it merged or closed. The row goes when the PR is closed. When the PR is merged, the row stays until the workspace on the host has the change: "Your decision proposal PR #n is merged on GitHub. This merged change is not in the workspace yet. Pull the workspace on the host, then tap Refresh.", or a line that says it could not be told. A tap then opens the record in the plugin instead of GitHub (see [Keep the workspace current after a merge](#keep-the-workspace-current-after-a-merge)). When GitHub is not configured there are no such rows and no message. If the check fails the card says, in muted text, "Proposal PR status could not be checked." and does not show the calm text; there is no automatic retry and nothing polls, because the server keeps a PR it could not read for 30 seconds, so a retry made a moment later would read the same answer (Refresh asks once more, and reads that answer too if it comes within 30 seconds). The check is made once per Planning export (and once more after Refresh), not each time you return to the list, so a proposal PR made on another screen shows on the list after the next Refresh. After Refresh on the Discover tab, the card loads the Discover result and the proposals again when you return to Planning. At most 10 proposals are checked per call, newest first; if there are more the card says "List may be incomplete.".
When a refresh reorders tasks or changes the selected task’s lane, Planning keeps the uniquely identified task open. A task or decision trace can briefly pause the main refresh while its other export loads. The refresh button names the export it is waiting for.
Tapping a task shows three headed blocks in the order of the three questions. **Why this task** comes first (the feature, its decisions and the cited findings). **What the evidence shows** comes second: a line that says what the count counts (for example "0 of 7 evidence steps verified. Verified: none. Not verified: generated, committed, tested, reviewed, merged, shipped, accepted."), the seven evidence fields each marked verified or not verified (`unverified` is a muted pill, never a percentage), and the human acceptance state with the "Merged is not accepted" line when work is merged. **What still needs a human** comes last: it says that human acceptance is a separate human record and that a merged pull request or a delivered state is not acceptance, then shows the acceptance criteria, and only then the review PR status, the linked session and the **Review task** actions. Features and sources follow on the board. Each error code has one fixed sentence and hint.
Settings (executable, workspace, project, and optional pull request, release, and Understand recordings) open from the same screen
(`initialPage=settings` param or the Settings gear in the tab bar). The sidebar row shows the configured project before the screen opens. It adds a task-count summary
(with a spoken label) after the screen loads data. When the Planning export alone gives the Needs you card one or more rows (records errors, tasks in Review, merged tasks with no recorded acceptance) the short text reads "{n} need you" instead of "{n} tasks" and the spoken label starts with the same count; Discover and proposal PR rows are not counted, so the sidebar never waits on them. The row never runs an export itself. The SDK's `SidebarRow` has no accessibility-label prop, so the label sits on the row's
trailing text.
A task also shows whether human acceptance is recorded, and the [trace](#trace) behind it.
All payload text goes through `shared/sanitize.ts` in `client/view-model.ts` (pure, unit tested) and is rendered as
plain `<Text>`: no Markdown, links or images. A test restricts `client/` to react, react-native, zod, the plugin SDK
and `shared/` files. Colors come only from the host theme (`client/styles.ts`); tests reject color literals and
unstyled elements. The settings fields are SDK components, left to the host to style.

## Discover view
Opened with the Discover tab (`client/DiscoverView.tsx`, drawn by
`client/DiscoverBoard.tsx`). It shows `etat-major export discover --json`; the runner passes exactly
`export discover --json --workspace=<abs> --project=<id>`, never `--prs`, `--releases` or `--repo`, with the same
validation, environment, output cap, timeout and one-export-at-a-time rule as Planning. A Discover export asked for
while a Planning export is still running (or the reverse) answers `BUSY`; tap Try again. The payload must carry the
marker `etat-major/discover@1` and `version` 1, with known status, provenance and citation values, or the screen shows
`SCHEMA_MISMATCH`.

The **Decisions** and **Research** tabs follow the exporter's order. Open a row to see its detail. A refresh keeps a uniquely identified decision or research record open.
- Every decision shows its status. A rejected one has the danger color and the words `Status: Rejected`, and the tab
  counts rejected decisions. A proposed one is marked as not decided. Each citation shows whether it resolves
  (`ok`, `unsourced`, `missing`), plus the cited record's review status and provenance.
- Every research record shows its review status and provenance, in the list and in the detail. A finding without both
  a source URL and a date is marked `unsourced`. A finding the exporter labels as UI and UX research shows that label. Older exporters omit the label, and an unrecognised one is ignored. Source URLs are selectable plain text, never links.
- Omitted records, findings, alternatives and citations are counted on screen, and issues the workspace reports in
  research or decisions are announced (`etat-major workspace validate` gives the details). A record with an issue, such
  as a citation to a missing record, still shows.
- The Discover export needs an etat-major that has the command. An older one reports the same version number, so the
  plugin recognises its "invalid choice" usage error (exit 2) and shows `DISCOVER_UNSUPPORTED` with an "Update
  etat-major" hint. Any other failure is `EXPORT_FAILED`; one cause is a project with no planning records (features,
  tasks, milestones or components), which the exporter refuses even when it has research and decisions.

### Changes since a review

A reviewed research record and an `approved`, `rejected` or `postponed` Decision in Discover, and an accepted task or feature on the Board, show whether the record changed since the commit that recorded the review. `etat-major` compares the record with its Git history and sends the result as `review_changes`. The plugin only shows it.

- **Changed:** the commit, whether some edits are not committed, and **Show what changed** for a diff of at most 40 lines. Lines left out are counted.
- **Unchanged:** as of the export on screen. When that export is older than 15 minutes or could not be refreshed, a line says that it may be out of date. The Board also says so when tasks, features or milestones changed after its export.
- **Unverified:** Git could not answer, with the reason: no repository, not committed yet, cut-off history, unreadable, several matches, or a limit. A value the plugin cannot read is also unverified. Neither is ever shown as unchanged.

A record that nobody reviewed shows nothing. The diff is record text with best-effort redaction by État-major, so check it before you share it. An edit made in the same commit as the review cannot be seen. This needs État-major 0.9.0 or newer. With an older exporter an opened reviewed record says so and everything else is as before.

When a record is changed or unverified, **Draft decision** and **Draft from this finding** warn beside its findings. The findings stay usable. The comparison covers the whole record, so the finding itself may be the same as before.

### Project research brief

The project research brief is available starting with plugin v0.9.0. It requires État-major exporter `>=0.5.1 <0.8.0` up to plugin v0.11.8, `>=0.5.1 <0.9.0` from v0.11.9 to v0.11.13, `>=0.5.1 <0.10.0` in v0.12.0 and v0.13.0, and `>=0.5.1 <0.11.0` from v0.14.0. It also needs a vision for the configured project. [Feature PR](https://github.com/bearyjd/paseo-etat-major/pull/38)

1. Open **Discover → Generate project brief**. Review the read-only Markdown preview, then use **Copy brief** to paste it into your research tool. The brief gives the researcher context from the project's vision and asks for competitor findings, feature ideas, and draft milestones. Characters that cannot be seen, including the selector after some emoji, are written as codes such as `\ufe0f` in the preview, the copy and the sent text, and a note counts them.
   With exporter `0.9.0` or newer you can first choose the kind of brief: **Competitors and roadmap** (the default, described above), **Feature comparison** (products against capabilities) or **Market** (users and jobs, segments, pricing and positioning). Choosing a kind asks and sends nothing. To change the kind of a brief on screen, choose **Close brief** first. Exporters from `0.5.1` to `0.8.x` keep the default brief, and Discover says what the other two need. Exporters older than `0.5.1` are refused for every project brief, and Discover says so.
2. Review and verify the returned sources. Use the État-major CLI to import findings as a draft and generate a roadmap patch preview from the separate proposals JSON. Record the source review in the imported artifact.
3. Optional: with the brief on screen, choose **Send to session**. Sending needs Paseo 0.18.2 or newer on the host; older hosts still load the plugin and use Copy. See [Send the brief to a session](#send-the-brief-to-a-session). Copying still works without it.
4. Review the patch in Git. The plugin generates the brief locally. You run external research, import findings, and review roadmap changes outside Paseo. After approved records reach the configured workspace, refresh Discover or Planning to see the results. [Upstream research handoff and CLI instructions](https://github.com/bearyjd/etat-major/blob/v0.5.1/docs/contracts/research-answer-format.md)

### Send the brief to a session

Give one existing session the label `etat-major-research` with the project id, on the same Paseo host:

    paseo agent update <agent-id> --label etat-major-research=<project>

With a generated brief on screen in Discover, choose **Send to session**. The plugin looks for exactly one visible, unarchived session with that label, then opens a confirmation that shows the **full brief text** and the target session. When you tap **Send brief**, the plugin confirms the same session still carries the label alone, then sends it once with Paseo's documented session call `agents.ref(id).send(text, { activeTurnBehavior: "queue" })`, so it waits for any running turn to end and never interrupts or steers it. The session runs it on your own login. The plugin passes no environment or credential, does not create a session, does not read the reply and sends nothing in the background. No label, or more than one, sends nothing and shows the command above. If Paseo rejects the send (for example on a host older than 0.18.2), the plugin says it could not confirm delivery, to check the session before pasting again, and offers **Copy brief** and **Open session** instead.

Save the session's answer yourself and bring it back through `etat-major research import`. It stays `ai-generated` and `unreviewed` until you check its sources. The Brainstorm brief step has no send button. ChatGPT in the browser stays a manual copy and paste.

## Brainstorm

### Get a recommendation

**Get a recommendation** in Discover is the short way to decide on a proposed feature. There is no form. It needs État-major `0.10.0` or newer; an older one gets a plain message.

1. Tap **Get a recommendation** on a feature. État-major writes a prompt that asks for a recommendation and a check of every source the feature cites. The screen shows the full prompt and names the session labelled `etat-major-research=<project>`. **Send prompt** sends it.
2. When the session has finished, tap **Check for the answer**. A second prompt then asks the same session to argue against its own recommendation and to propose a way ahead that survives. It also waits for **Send prompt**, and **Check for the answer** brings the result.
3. One page shows the recommendation, the case against it, the way ahead and each source. Tap **Agree**, **Not now** or **Reject**. Or type what you would change and tap **Get a revised version**.

Your answer becomes a decision with your name and today's date. It opens a draft pull request in the project's repository, or gives you a patch to copy when publishing is not set up. It counts only when you merge or apply it. The repository is named above the buttons. Your name is asked for once and kept in Settings.

- A source that the session opened is shown as "Checked by AI". That is the session's claim, not a review, and the research stays `unreviewed`.
- **Agree** cannot approve a feature when nobody has opened a source that supports it. If the session could not open a page, open it yourself and tap **I opened it and it supports this**. A page without a recorded date, such as most product documentation, always needs that tap. If the session says that the page contradicts the finding, it cannot back an approval. The decision stores the day; the research record is not changed.
- Nothing is sent by itself. Each prompt needs its own tap. You can leave the screen while the session works; closing or reloading the app forgets the advice, and then **Paste an answer** still works after you start again.
- Agreeing with a changed version records that version in the decision. It does not rewrite the feature. Edit the feature separately.

### Record a source review and propose a decision

Both need exporter `0.8.0` or newer; an older one gets a plain message and everything else works as before. Neither step sets a record to `reviewed`, writes who decided or when, or approves anything. You do that where you apply the patch.

- **Record a source review.** Open a research record in Discover and choose **Record a source review**. Open every source link yourself first. Type your name as you want it recorded and the review date (nothing is filled in for you). For each finding with a source URL choose the evidence class you found (`firsthand`, `author`, `secondhand`, `opinion` or `unverified`); choosing the same class again removes the finding from the review. If the source has no recorded date you also type the publication date you found. A finding with no source URL stays unsourced and cannot be reviewed here. **Preview patch** runs `etat-major research review propose` and shows the patch and **Copy Git patch**. The record stays `unreviewed` until you change its `status` yourself. État-major refuses a stale record, a date for a source that is already dated, and a superseded record.
- **Propose a decision.** In Discover, **Draft decision** opens a question and up to 20 reviewed findings for a proposed feature with no decision in the export. The form shows the full prompt with the feature title, outcome and claims. Nothing is sent by opening it. Findings whose record [changed after its review](#changes-since-a-review), or could not be verified, are marked in the form and in the prompt. With findings and session access, **Send to session** finds the single visible, unarchived session labelled `etat-major-research=<project>` and shows its name and ID. It sends nothing. **Send prompt** then checks that it is still the same session and queues exactly the shown text there. **Cancel** sends nothing. Use a session you trust with that data. The form tells you when there are more than 20 reviewed findings or the prompt exceeds 128 KiB in UTF-8. Without findings, review research first and refresh Discover. If Discover omits decisions or cannot show all their feature links, check the feature’s decisions before writing a new one.
- **Check for the answer** works only after that send in this open form. Each tap rechecks the label and requests at most 8 timeline entries once. Paseo can return nearby rows. The plugin requires a current session snapshot and an idle session. It reads text only from one assistant message following the sent message ID in the same turn. It checks the JSON (up to 65,536 UTF-8 bytes, 1,000 per text field and 20 items per list) and the offered evidence before filling **AI draft, not reviewed**. There is no polling. The plugin never displays or saves the raw reply. The project brief never reads a reply.
- If the label is missing or ambiguous, the host lacks matching message or turn IDs, or the reply falls outside the page, use **Copy prompt**, **Paste the answer** and **Fill from answer**. You can also **Write manually**. Check and edit the fields before **Preview patch** runs `etat-major decision propose`. During Git review, link the proposed decision to the feature and record the outcome yourself.

When [draft publishing](#create-a-github-draft-pr) is configured, each preview also offers **Create draft PR**, which publishes exactly the previewed patch as a draft pull request after its own tap (the plugin prepares it again and refuses if the workspace, the settings or the destination changed). It never merges. Without publishing you copy the patch instead.


Open **Brainstorm** from Planning, Discover or Milestones (`client/BrainstormWalk.tsx`). One step shows per screen, with a step counter, **Back** and **Next**.

1. **What exists.** The configured project's features, milestones and decisions, including rejected and postponed ones, from the Planning and Discover exports. The project vision is not exported; it is part of the research brief.
2. **Research brief.** The [project research brief](#project-research-brief), to generate, review and copy. You run the research elsewhere. This step sends nothing; **Send to session** is on the Discover screen only.
3. **Import findings** (optional, exporter 0.8.0 or newer). Paste the answer's `### F<n>` finding blocks, with no other text, and choose **Preview import**. The plugin runs `etat-major research import --preview` and shows the patch that would record them as `ai-generated` and `unreviewed` research, the findings it lists, and **Copy import patch**. Nothing is imported: you apply the patch yourself. Open every source link before you rely on a finding. An older exporter gets a plain message and every other step works as before.
4. **Approaches.** Two or three, each with a name, summary and trade-offs. Pick one and say why not the others.
5. **Questions.** At most five clarifying questions with your answers. One without an answer is shown as open.
6. **Why this order.** Your prioritization rationale as free text.
7. **Proposals.** Paste the JSON object of new milestones and features, up to 64 KiB. There is no field-by-field editor, except the short form you get when you [start from a finding](#start-from-a-finding).
8. **Link findings.** After an import preview, each proposed feature is listed with the findings it could cite. Tick the findings that support that feature's own claim. The plugin writes them as `research:<id>#fN` into that feature's `research` list in the proposals it sends, where `<id>` is the previewed research id. With nothing ticked your text is sent exactly as pasted. A proposals text that repeats a key or whose `research` is not a list is not rewritten, and the step says so. A link does not make a finding reviewed.
9. **Patch.** **Prepare patch** runs `etat-major research roadmap-preview` on that text. With exporter 0.7.0 or newer the plugin adds the optional `schema` marker when your JSON is an object without one; older exporters get your text exactly as pasted, and a `schema` you pasted is never changed. You get a Git patch with **Copy Git patch**, or the field État-major refused. After an import preview the roadmap is checked against a private copy of the workspace that already holds the previewed research (so the links resolve), and the patch shown and copied is the import patch followed by the roadmap patch. The notes from steps 4 to 6 are beside it as plain text with **Copy notes**. Keep them in the commit message or pull request description. The picked approach becomes a Decision only when you record one.

With an import, and only when [draft publishing](#create-a-github-draft-pr) is configured on the daemon, the Patch step also offers **Create draft PR** for the combined patch. It shows the full diff first and says how many new files go to which repository. One tap publishes only the preview you saw: the plugin prepares it again and refuses if the workspace, the answer or the destination changed. The pull request adds new files only (the research record, new milestones, proposed features), is a draft and has fixed text. Without publishing configured you copy the patch instead. The plugin never merges, never reviews a finding, and never records a Decision.

The plugin makes no model call and no network call for the walk, and writes nothing to the workspace. The only network use is that same draft publisher, on that explicit tap. État-major checks every value: new features are `proposed` and checkpoints stay unverified. Nothing is stored: the draft is gone when you close the brainstorm or leave the screen, and **Close brainstorm** asks first when there is one. If the settings change while the walk is open, the draft is kept and **Prepare patch** waits until you accept the change; a change of project is named. It needs exporter `0.5.0` or newer, and `0.6.0` or newer for milestone checkpoints. Import, links and the combined patch need exporter `0.8.0` or newer.

### Start from a finding

In Discover, open a research record with status `reviewed` and choose **Draft from this finding** under a finding. An `unreviewed` or `superseded` record says why it does not offer this. Brainstorm opens on **Proposals** with the finding's text, source and date.

- Fill in a short form for a feature, or choose **Draft a milestone instead** for a milestone and its first feature. A milestone record holds no research links, so the citation goes on the feature. IDs are suggested from the last export. **Put this draft in Proposals** writes the JSON with `research:<id>#<finding>` already in the feature's `research` list. If Proposals holds other text, or links are ticked for the draft on **Link findings**, it asks before replacing it.
- **Prepare patch** first runs the Discover export again, even right after a **Refresh**. It gives no patch if the record is no longer `reviewed`, the finding is gone or its text or source changed, or the check failed. État-major then builds the patch, and the plugin shows it only when a feature in it lists the citation. If you removed the citation yourself, **Go on without the citation** is a separate tap. **Create draft PR**, where it is offered, checks the finding again. If the record [changed after its review](#changes-since-a-review), a warning is shown beside the patch. When **Create draft PR** is the first to see it, that tap publishes nothing and a second tap goes on.
- **Close brainstorm** returns to the same record in Discover, with the finding marked, and asks first when there is a draft.

## Trace
The client joins Planning and Discover using their existing export RPCs. Opening a trace section can load the other
view's export if it is missing from the cache.
- Task to reason: at the top of a task, "Why this task" shows each feature that lists it, the decisions linked to that
  feature (status, chosen option, alternatives not taken), and each cited finding with its source URL (plain text) and
  date. "Open decision" jumps to Discover.
- Reason to delivery: under a decision, "Delivery" shows each linked feature and its tasks with their lane, the recorded
  evidence and human acceptance. "Open task" jumps back. A research record lists the decisions that cite it.
- Acceptance is reported apart from delivery evidence. A merged task without recorded acceptance says so.
- Joins use only ids in the exporter's own format. A missing, unrecognised or duplicated id is named, never guessed.
- Each section shows when the other export was made, warns when it is older than 15 minutes, and has its own retry
  button. If that export fails, the links are shown as unknown, not absent.
- The Discover export carries at most 20 features per record without counting the rest, so a list of 20 is flagged as
  possibly incomplete. Omitted or failed records are flagged the same way.

## Code targets

In Planning or **Why this task**, open a feature's **Code targets** and choose **Inspect** on a resolved component.
The inspector shows declared code paths from `components/<project>.yaml`, the summary's provenance and review status,
and the link's state. Missing, invalid, or ambiguous declarations stay visible as gaps.

Set **Understand recording** to the absolute path of a saved `etat-major/understand@1` JSON file for the same project.
The inspector then shows recorded Floorplan and Trail revisions, ownership coverage, and per-component counts where
the qualified ID and declared paths match. Missing or invalid artifacts and mismatched recorded revisions are visible
in the inspector. The revision comparison describes the inputs supplied at capture time. Coverage describes the
recorded inventory. Symbol counts require Trail.

Create the file on the host with État-major v0.3.0 and the captured artifacts, then refresh Planning after replacing it:

    etat-major export understand --json --workspace=<workspace> --project=<id> --graph=<floorplan-graph> \
      --source-revision=<source-commit> --floorplan-revision=<floorplan-commit> > <dir>/understand.json

Use only documented revision flags for artifacts whose source commits you recorded. See the
[Understand export contract](https://github.com/bearyjd/etat-major/blob/v0.3.0/docs/contracts/understand-export.md)
and the [pilot recording](fixtures/README.md#exportspilot-understandjson-recorded).

## Copy a task's context pack

Open a task and choose **Prepare context pack** at the end of the screen. The plugin runs `etat-major task context task:<project>/<id> --workspace=<abs>`, with the same `--prs`, `--releases` and `--repo` as Planning, and shows the whole Markdown text: goal, acceptance items, linked decisions with the options not chosen, cited research, constraints, evidence so far and open questions. Labels such as `unverified` and `unreviewed` stay in it.

Read it, then choose **Copy context pack** and paste it into a session yourself. The plugin has no action that sends it, writes no file and keeps the text only while it is on screen. État-major hides secrets on a best-effort basis.

- A pack from before the last **Refresh**, or older than 15 minutes, says that it may be out of date and offers **Prepare again**. A change of settings drops it.
- Characters that cannot be seen, such as the variation selector after some emoji, are written as codes like `\ufe0f` on screen and in the copy, and a warning counts them. They can hide text in a record.
- `--repo` is passed only when **Repository folder** is set, as in Planning. Without it, evidence that needs local Git reads `unverified`.
- It needs an exporter with the `task context` command: État-major 0.9.0 or newer. An older one gets a message and the rest of the task screen works as before. The plugin tells by the exporter's own usage error, because a development build can have the command before its version number changes.

## Open a linked session

On the same Paseo host, give an existing session the label `etat-major-task` with the exact project-qualified task ID.
For example, use Paseo CLI to label an existing session in the pilot:

    paseo agent update <agent-id> --label etat-major-task=paseo-etat-major/0012

Open that task in Planning and choose **Open linked session**. Paseo searches the selected host and opens the
session when exactly one visible, unarchived match is available. An empty or ambiguous result stays on the task and says how to label a session.
The action appears on apps with plugin agent navigation.

In the sidebar, choose the project entry ending in **Return to task** and the task number (for example **Return to task 0012**) to reopen the originating task. The return is available in the
same app and host until you use it or close the app. The handoff reads Paseo session labels and opens the existing
session. Session controls stay in Paseo.

## Review a task

Open a task in **Review**, check its **Acceptance criteria**, and choose **Approve**, **Reject**, or **Request rework**. Enter the reviewer's
name, plus a reason for rejection or rework, then choose **Preview Git patch**. Approval proposes the task's
`done` status, acceptance author, and UTC date. Rejection and rework propose a dated note in the Markdown body.
When Planning confirms human acceptance, the task detail shows the recorded reviewer and date.

Select **Copy Git patch** and save the text as `review.patch`. From the Git checkout root, check and apply it
on a branch, then open a pull request. The patch paths start at the configured État-major workspace:

    git apply --check /path/to/review.patch
    git apply /path/to/review.patch

If the workspace is a subdirectory such as this repository's pilot, add `--directory=pilot` to both commands.
Git review establishes who accepted the change. Refresh Planning after the reviewed change reaches the configured
workspace.

Every screen that ends in a Git patch or a draft pull request says who does what next, in one block
(`client/NextSteps.tsx`), and only after the action: after **Create draft PR** it says to merge the pull request on
GitHub, pull the workspace on the host, then tap **Refresh**; after **Copy Git patch** it names `git apply --check`
and `git apply` (Brainstorm adds `etat-major workspace validate`), then the same pull and **Refresh**. This covers
task review, milestone moves and edits, task and feature edits, and Brainstorm. The plugin cannot see the host, so the text is an instruction and
not a status, and it does not say that a merged pull request means a person accepted the task. The **Review task** card
also says, before its three buttons, that each choice prepares a Git patch for review and does not change the workspace.

### Open a pull request in GitHub’s editor

In État-major **Settings → GitHub repository of this project**, set **Repository** to a public `owner/repo`. Set **Workspace folder**
to the workspace’s path inside that repository, such as `pilot`, or leave it empty for the repository root.

After **Preview Git patch**, select **Prepare GitHub edit**. The daemon checks that the source task matches the
public repository’s default branch. Select **Copy proposed file**, then **Open GitHub editor**. Sign in to GitHub,
replace the file contents with the copied text, and compare the diff with the patch preview. Choose
**Create a new branch for this commit and start a pull request**. [GitHub’s editor instructions](https://docs.github.com/en/repositories/working-with-files/managing-files/editing-files)

Follow the resulting PR in GitHub. When the reviewed change reaches the configured workspace, refresh Planning.

### Create a GitHub draft PR

Each project publishes to its own repository. Two things must agree: the project's **Repository** and **Workspace
folder** in État-major **Settings**, and the private file on the daemon host that lists the repositories the plugin may
publish to. Settings says where drafts for the current project go, or why there are none. Without both, every proposal
is a patch to copy. The plugin never falls back to another project's repository.

The daemon administrator creates the private file `~/.config/paseo-etat-major/github.json` on the daemon host, owned by the daemon user with mode `0600`:

    {"repository":"owner/repo","workspacePath":"pilot","repositories":["owner/another"],"token":"YOUR_FINE_GRAINED_TOKEN"}

- `repositories` lists repositories that projects may publish to, in the folder each project names in Settings.
- `repository` with `workspacePath` allows one repository in that one folder only. Leave both out if you use `repositories`.
- Use a fine-grained token that covers the listed repositories only, with **Contents** and **Pull requests** write access.

Anyone who can change the plugin's settings on this host can choose any listed repository for a project, so list only
repositories they may propose changes to. The repository is always shown before you publish.
The configured checkout and GitHub’s default branch must contain the same source task.

After **Preview Git patch**, check the repository shown in the preview and choose **Create draft PR**.
The plugin opens a draft against the default branch, then offers **View review PR**. An approval takes effect
after the ordinary Git review and workspace update. **Copy Git patch** remains available for a manual review.

When you reopen the task, Paseo shows the latest review PR it created on this daemon and checks whether the PR
is Draft, Open, Merged, or Closed. Use **Refresh review status** to check again. The reviewer and reason appear
while the PR still points to the original proposal. After a rework proposal merges, **Open linked session** is
shown ahead of the review controls on apps that support session navigation.

## Milestones

Open **Milestones** from Planning. **Lanes** (the default) shows Now, Next and Later with a task progress bar per milestone, **Timeline** shows bars from the export date to each target date, and **List** browses one horizon at a time. Select a milestone to see its outcome, target date,
features, blocked dependencies, and linked tasks. The detail shows recorded delivery evidence, human acceptance,
and each linked task's authored acceptance checklist.

**Acceptance items and checkpoints, for a person to compare** lists the acceptance items of the features that point at the milestone (item id, and the feature's id and title, which also head its feature card) beside the milestone's checkpoints (id, proof type and state). On a narrow screen the two lists stack. The records do not link an item to a checkpoint, so the plugin links none either: you judge which checkpoint would show an item. Only features of the same project are listed, and the view says when the export left data out and the list may be incomplete. It uses the existing Planning export, so no exporter update is needed.

Checkpoints appear as unverified steps that name the proof that would close them; with exporter `0.7.0` or newer, a checkpoint whose proof État-major has recorded lists those proof refs as plain text instead (no percentage and no progress count). **Open task** returns to its Planning detail.

The view reuses the Planning export and refresh action. It needs an exporter that supplies the optional
`roadmap` object. Older exporters keep the task board and Discover available. Incomplete or stale milestone data
gets a visible notice. [Export contract](docs/MILESTONE-EXPORT.md)

### Propose a milestone change

The milestone detail offers **Move to** buttons for the other two horizons. A button prepares a bounded Git patch that changes only the `horizon` line of the milestone's source file and shows it as selectable text. **Copy Git patch** copies it on request. Apply the patch on a branch and open a pull request for review. The plugin does not write to the workspace. When [draft PR publishing](#create-a-github-draft-pr) is configured, **Create draft PR** sends the previewed milestone file to the configured repository as a draft pull request, on its own `etat-major/milestone/` branch, after checking that the file on GitHub still matches the workspace. A retry resolves to the existing branch and PR. The daemon remembers the PR, so the milestone shows **Milestone PR #N** with its status (Draft, Open, Merged or Closed) whenever you reopen it. **Refresh PR status** checks again and **View milestone PR** opens it. While a proposal is Draft or Open, **Move to** is paused. When it is Merged, changes stay paused until the workspace on the host has the merged change and you tap **Refresh**. The milestone then stays open, in its new horizon after a move. If a later edit changed it again, nothing is paused. See [Keep the workspace current after a merge](#keep-the-workspace-current-after-a-merge). When it is Closed, reopen it on GitHub, or change the milestone file and preview the move again. If the status cannot be read, moves stay paused until it can. The move is refused when the file does not match the export, so refresh Planning and check the workspace first.

With an exporter that sends milestone `revision` (État-major `v0.6.0` or newer), État-major builds the patch with its `milestone propose` command, and a record that changed since the export is refused as stale. **Edit details** then lets you propose a new outcome, a new target date (or its removal) and a replaced checkpoint list. A blank field is left alone, and only fields you fill in are proposed. État-major derives checkpoint state and proofs from recorded evidence, so an edit sends only each checkpoint’s id, title and proof kind; a kept id keeps its proof. État-major checks every value, and its patch rewrites the milestone's frontmatter, so YAML comments in that file are not kept. Older exporters offer only the horizon move.

Inside a milestone, a task offers **Edit task acceptance and dependencies** and a feature offers **Edit feature acceptance**. You can add or remove acceptance items, and for a task add or remove dependency task numbers (the blockers Planning derives). **Preview changes** asks État-major's `record propose` for a Git patch, which you can copy. When [draft PR publishing](#create-a-github-draft-pr) is configured, **Create draft PR** also sends that one task or feature file to the configured repository as a draft pull request, on its own `etat-major/task/` or `etat-major/feature/` branch. It needs its own tap after the patch and the repository are shown, and it never merges. The plugin prepares the patch again first and publishes nothing if the record, the edit, the settings or the destination changed, or if the file on GitHub differs from the workspace. A retry resolves to the existing branch and PR; if that PR was closed, it says so. The offer is missing when the plugin cannot confirm that the patch changes only the edited lists of that file; you can still copy the patch. After the next **Refresh** on the Board, **Needs you** lists the PR until its change is in the workspace or it is closed. The form cannot mark work done or record acceptance: État-major refuses a done task and an accepted feature, and only a person records acceptance. It needs an exporter that sends task and feature `revision` (État-major `v0.6.0` or newer), and a changed record is refused as stale.

## Recorded inputs
The pull request, release and repository inputs are optional. Record the files by hand on the host, in a checkout of the project's repository, with the commands from
the etat-major ProgressEvidence documentation (write `[]` for an empty recording):

    gh pr list --state all --limit 1000 --json number,title,body,state,isDraft,mergedAt,headRefName,reviewDecision,statusCheckRollup,mergeCommit > <dir>/prs.json
    gh release list --limit 1000 --json tagName,publishedAt > <dir>/releases.json

Set `prs` and `releases` to those files' absolute paths. The plugin only reads them: it never fetches, records or
refreshes them. Record again, then tap Refresh. On every export the runner checks that each set path resolves to a
readable regular file of at most 4 MiB (otherwise `INPUT_INVALID` and nothing is spawned) and passes the resolved
paths as `--prs=<abs>` and `--releases=<abs>`. A file with invalid content still exports; the problem appears in the
issues banner and that source shows `invalid`.

- `prs`: unless a task is blocked or done, a draft open pull request linked to it puts it In progress, and a ready or
  merged one puts it in Review.
- `releases`: a release proves `shipped` only together with the repository's local Git tags. On its own this setting
  only sets the Releases source status (and reports a bad file); `shipped` stays `unverified` until `repository` is set.
- `repository`: off by default. The absolute path of a clone of the project's repository on the host, passed as
  `--repo=<abs>`. État-major reads its commits, branches and tags, and never changes it. This gives:
  - `shipped`, when the tag of a recorded, published release contains the merge commit of a recorded pull request for
    the task. It needs `prs`, `releases` and the tag in the clone.
  - `committed` for commits linked to the task: by a `Task: <project>/<id>` trailer, a local branch named like
    `task/<project>-<id>-<words>`, or a recorded pull request.
  - `merged` for such a commit only when it is on the clone's default branch. A task branch alone never proves a merge,
    but it can move the task to In progress, and a merged commit can move it to Review.

  The plugin never fetches, so run `git fetch --tags` in the clone yourself, record the files again, then tap Refresh. The
  folder must be the top of a normal clone or a linked worktree, not a bare repository or a folder inside one. A path that
  is not a readable folder gives `INPUT_INVALID`. A folder that État-major cannot use as a repository still exports: the
  Local Git source shows `invalid` and the issues banner says so. Discover never reads it.

## Keep the workspace current after a merge

The plugin never writes to the workspace, so a merged pull request reaches Planning only after the workspace on the host pulls it. Planning then warns that records changed, and **Refresh** loads them.

Until then, every record changed through **Create draft PR** says that its merged change is not in the workspace yet, in **Needs you** and, for task reviews and milestone edits, on the record's page. Tap the row to open the record: the task, the milestone that holds the edited task or feature, or the decision or research record in Discover. Pull the workspace on the host, then tap **Refresh** there. The same place shows the new data, and a new decision or research record opens once the export has it.

The plugin compares the record's files in the workspace with the versions on GitHub before the merge, after it, and on the default branch now. A record that was edited again later counts as arrived when the workspace holds the merged version or the current one. A record that was renamed on GitHub is looked for by its id or its text under the new name. The plugin says that it could not tell when a file matches none of these (for example after an edit on the host), when a record is gone from GitHub and the workspace lacks other records of that kind added since the merge, when GitHub cannot be read, or when the pull request was merged into another branch. Pull requests that were opened by hand from a copied patch, or published before the plugin saved links, are not followed.

To skip the manual pull, run a fast-forward-only pull outside the plugin, for example a cron entry on the host:

    */5 * * * * git -C /path/to/workspace pull --ff-only --quiet

`--ff-only` refuses to merge or rewrite local work, so a dirty or diverged workspace stays untouched and the next pull simply fails. Use a read-only deploy key or a credential helper for private repositories.

## Manual acceptance
Maintainer, on phone and web; record client and versions. Tick each item only after seeing it.
1. Install from a tag via `git:`; `paseo plugin ls` shows it running; no smoke plugin left.
2. Sidebar row visible (phone: open the sidebar first); tapping it opens Planning.
3. Unconfigured: a clear `NOT_CONFIGURED` hint. Bad exe path, `/bin/sh`, a writable copy: `EXE_INVALID`.
4. Configured: features, tasks, sources and evidence match `etat-major export planning --json` run by hand (with
   the same `--prs`, `--releases` and `--repo` as the settings). With `prs` and `repository` empty, In progress and Review show
   none; with a recorded pull request file the linked tasks appear there; with a releases file the Releases source shows
   `recorded`. A wrong file path: `INPUT_INVALID`.
5. Refresh after editing a task file and `git pull`: the change shows after Refresh; nothing refreshes without a tap.
6. Hostile workspace (from the fixtures): no styled text, no link, no reordered text, long title truncated.
7. Rename the venv: `EXE_INVALID`, then restore. Wrong workspace path: `WORKSPACE_INVALID`.
8. `ps` after a timeout test: no leftover `etat-major` child. Phone portrait is readable with no horizontal scroll.
9. Discover: decisions and research match `etat-major export discover --json` run by hand; rejected decisions stand
   out; status and provenance are visible in lists and details; no source URL opens anything. With an older etat-major:
   the update hint.
10. Trace: follow one real feature from a task to its decision and finding and back again, on phone and web. Check a
    rejected alternative, a missing citation and a merged task without acceptance.
11. Code targets: inspect a declared component with the pilot Understand recording. Check the recorded revision,
    coverage and missing Trail status.
12. Session handoff: open an existing labelled session, then return to the exact task from the sidebar. Confirm an
    unlinked task stays open and explains why no session opened.
13. Review task: preview an approval and preview rework with a reason. Copy each patch and check it with
    `git apply --check` in the review checkout. Human acceptance is recorded when a reviewed approval reaches the workspace.
14. With draft publishing configured, preview a task change, confirm the GitHub destination, open the resulting draft PR,
    and verify that retrying the same proposal returns that PR.
15. Reopen the task and verify the linked PR and its status. Refresh after a rework PR merges and check that
    the next action opens the linked session when one is available.
16. Check the authored acceptance criteria on a task in Review. After an approved change reaches the workspace,
    refresh Planning and verify the recorded reviewer and date on the Done task.
17. With a public repository configured, prepare the GitHub edit, copy the full proposal, and open the matching task
    editor. Check the same steps at compact width and verify a changed source file asks for a new preview.

18. Switch between configured projects and verify the sidebar shows the active project's name, counts, and session return action.
19. With exporter v0.5.1, generate and copy a project brief at desktop and compact widths. Compare it with the CLI output. Check the upgrade hint with an older exporter that still supports Discover.
20. Walk **Brainstorm** on a phone. Check every step fits without horizontal scroll, paste a proposal, apply the copied patch with `git apply`, run `etat-major workspace validate`, and check a refused proposal names its field.

## Install, update and uninstall
Install a published plugin tag, never a branch, and pair it with a supported exporter version:

    paseo plugin install git:bearyjd/paseo-etat-major --ref v0.14.0
    paseo plugin ls

For a second project on the same host, use a separate runtime ID and configure that instance's workspace and project:

    paseo plugin install git:bearyjd/paseo-etat-major --ref v0.14.0 --id <runtime-id>

If Paseo asks **Allow plugin in this app?**, review the plugin and choose **Allow** to show État-major in the sidebar.

On Paseo 0.19 through 0.22, update an existing direct Git install in place with `paseo plugin update etat-major --ref v0.14.0`.

To try the v0.11.12 walk build of the simplified UI (not the pilot build), run `paseo plugin update etat-major --ref v0.11.12 --yes`.
For an installation created with `--id`, substitute its runtime ID from `paseo plugin ls`.
On versions without a pinned update, save the selected installation's settings first. Remove that installation
by its runtime ID. Use `paseo plugin remove etat-major` only for the default ID. Reinstall the new published tag
with `--id <runtime-id>` using the same ID, then restore that installation's settings.
The daemon needs access to the Git repository for installation, Node `>=22.6`, and npm registry access for the
manifest's `npm ci --omit=dev --ignore-scripts` step.

## Deployment host
Run the installation and settings steps by hand.
1. Create a venv with Python 3.12 or later and install etat-major at a pinned tag or commit without the `[web]` extra (the export needs no
   web dependencies). Plugin versions `v0.8.1` through `v0.9.9` accept exporters `>=0.1.0 <0.6.0`; `v0.10.0` through `v0.11.3` accept `>=0.1.0 <0.7.0`; `v0.11.4` through `v0.11.8` accept `>=0.1.0 <0.8.0`; `v0.11.9` through `v0.11.13` accept `>=0.1.0 <0.9.0`; `v0.12.0` and `v0.13.0` accept `>=0.1.0 <0.10.0`; `v0.14.0` and newer accept `>=0.1.0 <0.11.0`. Import findings, Link findings and the combined patch need exporter `0.8.0` or newer; the feature comparison and market briefs need `0.9.0` or newer; **Get a recommendation** needs `0.10.0` or newer.
   Exporter `v0.6.0` adds the milestone `revision` and `milestone propose`, which milestone moves use to refuse stale records; older exporters keep the horizon-only patch. Use exporter `v0.5.1` or newer for Planning, Discover, Milestones, and the project research brief in plugin `v0.9.0` and newer.
   For plugin `v0.8.0`, use exporter `v0.3.0`.
   Create and populate the venv with `umask 022` if the host normally makes new files group writable.
   Use either `python3 -m venv` (needs the OS venv and pip packages) or `uv`:

       python3 -m venv <venv>
       <venv>/bin/pip install "git+https://github.com/bearyjd/etat-major@<tag-or-sha>"
       # or: uv venv <venv> && uv pip install --python <venv>/bin/python "git+https://github.com/bearyjd/etat-major@<tag-or-sha>"

2. Set `executable` to the clean absolute path `<venv>/bin/etat-major`. The file must be regular and
   owned by the user the Paseo daemon runs as. It must be outside the workspace. Every ancestor directory must be
   owned by that user or root.
   The file and its ancestors must deny group and world writes, with an exception for root-owned sticky directories
   such as `/tmp`. Create the venv as the daemon user to avoid `EXE_INVALID`.
   A venv is the recommended install, not a checked requirement: the plugin does not look for one. It runs the executable with
   `PYTHONNOUSERSITE=1`, so packages installed in the user site are not loaded, and etat-major must find its dependencies next to it.
   When the executable is refused, the error names the failing rule in fixed words (not a clean absolute path, wrong file name, missing or not a
   regular file, owned by another user, writable by others, a parent directory not trusted, inside the workspace, or does not start). It never shows the path or the system error.
   For the two permission refusals (writable by others, a parent directory not trusted) the error also shows two fixed lines with a **Copy commands** control, and the same lines sit under the Executable field in Settings. Fill in the folder that holds your install and run them in your own terminal as the daemon user. Nothing in the plugin runs them:

       chmod -R go-w <the folder that holds your etat-major install>
       find <that folder> -perm /022 -not -type l

   The `find` line lists anything under the folder that group or world can still write to, so you can see what is left. If the host normally makes new files group writable, create the venv under `umask 022` next time. For an owner refusal the error says to install the exporter as the user that runs the Paseo daemon and shows no command.
3. Verify with the environment the runner uses (`server/runner.ts`), run from the workspace, before configuring:

       cd <workspace> && env -i PATH=/usr/bin:/bin LANG=C.UTF-8 HOME="$(mktemp -d)" PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1 <venv>/bin/etat-major --version

   It must print `etat-major <version>` with a version the plugin supports.
4. `workspace` is a read-only clone of the intent workspace repository, readable by the daemon user. The plugin never
   pulls; the maintainer runs `git pull` there, then taps Refresh. Update etat-major by reinstalling at a new pinned
   ref and re-running the check in step 3.
5. Set `project` to the project id, then open the sidebar row.

## Settings and RPCs
Host-scoped settings, id `etat-major`, schema version 1 (`server/settings.ts`), all optional until set:
- `remembered` (optional): up to 32 project selections switched away from, each with its own workspace, project, recorded files and GitHub repository.
- `executable`: clean absolute path to the pinned `etat-major` executable.
- `workspace`: clean absolute path to the workspace directory.
- `project`: project id (`^[a-z0-9][a-z0-9-]{0,63}$`).
- `prs`, `releases` (optional): clean absolute paths to recorded JSON files; empty means the flag is not passed.
- `repository` (optional): clean absolute path to a local clone of the project's repository; empty means `--repo` is not passed.
- `understand` (optional): clean absolute path to a regular Understand JSON file, up to 4 MiB. Leave it empty to show declarations from Planning alone.
- `editorRepository`, `editorWorkspacePath` (optional): the project's GitHub repository and its repository-relative workspace folder, for draft pull requests and for browser edits. Browser edits need a public repository.
Settings reject relative filesystem paths, parent directory segments and invalid IDs. Rejection messages omit the supplied value.
Missing or invalid settings give `NOT_CONFIGURED` and nothing is spawned.

RPCs (wired in `server/plugin.ts`):
- `etat-major.planning.get`: returns the cached export with `exportedAt`; runs the exporter only when nothing is cached
  for the current settings. Failures are cached too, so a broken setup is not re-spawned on every screen open.
- `etat-major.planning.refresh`: replaces an existing cache entry with a new export, at most once every 5 seconds; a faster repeat returns the cached one.
- `etat-major.planning.changes`: runs the exporter read-only without touching the cache and counts the milestone, task and feature records whose revision differs from the cached export. Planning calls it after each load and once a minute, and shows a warning when the count is above zero. Needs an exporter that sends revisions (État-major 0.6.0).
- `etat-major.discover.get` and `etat-major.discover.refresh`: the same two calls for the Discover export, with their
  own cache entry and refresh limit.
- `etat-major.discover.check`: always runs a new Discover export, whatever the refresh limit, and replaces the cached one. An export already running is waited out first. Brainstorm calls it on **Prepare patch** and **Create draft PR** when the draft cites a finding.
- `etat-major.record.prepare-change`: returns État-major's patch for one task or feature edit, and a draft offer when publishing is configured. It writes nothing.
- `etat-major.record.create-draft`: publishes the previewed task or feature edit as a draft pull request, only when draft publishing is configured and the digest still matches a fresh preview, and remembers the pull request.
- `etat-major.milestone.create-draft`: publishes a previewed milestone move as a draft pull request when the preview digest still matches the current file, and remembers the pull request.
- `etat-major.milestone.status`: reads the latest saved milestone link and its GitHub status, and for a merged one whether the workspace has the change (`in`, `behind` or `unknown`).
- `etat-major.milestone.prepare-move`: reads the matching milestone source and returns a bounded Git patch that moves it to another horizon. It never writes.
- `etat-major.research-brief.generate`: generates a bounded project brief on demand using the current settings revision and returns the preview text. The optional `kind` is `competitor` (the default), `comparison` or `market`; the last two need exporter 0.9.0 or newer and answer `VERSION_UNSUPPORTED` otherwise.
- `etat-major.task.context-pack`: runs `task context` for one task of the configured project, using the current settings revision, and returns the text, how many unseen characters it wrote as codes and when it was prepared, or a fixed code with the field État-major refused. Never cached, one at a time, and it writes nothing.
- `etat-major.projects.list`: the selections saved in settings and the Paseo projects that hold records. The daemon asks Paseo for the project folders itself and runs nothing.
- `etat-major.roadmap.preview`: runs `research roadmap-preview` on a pasted proposal (with the optional `schema` marker added for exporters 0.7.0 and newer) for the configured project, using the current settings revision, and returns a patch of new milestone and feature files or the refused field. It never writes.
- `etat-major.research.import-preview`: runs `research import --preview` on a pasted answer (exporter 0.8.0 or newer) for the configured workspace, using the current settings revision, and returns the patch, the research id and the findings it lists, or the refused field. It writes nothing.
- `etat-major.research.create-draft`: publishes the combined import and roadmap patches as one draft pull request of new files, only when draft publishing is configured and the preview digest still matches a fresh preview, and remembers the pull request.
- `etat-major.research.review-prepare` and `etat-major.decision.prepare` (exporter 0.8.0 or newer): run `research review propose` (after reading the record's current revision with `research review revision`) or `decision propose` on the typed fields for the configured workspace, using the current settings revision, check that the patch is the one change asked for, and return it, a draft offer when publishing is configured, or the refused field. They write nothing.
- `etat-major.research.review-create-draft` and `etat-major.decision.create-draft`: publish the previewed review or Decision patch as a draft pull request, only when draft publishing is configured and the digest still matches a fresh preview, and remember the pull request.
- `etat-major.status.get`: `{version, configured, lastError}`, where `lastError` is the last export attempt's error code
  (either view) or null.
- `etat-major.review.prepare`: reads the matching task source and returns a bounded Git patch for a review proposal.
- `etat-major.milestone.prepare-editor`: verifies a milestone move preview against the public GitHub base and returns the editor URL and proposed file.
- `etat-major.review.prepare-editor`: verifies the preview against the public GitHub base and returns the editor URL and proposed file.
- `etat-major.review.create-draft`: publishes the confirmed proposal to the project's GitHub repository, when the private file allows it.
- `etat-major.publishing.status`: says where the current project publishes, or why it does not (`off`, `no-repository` or `not-listed`). It never returns the token.
- `etat-major.review.status`: reads the latest saved review link and its GitHub status for a task, and for a merged one whether the workspace has the change (`in`, `behind` or `unknown`).
- `etat-major.proposals.pending`: read-only. Lists the proposal PRs this plugin saved links for (task review, milestone, decision, source review, Brainstorm, and task or feature edits) that are still draft, open or unavailable, or merged but not known to be in the workspace, as `{kind, subject, number, state}` only (plus `workspace: "behind"` or `"unknown"` on a merged one, which lists a task or feature edit changes, and one `repository` name when a row opens its pull request), at most 10 per call and newest first. It reads the saved links and the cached Planning export (it never runs an exporter) and checks each PR through the same verified read-only request as the two status calls above. States are cached in memory for 5 minutes (an unavailable one for 30 seconds) and cleared when a new proposal PR is made; a merge is remembered until the plugin stops, and a merged one is compared with the workspace on each call until its change has arrived. That comparison adds read-only GitHub requests and reads only the record's own files; one that fails reads `unknown`. Answers `{kind:"not-configured"}` without any request when GitHub is not set up and `{kind:"unavailable"}` when it cannot tell. A PR seen closed is left out, and is checked again after five minutes only when fewer than ten others need a check, so one reopened on GitHub comes back. It answers `not-configured` when the host cannot publish, and `no-destination` when the host can but this project names no repository it may publish to.
- `etat-major.review.details`: reads the authored criteria for the matched task and shows the reviewer and date when Planning confirms acceptance.

Export results are `{ok:true, data, exportedAt, version}` or `{ok:false, code}` with one of the fixed codes in
`shared/errors.ts` (the UI maps one state per code). A successful Planning reply can also carry `architectureEvidence`.
Both caches key on executable, workspace, and project. The Planning cache also keys on all three recording paths.
Plugin cleanup clears the in-memory caches and drops exports that finish afterwards.
Runner logs carry a code and a redacted line, never a setting value.

## Development
    npm ci --ignore-scripts
    npm run typecheck
    npm test

## Verification

The published v0.9.1 tag ran on Paseo 0.20.3 with exporter v0.5.1. Planning, Discover, milestone detail, and the research brief preview and clipboard passed at desktop and compact widths. [Plugin v0.9.1](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.9.1) · [Paseo v0.20.3](https://github.com/getpaseo/paseo/releases/tag/v0.20.3)

The published v0.9.0 tag ran in an isolated Paseo 0.19.1 host with exporter v0.5.1 and a NetLens workspace copy. At desktop and 390-pixel widths, the read-only preview and copied text matched the CLI brief. The separate live NetLens instance was also verified on v0.9.0 with exporter v0.5.1 before the daemon upgrade. Live Planning and Discover calls and refreshes passed, Planning returned milestone data, and the brief response matched the CLI. Live client verification and the full research-to-roadmap pilot are tracked in the roadmap. [Release](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.9.0) · [Pilot next steps](ROADMAP.md#whats-next)

The v0.8.0 public tag ran on Paseo 0.19.3. The compact-width web check verified the GitHub editor handoff, and the live pilot daemon prepared all three review outcomes. [v0.8.0 release](https://github.com/bearyjd/paseo-etat-major/releases/tag/v0.8.0)

The v0.3.0 candidate ran on Paseo 0.19.2 with État-major v0.3.0. The bundled web client
showed the pilot's recorded Floorplan revision, coverage and missing Trail evidence. It opened a pre-existing
test session and returned to the exact task at desktop and phone-sized widths. An unlinked task showed an
explanation and stayed open.

The native Android pilot opened Planning and Discover and followed the cited finding, code targets, and Delivery
return. [Device and version details](docs/TRACE-PILOT.md#pilot-readiness)

The public `v0.1.0` tag installed on Paseo 0.19.1 with État-major v0.2.0. The bundled Chromium web client ran Planning,
Discover, and the task-to-decision round trip against the Harbor fixture. The test covered the client trust prompt,
dark theme, a rejected decision, and a 390-pixel viewport. Earlier Paseo 0.17.4 smoke checks compared task lanes and Discover titles with CLI output and
exercised invalid settings and the older-exporter hint.

## Unproven

- The full native acceptance checklist beyond the tested Android pilot flow.
- The Brainstorm walk on a device or in a running Paseo client. Automated tests cover its steps, and the runner was checked against a real exporter.
- The Import findings, Link findings and combined draft PR steps against the tagged exporter 0.8.0 and a real GitHub repository. The runner was checked against État-major's default branch (reporting 0.7.0) behind a version shim, and its patches are recorded in `fixtures/exports/0.8-dev-*.patch` (a development build, not a tagged one); the combined draft publisher is covered by a mocked GitHub only.
- The feature comparison and market briefs, changes since a review and the context pack on a real phone. With the tagged exporter 0.9.0 they were checked on 2026-12-24 in headless Chromium at 390 and 360 pixels, on an isolated Paseo 0.22.1 host.
- Forced timeout and process-group cleanup during an export run by the plugin's runner on the deployment host. The automated runner tests exercise cleanup.
- The remove-then-install update path with a newer tag.

## Layout

- [Architecture](docs/CODEMAPS/architecture.md) covers the entry points, package, and runtime boundaries.
- [Client screens and trace](docs/CODEMAPS/client.md) covers navigation, records, and display behavior.
- [Exporter and RPCs](docs/CODEMAPS/exporter.md) covers settings, validation, caching, and execution.
- [Fixtures](fixtures/README.md) explains how to regenerate the synthetic workspace exports.

## Sanitization limits
`sanitize.ts` strips ZWNJ and ZWJ (U+200C, U+200D) and variation selectors. Persian, Urdu and Kurdish orthography
that needs ZWNJ, and ZWJ emoji sequences, therefore render degraded. That is acceptable for plain-text titles; revisit
if non-Latin projects appear.

See `SECURITY.md`. License: MIT.
