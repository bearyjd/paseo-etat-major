# Security

- Paseo plugin server code runs in an unsandboxed subprocess with the daemon user's privileges. Review the code before installing.
- The `executable` setting is an execution pointer: whatever path it names will be run by the daemon. Only point it at a binary you trust and that only you can write to. The plugin validates it, but validation is not a sandbox.
- Pin a release tag when installing from git (`paseo plugin install git:bearyjd/paseo-etat-major --ref vX.Y.Z`), never a branch: a branch can change under you and the plugin runs with the daemon's privileges.
- This plugin reads the configured workspace and uses the app's existing Paseo connection for session handoff. It uses Paseo's selected-host access when reading task labels and opening a session. It reads no agent credentials or config, registers no agent hooks, and starts or queues no agent work. The only place that may spawn a process is `server/runner.ts`, which runs the configured `etat-major` executable with a scrubbed environment and no shell.
- Keep the workspace a read-only clone that you update by hand. The plugin reads the local checkout.
- Review proposals read only one matched task file and return a bounded Git patch to the requesting app. The reviewer supplies their name, and the Git review process verifies the claim.
- Milestone horizon proposals read one matched milestone file and return a bounded Git patch to the requesting app. The server rewrites no file and starts no process for them, and it refuses a milestone that the current export does not list exactly once, or whose file no longer carries the horizon the export showed. Publishing one uses the same draft publisher, so it needs the same private credential file, an explicit **Create draft PR** action, and an unchanged preview. Milestone branches use their own prefix and the publisher keeps no record of them.
- The optional GitHub editor handoff uses unauthenticated, read-only requests to `api.github.com` to verify the public repository and source blob. The proposed file goes to the requesting client, which puts it on the clipboard only when the reviewer selects **Copy proposed file**. Opening the editor sends GitHub the repository, branch and file path. The reviewer pastes the proposal and submits it in GitHub.
- Optional draft publishing reads a daemon-owned private credential file. An explicit review or milestone action sends the proposed task or milestone file to the configured repository through `api.github.com`. The server checks the preview identity and the source blob before writing a review branch and draft PR.
- The daemon saves review PR numbers, proposal commit identities, reviewer names, and reasons in a private directory beside its GitHub configuration. Checking a saved link sends a read-only request for that PR and verifies the repository and task branch before displaying proposal details.
- **Generate project brief** runs `etat-major research brief project:PROJECT` against the host-configured workspace.
  The runner reads a daemon-owned private output file of at most 128 KiB, verifies the configured project's header, and removes the temporary directory.
  The requesting client shows the brief as selectable plain text and copies it only on request. The brief can contain content from the project vision. Review it before sharing it with an external research tool.
- Planning and Discover sanitize their exported text before rendering it as plain text. The research brief validates bounded UTF-8 text and renders it without Markdown interpretation. [Architecture and runner details](docs/CODEMAPS/exporter.md)

## Accepted risks

- **Execution pointer.** A paired client with settings access can select the `etat-major` executable the daemon runs. The runner checks the file owner, permissions, and resolved location outside the workspace. It also checks ancestors of both the configured and resolved paths and permits root-owned sticky directories such as `/tmp`. Treat settings access as code-execution access.
- **`setsid` escape.** The exporter runs in its own process group, which is killed on timeout and after every call. A descendant that calls `setsid` leaves the group and survives; this cannot be prevented without a sandbox.
- **BUSY cycling.** Only one export runs at a time, and a call for the other view, or a different workspace or project, while one runs gets `BUSY`. A paired client can keep alternating keys to starve others. This is accepted as a denial of service within the paired-client trust model.
- **Shared draft publisher.** Paired clients with access to the plugin can use the configured publisher. Use a token scoped to one repository, and rely on repository branch protection and Git review for acceptance.

Report problems privately to the repository owner via GitHub security advisories.
