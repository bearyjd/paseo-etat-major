import { useState } from "react";
import { Text, View } from "react-native";
import { copyText } from "@getpaseo/plugin/client/ui";
import { Button } from "./controls.tsx";
import type { Styles } from "./styles.ts";

// Fixed command lines for the person to run in their own terminal. Plain text only: nothing here is built from
// input, and the only control copies the lines to the clipboard. Nothing is run, started, sent or written.
export function FixTemplate({ styles, lines, note }: { styles: Styles; lines: readonly string[] | undefined; note?: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  if (!lines || lines.length === 0) return null;
  const copy = async () => {
    try {
      await copyText(lines.join("\n"));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <View style={styles.tight}>
      {note ? <Text style={styles.text.body}>{note}</Text> : null}
      {lines.map((line) => <Text key={line} selectable style={styles.text.body}>{line}</Text>)}
      {typeof copyText === "function" ? (
        <Button styles={styles} label="Copy commands" accessibilityLabel="Copy the commands to the clipboard. Fill in your folder before running them." onPress={() => void copy()} />
      ) : null}
      {copied === "done" ? <Text accessibilityRole="alert" style={styles.text.success}>Commands copied. Run them in your own terminal.</Text> : null}
      {copied === "failed" ? <Text accessibilityRole="alert" style={styles.text.warning}>Could not copy. Select the lines above instead.</Text> : null}
    </View>
  );
}
