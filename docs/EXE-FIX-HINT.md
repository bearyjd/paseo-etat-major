# Proposal: a copyable fix command when the executable is refused

**Status: option A is implemented (unreleased). Option B is not built.** The maintainer chose option A on 2026-12-18 and answered the four questions in section 6 as recorded there. The rest of this document is the proposal as it was reviewed; sections 1 to 5 describe the state before the change.

## 1. Problem

On 2026-12-18 a new État-major exporter was installed under a shell umask of 002. The executable and its directories came out group-writable, and the plugin refused it with "the binary is unavailable" (reason `FILE_WRITABLE`). The fix was one command, `chmod -R go-w <install dir>`, but nothing on the screen said so. A person asked whether the plugin had a button to fix permissions. It has none, and it should not have one (section 4). A copyable command, shown with the refusal, would have saved the investigation.

## 2. What exists today

Checked against `main` (v0.11.9) on 2026-12-18.

| Fact | Where |
| --- | --- |
| The runner refuses an executable and returns `EXE_INVALID` with one reason from a closed set: `BAD_PATH`, `WRONG_NAME`, `NOT_FILE_OR_MISSING`, `WRONG_OWNER`, `OWNER_UNKNOWN`, `FILE_WRITABLE`, `UNTRUSTED_DIRECTORY`, `INSIDE_WORKSPACE`, `WILL_NOT_START`. | `shared/errors.ts`, `server/validate-exe.ts` |
| The reason "carries no path, id or error text". It never names the user or the directory that failed. | `shared/errors.ts` |
| A file that is group- or world-writable is `FILE_WRITABLE`. A directory above it that is not owned by the daemon user or root, or is group- or world-writable (a root-owned sticky directory excepted), is `UNTRUSTED_DIRECTORY`. | `server/validate-exe.ts` |
| The README already tells people to create the exporter's virtual environment with `umask 022` if the host normally makes new files group-writable. | README, exporter install section |
| Only the runner starts a process, and the plugin writes nothing outside its own private files. | `SECURITY.md`, `tests/guard.test.ts` |

## 3. Which refusals have a fix a person can copy

| Reason | A copyable command helps? |
| --- | --- |
| `FILE_WRITABLE` | Yes: remove group and world write from the install folder. |
| `UNTRUSTED_DIRECTORY` | Partly: the same command on the install folder, plus a command to list the folders above it. The plugin does not say which one failed. |
| `WRONG_OWNER`, `OWNER_UNKNOWN` | No command. Reinstall as the daemon's user. A `chown` needs privileges the plugin must not suggest. |
| `BAD_PATH`, `WRONG_NAME`, `NOT_FILE_OR_MISSING`, `INSIDE_WORKSPACE` | No command. The setting is wrong, so the hint is a sentence pointing at Settings. |
| `WILL_NOT_START` | No command. The hint is a sentence: run the executable with `--version` yourself. |

## 4. Rules the change must keep

| # | Rule |
| --- | --- |
| 1 | No button runs the command. The plugin shows text and a copy control, and the person runs it in their own terminal. A self-repairing plugin would have to start a process and change files outside its folder, and it would weaken the check, whose point is that nobody else can swap the program the daemon runs. |
| 2 | The refusal itself is unchanged. It still carries no path, user name or system error text, in the response, the log or any message. |
| 3 | A command is never built from text the validator has not accepted as a clean path. A path containing a quote, a space, a newline or a shell character must not become part of a command. |
| 4 | Only commands that remove permissions are suggested (`chmod go-w`, a read-only `find` or `ls -ld`). Never `chown`, `sudo`, `rm`, or anything recursive on a parent directory. |
| 5 | The validation rules do not change, and neither do the accepted modes. |
| 6 | The hint is plain text, with no markup built from untrusted input. |

## 5. Options

### A. A fixed template with a placeholder (recommended first)

The refusal for `FILE_WRITABLE` and `UNTRUSTED_DIRECTORY` shows a short sentence and a copyable template:

    chmod -R go-w <the folder that holds your etat-major install>
    find <that folder> -perm /022 -not -type l

The person fills in the folder they typed into Settings. The text is a constant, so no untrusted text enters it and rules 2 and 3 hold with no extra work. It is slightly less convenient, but it carries no path through any new channel.

