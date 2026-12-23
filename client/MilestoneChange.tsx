import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { milestoneStatus, type MilestoneCheckpoint, type MilestoneStatus } from "../shared/milestone-contract.ts";
import type { ReviewPullState } from "../shared/review-contract.ts";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import { Button } from "./controls.tsx";
import { mergedNote } from "./merged-note.ts";
import { NextSteps } from "./NextSteps.tsx";
import { MilestoneMove } from "./MilestoneMove.tsx";
import type { Styles } from "./styles.ts";

const STATES: Record<ReviewPullState, string> = {
  draft: "Draft", open: "Open", merged: "Merged", closed: "Closed", unavailable: "Status unavailable",
};
const LABELS = { now: "Now", next: "Next", later: "Later" } as const;

// Shows the remembered pull request for this milestone and offers new moves only when none is waiting for review.
export function MilestoneChange({ styles, milestone, horizon, checkpoints, canEdit }: {
  styles: Styles; milestone: string; horizon: (typeof HORIZONS)[number]; checkpoints?: readonly MilestoneCheckpoint[]; canEdit?: boolean;
}) {
  const get = useRpc(milestoneStatus);
  const rpc = useRef(get);
  rpc.current = get;
  const request = useRef(0);
  const [status, setStatus] = useState<MilestoneStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [openingError, setOpeningError] = useState(false);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setRefreshing(true);
    let next: MilestoneStatus;
    try {
      next = await rpc.current({ milestone });
    } catch {
      next = { kind: "unavailable" };
    }
    if (request.current !== id) return;
    setStatus((previous) => next.kind === "unavailable" && previous?.kind === "linked"
      ? { ...previous, state: "unavailable", proposal: undefined }
      : next);
    setRefreshing(false);
  }, [milestone]);

  useEffect(() => {
    void refresh();
    return () => { request.current++; };
  }, [refresh]);

  const link = status?.kind === "linked" ? status : null;
  const pending = link !== null && (link.state === "draft" || link.state === "open");
  const unreadable = status?.kind === "unavailable" || link?.state === "unavailable";
  // Merged, but not in the workspace yet. When that could not be told, a horizon this export does not show counts as not yet.
  const merged = link?.state === "merged";
  const behind = merged && (link.workspace === "behind"
    || (link.workspace !== "in" && link.proposal?.horizon !== undefined && link.proposal.horizon !== horizon));
  const paused = pending || unreadable || behind;
  const url = link && `https://github.com/${link.repository}/pull/${link.number}`;

  async function open(target: string) {
    try {
      await openExternalUrl(target);
      setOpeningError(false);
    } catch {
      setOpeningError(true);
    }
  }

  return (
    <>
      {link && url ? (
        <View style={styles.card}>
          <Text style={styles.text.heading}>{`Milestone PR #${link.number} · ${STATES[link.state]}`}</Text>
          {link.proposal ? <Text style={styles.text.strong}>{link.proposal.horizon ? `Proposed move to ${LABELS[link.proposal.horizon]}` : "Proposed change to this milestone"}</Text>
            : !refreshing && link.state !== "unavailable" ? <Text style={styles.text.muted}>Open GitHub to see the current proposal.</Text> : null}
          {pending ? <Text style={styles.text.body}>This proposal is waiting for review. Moves are paused until it is merged or closed.</Text> : null}
          {pending ? <NextSteps styles={styles} kind="pr" /> : null}
          {merged ? <Text style={styles.text.body}>{mergedNote(link.workspace)}</Text> : null}
          {behind ? <Text style={styles.text.body}>Moves are paused until then.</Text> : null}
          {link.state === "closed" ? <Text style={styles.text.body}>Closed without merging. Reopen it on GitHub, or change the milestone file and preview the move again.</Text> : null}
          {link.state === "unavailable" ? <Text style={styles.text.body}>Moves are paused until the status can be read.</Text> : null}
          <Text selectable style={styles.text.muted}>{url}</Text>
          <View style={styles.row}>
            <Button styles={styles} label="View milestone PR" onPress={() => void open(url)} />
            <Button styles={styles} label="Refresh PR status" disabled={refreshing} onPress={() => void refresh()} />
          </View>
          {openingError ? <Text accessibilityRole="alert" style={styles.text.warning}>Could not open GitHub. Use the PR link above.</Text> : null}
        </View>
      ) : status?.kind === "unavailable" ? (
        <View style={styles.tight}>
          <Text style={styles.text.warning}>Milestone PR status is unavailable. Moves are paused until it can be read.</Text>
          <Button styles={styles} label="Refresh PR status" disabled={refreshing} onPress={() => void refresh()} />
        </View>
      ) : null}
      {status === null ? <Text style={styles.text.muted}>Checking milestone PR status.</Text> : null}
      {status !== null && !paused ? (
        <MilestoneMove styles={styles} milestone={milestone} horizon={horizon} checkpoints={checkpoints} canEdit={canEdit}
          onPublished={(repository, number) => { setStatus({ kind: "linked", repository, number, state: "draft" }); void refresh(); }} />
      ) : null}
    </>
  );
}
