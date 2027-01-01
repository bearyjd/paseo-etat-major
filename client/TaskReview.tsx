import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { REASON_LIMIT, REVIEWER_LIMIT, ReviewInput, reviewCreateDraft, reviewPrepare, reviewPrepareEditor, type EditorResult } from "../shared/review-contract.ts";
import { Button } from "./controls.tsx";
import { NextSteps } from "./NextSteps.tsx";
import { PatchOnlyNote } from "./PatchOnlyNote.tsx";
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
const editorErrors = {
  ...draftErrors,
  unavailable: "GitHub browser review is unavailable on this daemon.",
  "github-failed": "Could not verify the file on public GitHub. Try again or copy the Git patch.",
  "too-large": "This file is too large for the browser handoff. Copy the Git patch instead.",
};

type Preview = {
  patch: string;
  draft?: { repository: string; digest: string } | undefined;
  editor?: { repository: string; digest: string } | undefined;
  review: ReviewInput;
};

export function TaskReview({ styles, taskId, onPublished }: {
  styles: Styles; taskId: string; onPublished: (repository: string, number: number) => void;
}) {
  const prepare = useRpc(reviewPrepare);
  const create = useRpc(reviewCreateDraft);
  const prepareEditor = useRpc(reviewPrepareEditor);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reviewer, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [prepared, setPrepared] = useState<Preview | null>(null);
  const [pull, setPull] = useState<number | null>(null);
  // The patch text that was copied, so the next-step block follows that patch and nothing else.
  const [copiedPatch, setCopiedPatch] = useState<string | null>(null);
  const [editor, setEditor] = useState<Extract<EditorResult, { ok: true }> | null>(null);
  const [checkingEditor, setCheckingEditor] = useState(false);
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
        setPrepared({ patch: result.patch, draft: result.draft, editor: result.editor, review: input.data });
      } else {
        setNotice({ text: errors[result.code], error: true });
      }
    } catch {
      setNotice({ text: errors.unavailable, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function checkEditor(result: Preview) {
    if (busy || checkingEditor || !result.editor) return;
    setCheckingEditor(true);
    setNotice(null);
    try {
      const reply = await prepareEditor({ review: result.review, digest: result.editor.digest });
      if (reply.ok) setEditor(reply);
      else setNotice({ text: editorErrors[reply.code], error: true });
    } catch {
      setNotice({ text: editorErrors["github-failed"], error: true });
    } finally {
      setCheckingEditor(false);
    }
  }

  async function openEditor(url: string) {
    try {
      await openExternalUrl(url);
    } catch {
      setNotice({ text: "Could not open GitHub. Use the editor URL shown above.", error: true });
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

  async function copy(value: string, confirmation: string) {
    try {
      await copyText(value);
      if (value === patch) setCopiedPatch(value);
      setNotice({ text: confirmation, error: false });
    } catch {
      setNotice({ text: "Clipboard unavailable.", error: true });
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Review task</Text>
      {outcome === null ? <Text style={styles.text.muted}>Each choice prepares a Git patch for review. It does not change the workspace.</Text> : null}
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
              {target ? <Text style={styles.text.body}>{`GitHub repository: ${target.repository}`}</Text> : null}
              {prepared?.editor ? <Text style={styles.text.body}>{`GitHub editor: ${prepared.editor.repository}`}</Text> : null}
              {!target && !prepared?.editor ? <Text style={styles.text.body}>Apply this patch on a branch and open a pull request for review.</Text> : null}
              {!target ? <PatchOnlyNote styles={styles} /> : null}
              {patchPreview !== patch ? <Text style={styles.text.muted}>Copy the Git patch to keep the source file’s original characters.</Text> : null}
              {prepared && target && (pull === null ? (
                <Button styles={styles} disabled={busy || checkingEditor} label={busy ? "Creating draft PR" : "Create draft PR"}
                  onPress={() => void publish(prepared)} />
              ) : (
                <View style={styles.tight}>
                  <Text selectable style={styles.text.success}>{`https://github.com/${target.repository}/pull/${pull}`}</Text>
                  <Button styles={styles} label="View review PR" onPress={() => void openPull(target.repository, pull)} />
                  <Button styles={styles} label="Retry saving task link" disabled={busy || checkingEditor} onPress={() => void publish(prepared)} />
                  <NextSteps styles={styles} kind="pr" />
                </View>
              ))}
              {prepared?.editor && typeof copyText === "function" ? (editor ? (
                <View style={styles.stack}>
                  <Text style={styles.text.body}>Copy the proposed file, replace the editor contents, and compare the diff. Choose a new branch to open a pull request.</Text>
                  <Text selectable style={styles.text.muted}>{editor.url}</Text>
                  <View style={styles.row}>
                    <Button styles={styles} label="Copy proposed file" onPress={() => void copy(editor.proposed, "Proposed file copied.")} />
                    <Button styles={styles} label="Open GitHub editor" onPress={() => void openEditor(editor.url)} />
                  </View>
                </View>
              ) : <Button styles={styles} label={checkingEditor ? "Checking GitHub file" : "Prepare GitHub edit"} disabled={busy || checkingEditor}
                onPress={() => void checkEditor(prepared)} />) : null}
              {typeof copyText === "function" ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(patch, "Git patch copied.")} /> : null}
              {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
              {copiedPatch === patch && pull === null ? <NextSteps styles={styles} kind="copy" /> : null}
              <Text selectable={patchPreview === patch} style={styles.text.patch}>{patchPreview}</Text>
            </>
          )}
          <Button styles={styles} label="Back to review actions" disabled={busy || checkingEditor}
            onPress={() => { setOutcome(null); setPrepared(null); setPull(null); setCopiedPatch(null); setEditor(null); setNotice(null); setReason(""); }} />
        </View>
      )}
      {outcome !== null && patch !== null ? null : notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
    </View>
  );
}
