import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { REASON_LIMIT, REVIEWER_LIMIT, ReviewInput, reviewCreateDraft, reviewPrepare } from "../shared/review-contract.ts";
import { Button } from "./controls.tsx";
import type { Styles } from "./styles.ts";

type Outcome = ReviewInput["outcome"];
const labels = { approve: "Approve", reject: "Reject", rework: "Request rework" } satisfies Record<Outcome, string>;
const errors = {
  unavailable: "The review patch could not be prepared. Check the connection and try again.",
  "not-in-review": "This task is no longer available for review. Refresh Planning.",
  "task-changed": "The source task could not be matched to this review. Refresh Planning and check the workspace.",
};
const draftErrors = {
  unavailable: "Draft PR publishing is unavailable on this daemon.",
  "task-changed": "The task or destination changed. Preview the patch again.",
  "base-changed": "The task on GitHub differs from this workspace. Sync the workspace and preview the patch again.",
  "github-failed": "GitHub did not confirm the draft PR. Check access and retry.",
};

type Preview = {
  patch: string;
  draft?: { repository: string; digest: string } | undefined;
  review: ReviewInput;
};

export function TaskReview({ styles, taskId, onPublished }: {
  styles: Styles; taskId: string; onPublished: (repository: string, number: number) => void;
}) {
  const prepare = useRpc(reviewPrepare);
  const create = useRpc(reviewCreateDraft);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reviewer, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [prepared, setPrepared] = useState<Preview | null>(null);
  const [pull, setPull] = useState<number | null>(null);
  const patch = prepared?.patch ?? null;
  const target = prepared?.draft;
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
        setPrepared({ patch: result.patch, draft: result.draft, review: input.data });
      } else {
        setNotice({ text: errors[result.code], error: true });
      }
    } catch {
      setNotice({ text: errors.unavailable, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function publish(result: Preview) {
    if (busy || !result.draft) return;
    setBusy(true);
    setNotice(null);
    try {
      const reply = await create({ review: result.review, digest: result.draft.digest });
      if (!reply.ok) {
        setNotice({ text: draftErrors[reply.code], error: true });
      } else if (reply.remembered) {
        onPublished(result.draft.repository, reply.number);
      } else {
        setPull(reply.number);
        setNotice({ text: "The PR exists, but its task link could not be saved. You can retry saving the link.", error: true });
      }
    } catch {
      setNotice({ text: draftErrors["github-failed"], error: true });
    } finally {
      setBusy(false);
    }
  }

  async function openPull(repository: string, number: number) {
    try {
      await openExternalUrl(`https://github.com/${repository}/pull/${number}`);
    } catch {
      setNotice({ text: "Could not open GitHub. Use the pull request URL above.", error: true });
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
              {target ? <Text style={styles.text.body}>{`GitHub repository: ${target.repository}`}</Text>
                : <Text style={styles.text.body}>Apply this patch on a branch and open a pull request for review.</Text>}
              {patchPreview !== patch ? <Text style={styles.text.muted}>Copy the Git patch to keep the source file’s original characters.</Text> : null}
              <Text selectable={patchPreview === patch} style={styles.text.patch}>{patchPreview}</Text>
              {prepared && target && (pull === null ? (
                <Button styles={styles} disabled={busy} label={busy ? "Creating draft PR" : "Create draft PR"}
                  onPress={() => void publish(prepared)} />
              ) : (
                <View style={styles.tight}>
                  <Text selectable style={styles.text.success}>{`https://github.com/${target.repository}/pull/${pull}`}</Text>
                  <Button styles={styles} label="View review PR" onPress={() => void openPull(target.repository, pull)} />
                  <Button styles={styles} label="Retry saving task link" disabled={busy} onPress={() => void publish(prepared)} />
                </View>
              ))}
              {typeof copyText === "function" ? <Button styles={styles} label="Copy Git patch" onPress={() => void copyPatch(patch)} /> : null}
            </>
          )}
          <Button styles={styles} label="Back to review actions" disabled={busy}
            onPress={() => { setOutcome(null); setPrepared(null); setPull(null); setNotice(null); setReason(""); }} />
        </View>
      )}
      {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
    </View>
  );
}
