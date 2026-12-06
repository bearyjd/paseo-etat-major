import { useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { REASON_LIMIT, REVIEWER_LIMIT, ReviewInput, reviewPrepare } from "../shared/review-contract.ts";
import { Button } from "./controls.tsx";
import type { Styles } from "./styles.ts";

type Outcome = ReviewInput["outcome"];
const labels = { approve: "Approve", reject: "Reject", rework: "Request rework" } satisfies Record<Outcome, string>;
const errors = {
  unavailable: "The review patch could not be prepared. Check the connection and try again.",
  "not-in-review": "This task is no longer available for review. Refresh Planning.",
  "task-changed": "The source task could not be matched to this review. Refresh Planning and check the workspace.",
};

export function TaskReview({ styles, taskId }: { styles: Styles; taskId: string }) {
  const prepare = useRpc(reviewPrepare);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reviewer, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [patch, setPatch] = useState<string | null>(null);
  const patchPreview = patch?.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => "\r\n\t".includes(char) ? char : "\uFFFD");
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function preview() {
    const input = ReviewInput.safeParse({ task: taskId, outcome, reviewer, reason });
    if (!input.success) {
      setNotice({ text: "Enter your reviewer name and a reason for rejection or rework.", error: true });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await prepare(input.data);
      if (result.ok) {
        setPatch(result.patch);
      } else {
        setNotice({ text: errors[result.code], error: true });
      }
    } catch {
      setNotice({ text: errors.unavailable, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function copyPatch(value: string) {
    try {
      await copyText(value);
      setNotice({ text: "Git patch copied.", error: false });
    } catch {
      setNotice({ text: "Clipboard unavailable.", error: true });
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Review task</Text>
      {outcome === null ? (
        <View style={styles.row}>
          <Pressable accessibilityRole="button" onPress={() => setOutcome("approve")} style={styles.reviewApprove}>
            {Icon ? <Icon name="ThumbsUp" size={16} color={styles.text.success.color} /> : null}
            <Text style={styles.text.success}>Approve</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setOutcome("reject")} style={styles.reviewReject}>
            {Icon ? <Icon name="ThumbsDown" size={16} color={styles.text.danger.color} /> : null}
            <Text style={styles.text.danger}>Reject</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setOutcome("rework")} style={styles.reviewRework}>
            <Text style={styles.text.warning}>Request rework</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.stack}>
          <Text style={styles.text.strong}>{labels[outcome]}</Text>
          {patch === null ? (
            <>
              <TextInput accessibilityLabel="Reviewer name" placeholder="Reviewer name" placeholderTextColor={styles.text.muted.color}
                autoComplete="off" maxLength={REVIEWER_LIMIT} value={reviewer} editable={!busy} onChangeText={setReviewer}
                style={[styles.reviewInput, styles.text.body]} />
              {outcome !== "approve" ? (
                <TextInput accessibilityLabel="Reason" placeholder="Reason" placeholderTextColor={styles.text.muted.color}
                  multiline maxLength={REASON_LIMIT} value={reason} editable={!busy} onChangeText={setReason}
                  style={[styles.reviewInput, styles.text.body]} />
              ) : null}
              <Button styles={styles} label={busy ? "Preparing Git patch" : "Preview Git patch"} disabled={busy}
                onPress={() => void preview()} />
            </>
          ) : (
            <>
              <Text style={styles.text.body}>Apply this patch on a branch and open a pull request for review.</Text>
              {patchPreview !== patch ? <Text style={styles.text.muted}>Copy the Git patch to keep the source file’s original characters.</Text> : null}
              <Text selectable={patchPreview === patch} style={styles.text.patch}>{patchPreview}</Text>
              {typeof copyText === "function" ? <Button styles={styles} label="Copy Git patch" onPress={() => void copyPatch(patch)} /> : null}
            </>
          )}
          <Button styles={styles} label="Back to review actions" disabled={busy}
            onPress={() => { setOutcome(null); setPatch(null); setNotice(null); setReason(""); }} />
        </View>
      )}
      {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
    </View>
  );
}
