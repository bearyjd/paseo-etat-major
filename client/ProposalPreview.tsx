import { Text, View } from "react-native";
import type { ProposalDraftResult, ProposalFailureCode } from "../shared/discover-proposal-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { Button } from "./controls.tsx";
import { PatchOnlyNote } from "./PatchOnlyNote.tsx";
import type { Styles } from "./styles.ts";

// The shared tail of the review and decision screens: the patch as plain text, a copy button and, only when publishing is
// configured, a separate draft pull request button. It holds no state and sends nothing itself.

/** Plain sentences for each refusal. `thing` names what was being prepared. */
export function proposalFailure(code: ProposalFailureCode, thing: string): string {
  switch (code) {
    case "exporter-too-old": return `${thing} needs État-major 0.8.0 or newer. Update État-major to use this. Everything else works as it is.`;
    case "stale": return "This record changed after this export. Refresh Discover, check the current record, then preview again.";
    case "refused": return "État-major did not accept this.";
    case "settings-changed": return "The settings changed, so nothing was prepared. Preview again.";
    case "unavailable": return "The patch could not be prepared. Check the connection and Settings, then try again.";
  }
}

export function draftFailure(code: Extract<ProposalDraftResult, { ok: false }>["code"] | "failed"): string {
  switch (code) {
    case "changed": return "The record, the settings or the destination changed since the preview. Preview again before you create a draft.";
    case "base-changed": return "The repository's default branch changed, so nothing was published. Preview again.";
    case "pr-closed": return "A pull request for this change was already closed or merged. If it was merged, pull the workspace on the host. If it was closed, reopen it on GitHub or change what you propose.";
    case "github-failed": return "GitHub could not complete the request. Nothing was merged. Try again.";
    case "unavailable": return "Draft publishing is not configured.";
    case "failed": return "The draft could not be created. Try again.";
  }
}

// Hidden and reordering characters are shown as a marker; copying keeps what was returned.
const visible = (text: string) => text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => ("\r\n\t".includes(char) ? char : "�"));

export interface Notice { readonly text: string; readonly error: boolean }

export function ProposalPreview({ styles, patch, note, repository, busy, canCopy, notice, onCopy, onDraft }: {
  styles: Styles; patch: string; note: string; repository: string | undefined; busy: boolean; canCopy: boolean; notice: Notice | null;
  onCopy: () => void; onDraft: () => void;
}) {
  const shown = visible(patch);
  return (
    <View style={styles.stack}>
      <Text style={styles.text.body}>{note}</Text>
      {repository ? (
        <>
          <Text style={styles.text.muted}>{`Create draft PR writes a branch and a draft pull request with exactly this patch to ${repository}. It never merges anything.`}</Text>
          <Button styles={styles} label={busy ? "Creating draft PR" : "Create draft PR"} disabled={busy} onPress={onDraft} />
        </>
      ) : <PatchOnlyNote styles={styles} />}
      {canCopy ? <Button styles={styles} label="Copy Git patch" onPress={onCopy} /> : null}
      {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{sanitizeText(notice.text, CAPS.prose)}</Text> : null}
      <Text selectable={shown === patch} style={styles.text.patch}>{shown}</Text>
    </View>
  );
}
