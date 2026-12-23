import { useState } from "react";
import { Text, View } from "react-native";
import { Button } from "./controls.tsx";
import { OUTDATED, type ReviewChangesVm } from "./review-changes-model.ts";
import type { Styles } from "./styles.ts";

// Beside a reviewed record: what État-major says changed since the review. The diff opens on a tap.
// outdated: the export on screen is old or could not be refreshed, so its comparison may no longer hold.
export function ReviewChangesBlock({ styles, changes, outdated }: { styles: Styles; changes: ReviewChangesVm | null; outdated: boolean }) {
  const [shown, setShown] = useState(false);
  if (changes === null) return null;
  const attention = changes.state === "changed" || changes.state === "unverified";
  return (
    <View style={attention ? styles.cardWarning : styles.card}>
      <Text style={attention ? styles.text.warningStrong : styles.text.muted}>{changes.headline}</Text>
      {changes.notes.map((note) => <Text key={note} style={styles.text.body}>{note}</Text>)}
      {outdated && changes.state !== "unsupported" ? <Text style={styles.text.warning}>{OUTDATED}</Text> : null}
      {changes.diff.length === 0 ? null : (
        <Button styles={styles} tall label={shown ? "Hide what changed" : "Show what changed"} onPress={() => setShown(!shown)} />
      )}
      {shown && changes.diff.length > 0 ? (
        <>
          <Text selectable style={styles.text.patch}>{changes.diff.join("\n")}</Text>
          <Text style={styles.text.muted}>Links, paths and some known token formats are hidden where État-major recognised them, so a changed line can look the same on both sides. Other secrets are shown as written. Check the lines before you share them.</Text>
        </>
      ) : null}
    </View>
  );
}
