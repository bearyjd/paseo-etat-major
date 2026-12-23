import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { reviewStatus, type ReviewPullState, type ReviewStatus } from "../shared/review-contract.ts";
import { Button } from "./controls.tsx";
import type { Styles } from "./styles.ts";
import { mergedNote } from "./merged-note.ts";
import { NextSteps } from "./NextSteps.tsx";
import { TaskReview } from "./TaskReview.tsx";

const states: Record<ReviewPullState, string> = {
  draft: "Draft",
  open: "Open",
  merged: "Merged",
  closed: "Closed",
  unavailable: "Status unavailable",
};
const labels = { approve: "Approval", reject: "Rejection", rework: "Rework requested" } as const;

export function TaskReviewWorkflow({ styles, taskId, canReview, exportedAt, session }: {
  styles: Styles; taskId: string; canReview: boolean; exportedAt: string; session: ReactNode;
}) {
  const get = useRpc(reviewStatus);
  const rpc = useRef(get);
  rpc.current = get;
  const request = useRef(0);
  const [status, setStatus] = useState<ReviewStatus | null>(null);
  const [openingError, setOpeningError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setRefreshing(true);
    let next: ReviewStatus;
    try {
      next = await rpc.current({ task: taskId });
    } catch {
      next = { kind: "unavailable" };
    }
    if (request.current !== id) return;
    setStatus((previous) => next.kind === "unavailable" && previous?.kind === "linked"
      ? { ...previous, state: "unavailable", proposal: undefined }
      : next);
    setRefreshing(false);
  }, [taskId]);

  useEffect(() => {
    void refresh();
    return () => { request.current++; };
  }, [refresh, exportedAt]);

  const link = status?.kind === "linked" ? status : null;
  const pending = link && link.state !== "merged" && link.state !== "closed";
  const accepted = link?.state === "merged" && link.proposal?.outcome === "approve";
  const needsRework = link?.state === "merged" && link.proposal?.outcome === "rework";
  const actions = canReview && status !== null && !pending && !accepted
    ? <TaskReview styles={styles} taskId={taskId} onPublished={published} />
    : null;

  function published(repository: string, number: number) {
    setStatus({ kind: "linked", repository, number, state: "draft" });
    void refresh();
  }

  async function open(url: string) {
    try {
      await openExternalUrl(url);
      setOpeningError(false);
    } catch {
      setOpeningError(true);
    }
  }

  const url = link && `https://github.com/${link.repository}/pull/${link.number}`;
  return (
    <>
      {link && url ? (
        <View style={styles.card}>
          <Text style={styles.text.heading}>{`Review PR #${link.number} · ${states[link.state]}`}</Text>
          {link.proposal ? (
            <View style={styles.tight}>
              <Text style={styles.text.strong}>{labels[link.proposal.outcome]}</Text>
              <Text style={styles.text.muted}>{`Reviewer: ${link.proposal.reviewer}`}</Text>
              {link.proposal.outcome !== "approve" ? <Text style={styles.text.body}>{link.proposal.reason}</Text> : null}
            </View>
          ) : !refreshing && link.state !== "unavailable" ?
            <Text style={styles.text.muted}>Open GitHub to see the current proposal.</Text> : null}
          <Text selectable style={styles.text.muted}>{url}</Text>
          <View style={styles.row}>
            <Button styles={styles} label="View review PR" onPress={() => void open(url)} />
            <Button styles={styles} label="Refresh review status" disabled={refreshing} onPress={() => void refresh()} />
          </View>
          {link.state === "draft" || link.state === "open" ? <NextSteps styles={styles} kind="pr" /> : null}
          {link.state === "merged" ? <Text style={styles.text.body}>{mergedNote(link.workspace)}</Text> : null}
          {openingError ? <Text accessibilityRole="alert" style={styles.text.warning}>Could not open GitHub. Use the PR link above.</Text> : null}
        </View>
      ) : status?.kind === "unavailable" ? (
        <View style={styles.tight}>
          <Text style={styles.text.warning}>Review PR status is unavailable.</Text>
          <Button styles={styles} label="Refresh review status" disabled={refreshing} onPress={() => void refresh()} />
        </View>
      ) : null}
      {needsRework ? session : actions}
      {needsRework ? actions : session}
    </>
  );
}
