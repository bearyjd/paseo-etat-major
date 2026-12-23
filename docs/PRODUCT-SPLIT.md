# État-major and the plugin: who does what

This note is a proposal. It sets the intended split between the État-major application and this Paseo plugin, and it separates what the plugin does today from what it would add.

## The split

- **État-major** is where you brainstorm and build roadmaps and milestones. It owns the project vision, research, decisions, features, milestones and their records. Authoring happens there.
- **The plugin** is the principal graphical interface to État-major inside Paseo. You use it to navigate a project, explore the trace from a task to its decision and research, and modify records through reviewed changes.

The plugin should not grow its own authoring logic. When a behaviour decides what a roadmap or milestone should say, it belongs in État-major. When it helps a person find, read, compare or change a record, it belongs in the plugin.

## How it is used

Records are modified from a phone or a computer, not only reviewed there. The work is a loop. You explore the roadmap and its milestones, propose a change, review the previewed patch, then explore again to see the result. Each plugin screen should work at phone and desktop widths, and each change should return you to where you were exploring.

## What the plugin does today

| Job | Plugin surface | Status |
| --- | --- | --- |
| Navigate | Sidebar project row, Planning lanes, Milestones (Now, Next, Later), return from a linked session | Shipped |
| Explore | **Why this task**, Discover decisions and research, Delivery links back to work, Code targets | Shipped |
| Modify | Approve, reject or request rework on a task, previewed as a Git patch, public GitHub editor handoff, optional draft PR | Shipped |
| Modify | Move a milestone between Now, Next and Later as a previewed Git patch | Shipped (patch preview, copy, public GitHub editor handoff, draft PR and PR status) |
| Modify | Edit a milestone's outcome, target date and checkpoints (**Edit details**) as a previewed Git patch from État-major's `milestone propose`, with the same draft PR and PR status as a move | Shipped (needs exporter v0.6.0 or newer) |
| Modify | Add or remove task and feature acceptance items and task dependencies, previewed as a Git patch from État-major's `record propose` | Shipped (patch preview and copy; needs exporter v0.6.0 or newer). Optional draft PR on `main`, not yet released |
| Start brainstorming | **Generate project brief** copies a research brief for an outside tool | Shipped |
| Start brainstorming | **Send to session** sends the shown brief, on one confirming tap per run, to one existing session labelled `etat-major-research=<project>`. Queued, no credential, no reply read, no session created | Shipped in plugin v0.11.9 (Paseo 0.18.2 or newer, not yet verified on a device) |
| Brainstorm | **Brainstorm** walk: notes stay on screen, and a pasted proposals object becomes a patch built by État-major, preview and copy only | Shipped in plugin v0.10.4 (not yet verified on a device) |

Modification today means a bounded change to one task file that goes through Git review. The plugin never writes to the workspace, and the workspace stays a read-only clone.

## What belongs in État-major, not the plugin

- Writing or rewriting the vision, features, milestones and acceptance criteria.
- Running or importing research, and deciding which findings count.
- Generating roadmap patches from research.
- Validating the workspace.

The plugin may start these (for example by copying a brief) but should not reimplement them.

## Proposed: wider modification

To be the principal GUI, the plugin will eventually need to change more than task review state. The candidates, in the order that adds the least risk:

1. **Milestone edits as proposals.** Moving a milestone between Now, Next and Later now previews a Git patch from État-major's own command when the exporter provides `revision`, copies it on request and publishes it as a draft PR. Outcome, target date and checkpoints can now be edited the same way. Task and feature acceptance items and task dependencies (the blockers) can be edited through `record propose`, preview and copy only. The change travels the same review path as task proposals. No workspace write. The daemon remembers the pull request and the milestone shows its status when it reopens.
2. **Decision and research status as proposals.** Mark a finding reviewed or a decision accepted or rejected, previewed and reviewed the same way.
3. **Create records as proposals.** The Brainstorm walk (plugin v0.10.4) already turns pasted proposals into a Git patch of new milestones and proposed features, built by État-major's `research roadmap-preview`, preview and copy only. Still future: starting a draft milestone or feature directly from a Discover finding, and publishing that patch as a draft PR.
4. **Direct writes through État-major.** The plugin asks État-major to apply an approved change to the workspace. This is the only step that reverses the current boundary.

Steps 1 to 3 need an upstream contract that accepts a bounded, versioned proposal for each record type and returns a patch. Step 4 additionally needs the Security changes below. Do not start step 4 until a pilot shows that reviewers need it.

## What changing the boundary requires

- A decision from the maintainer that direct writes are in scope. The roadmap lists workspace writes as out of scope today.
- An update to `SECURITY.md`: the workspace stops being a read-only clone, the runner would run a write command, and a paired client could trigger it. The accepted risks list would need a new entry for that.
- Writes go only through the État-major executable, never from plugin code, and each one needs a previewed patch and an explicit confirmation naming the file and the change.
- Tests that fail if client code writes to the workspace or if a write runs without a confirmed preview.

## Open questions

1. Answered: `etat-major milestone propose` (État-major v0.6.0) accepts a bounded `etat-major/milestone-proposal@1` file for one existing milestone and prints a patch. It can change horizon, outcome, target date and checkpoints. Milestones have no blocker or acceptance fields upstream: blockers derive from task dependencies and acceptance lives on features and tasks. Those are edited through `etat-major record propose` (État-major v0.6.0, plugin v0.10.0): task dependencies, and task and feature acceptance items. There is no milestone-level blocker or acceptance edit, because the milestone has no such fields.
2. Answered for milestone moves: each exported milestone carries a `revision`. The preview sends it as `base`, and État-major refuses with **stale** when the record has changed since the export. The plugin then says État-major has newer records and asks for a refresh, so no patch is built on old data. The 15-minute clock warning stays as the weaker, time-based signal. Exporters without `revision` keep the horizon-only patch path and no revision check.
3. After a change merges, how does the plugin bring you back to the same place in the roadmap with the refreshed data?

Until these are answered, new plugin work is limited to navigation, exploration and Git-reviewed proposals.