### B. A command built from the configured path

The Settings screen already shows the `executable` value the person typed. Build the command in the client from that value only when it matches a conservative character set (letters, digits, `.`, `_`, `-`, `/`), and quote it. For `FILE_WRITABLE` it would be `chmod go-w` on the file itself and on its install folder.

- For: one tap to copy a command that works as shown.
- Against: it is the first place a path becomes part of a shell command, so rules 3 and 4 need tests with hostile paths. It cannot name the failing directory for `UNTRUSTED_DIRECTORY`, because the reason does not say which one it is.

### C. Do nothing, keep the README line

The README says to use `umask 022`. Cost: the refusal stays opaque for the next person.

## 6. Recommendation and questions for the maintainer

**Recommended: A, with one sentence per other reason (section 3).** It meets the need and adds no new path into a command. Consider B only if people find the template too much work.

1. Is A enough, or should the plugin build the command from the configured path (B)?
2. Should the hint appear in Settings, in the refusal on each screen, or both?
3. Should the sentence for `WRONG_OWNER` and `OWNER_UNKNOWN` say "reinstall as the daemon's user", or stay silent?
4. Is `umask 022` guidance in the hint worth showing, or only the repair command?

### Decisions (maintainer, 2026-12-18)

1. **Option A** (fixed text, no path). Option B, a command built from the configured path, is not built and would need a new decision.
2. **Where it shows:** wherever the `EXE_INVALID` refusal is rendered (Planning and Discover first load and failed refresh, the task and decision trace sections, the Brainstorm context step and the project brief card) and in Settings next to the Executable field. Settings does not know the refusal reason, so it shows the fixed template with a fixed note.
3. **`WRONG_OWNER` and `OWNER_UNKNOWN`** get one plain sentence, "install the exporter as the user that runs the Paseo daemon", and no command.
4. **`FILE_WRITABLE`** also says to create the environment under `umask 022` next time.

### What was built

- One closed map, `EXE_REASON_VIEWS` in `client/view-model.ts`, from every `ExeReason` to a constant sentence and hint. It is a `Record<ExeReason, ...>`, so a reason without a hint does not compile, and `tests/exe-fix-hint.test.ts` also checks it at run time. Only `FILE_WRITABLE` and `UNTRUSTED_DIRECTORY` carry the two template lines (`PERMISSION_FIX_TEMPLATE`).
- `client/FixTemplate.tsx` draws the lines as selectable plain text with one **Copy commands** button, labelled for screen readers. The text wraps, so it stays readable at the largest font size and a phone width.
- No path, user name, id or system error text enters a hint, response or log. The refusal (`code` and `reason`), the validator and the accepted modes are unchanged. No button runs anything, and no process, network call or write was added (`tests/guard.test.ts` passes unmodified).
- The [maintainer accepted the native device check](#maintainer-acceptance).

## 7. Tests first and exit evidence

- A test per reason: the hint is exactly the expected constant text, and no refusal response, log line or message gains a path, user name or system error text.
- For B only: hostile paths (spaces, quotes, `$()`, backticks, newlines, a leading `-`, non-ASCII) never produce a command, and a clean path produces exactly the expected quoted command.
- The source guard still passes: no new process, no new network call, no write.
- Check that the template and copy control fit and are readable at the largest system font size. The maintainer records the acceptance decision.

### Native device verification

On 2026-12-21, a Pixel 8 Pro running Android 17 and Paseo 0.22.1 displayed the `FILE_WRITABLE` refusal at 200% system font scale. The isolated Paseo 0.22.1 host loaded plugin commit `5998970` and used a disposable group-writable executable to trigger the refusal.

The refusal text and both command lines wrapped inside the card. A short scroll brought the entire **Copy commands** button into view. Pasting into an unsent test composer confirmed the clipboard matched the two-line template exactly, including the newline. The test stopped at copying and restored the original font scale.

### Maintainer acceptance

On 2026-12-21, the maintainer accepted the [Pixel 8 Pro verification](#native-device-verification) of the copyable permission hint at 200% font scale.

## 8. Out of scope

- A button that changes permissions or ownership, or runs anything.
- Changing what the validator accepts.
- Showing the path, the user name or the failing directory in any refusal.
