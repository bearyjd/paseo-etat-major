import { useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { milestonePrepareMove, type MilestoneMoveResult } from "../shared/milestone-contract.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import { Button } from "./controls.tsx";
import type { Styles } from "./styles.ts";

const LABELS = { now: "Now", next: "Next", later: "Later" } as const;
const errors = {
  unavailable: "The move could not be prepared. Check the connection and try again.",
  "milestone-changed": "The milestone could not be matched to its source file. Refresh Planning and check the workspace.",
  "not-prepared": "A patch could not be prepared from this file. Check that its horizon is now, next or later and that the file is not very large.",
  "no-change": "The milestone is already in that horizon.",
} satisfies Record<Extract<MilestoneMoveResult, { ok: false }>["code"], string>;

// Proposes a horizon change as a Git patch. It never writes to the workspace.
export function MilestoneMove({ styles, milestone, horizon }: { styles: Styles; milestone: string; horizon: (typeof HORIZONS)[number] }) {
  const prepare = useRpc(milestonePrepareMove);
  const [patch, setPatch] = useState<{ text: string; horizon: (typeof HORIZONS)[number] } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = patch?.text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => "\r\n\t".includes(char) ? char : "�");

  async function move(target: (typeof HORIZONS)[number]) {
    setBusy(true);
    setNotice(null);
    setPatch(null);
    try {
      const result = await prepare({ milestone, horizon: target });
      if (result.ok) setPatch({ text: result.patch, horizon: target });
      else setNotice({ text: errors[result.code], error: true });
    } catch {
      setNotice({ text: errors.unavailable, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await copyText(text);
      setNotice({ text: "Git patch copied.", error: false });
    } catch {
      setNotice({ text: "Copying is unavailable here. Select the patch text instead.", error: true });
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.text.strong}>Propose a horizon change</Text>
      <Text style={styles.text.muted}>This prepares a Git patch for review. It does not change the workspace.</Text>
      <View style={styles.row}>
        {HORIZONS.filter((item) => item !== horizon).map((item) => (
          <Button key={item} styles={styles} label={`Move to ${LABELS[item]}`} disabled={busy} onPress={() => void move(item)} />
        ))}
      </View>
      {patch && preview !== undefined ? (
        <>
          <Text style={styles.text.body}>{`Proposed move to ${LABELS[patch.horizon]}. Apply this patch on a branch and open a pull request for review.`}</Text>
          {preview !== patch.text ? <Text style={styles.text.muted}>Copy the Git patch to keep the source file’s original characters.</Text> : null}
          <Text selectable={preview === patch.text} style={styles.text.patch}>{preview}</Text>
          {typeof copyText === "function" ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(patch.text)} /> : null}
        </>
      ) : null}
      {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
    </View>
  );
}
