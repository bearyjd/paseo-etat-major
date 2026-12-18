import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Button, Pill } from "./controls.tsx";
import type { DecisionQueue, QueueRow } from "./decision-queue.ts";
import type { ProposalsState } from "./proposals.ts";
import type { Styles } from "./styles.ts";

// The "Needs you" card on the Planning screen (spec: SPEC-needs-your-decision.md, slice 2).
// Presentational only: it draws the queue exactly as buildDecisionQueue returned it, in that order,
// and its only action is opening a row. It has no approve, reject, accept, mark-reviewed, dismiss,
// snooze or seen control, and it keeps no state beyond whether the list is expanded.

const SHOWN = 5;

// not-loaded: Planning has not settled yet. loading: Discover is being loaded. ok: it loaded.
// failed: it did not, so rows 5 to 9 were not checked. Only "ok" may say that nothing needs a decision.
export type DiscoverState = "not-loaded" | "loading" | "ok" | "failed";

interface Props {
  readonly styles: Styles;
  readonly queue: DecisionQueue;
  readonly discoverState: DiscoverState;
  // Whether the proposal pull requests were checked. Only ok and not-configured allow the calm text.
  readonly proposalsState: ProposalsState;
  // "3 min ago", "just now" or "unknown", from the screen's existing freshness().
  readonly exportedAtText: string;
  readonly onOpenRow: (row: QueueRow) => void;
  readonly onShowBlocked: () => void;
  readonly onOpenSettings: () => void;
}

const checkedText = (age: string): string => (age === "unknown" ? "check time unknown" : `checked ${age}`);

export function NeedsYouCard({ styles, queue, discoverState, proposalsState, exportedAtText, onOpenRow, onShowBlocked, onOpenSettings }: Props) {
  const [all, setAll] = useState(false);
  // Issue rows open nothing; a tap shows their whole message instead.
  const [expanded, setExpanded] = useState<string | null>(null);
  const { rows, blockedCount, sourcesMissing } = queue;
  const shown = all ? rows : rows.slice(0, SHOWN);
  const unchecked = rows.length === 0 && sourcesMissing > 0;
  const failed = discoverState === "failed";
  const proposalsFailed = proposalsState === "failed";
  const calm = discoverState === "ok" && (proposalsState === "ok" || proposalsState === "not-configured") && rows.length === 0 && sourcesMissing === 0 && !queue.incomplete;
  return (
    <View style={unchecked ? styles.cardWarning : styles.card}>
      <View style={styles.tight}>
        <Text style={styles.text.heading}>{`Needs you (${rows.length})`}</Text>
        <Text style={styles.text.muted}>{checkedText(exportedAtText)}</Text>
      </View>
      {unchecked ? (
        <View style={styles.stack}>
          <Text style={styles.text.warningStrong}>{`${sourcesMissing} evidence ${sourcesMissing === 1 ? "source is" : "sources are"} not connected, so missing proof is not checked.`}</Text>
          <Button styles={styles} label="Open Settings" tall onPress={onOpenSettings} />
        </View>
      ) : calm ? (
        <Text style={styles.text.body}>Nothing needs a decision right now.</Text>
      ) : null}
      {discoverState === "loading" ? <Text style={styles.text.muted}>Checking decisions and research.</Text> : null}
      {failed ? <Text style={styles.text.warning}>Decisions and research could not be checked. Try again.</Text> : null}
      {discoverState === "ok" && proposalsState === "not-checked" ? <Text style={styles.text.muted}>Checking proposal pull requests.</Text> : null}
      {proposalsFailed ? <Text style={styles.text.muted}>Proposal PR status could not be checked.</Text> : null}
      {queue.incomplete ? <Text style={styles.text.warning}>List may be incomplete.</Text> : null}
      {shown.length === 0 ? null : (
        <View style={styles.stack}>
          {shown.map((row) => {
            const open = row.kind === "issue" ? expanded === row.key : false;
            return (
              <Pressable key={row.key} accessibilityRole="button" style={styles.decisionRow}
                onPress={() => (row.kind === "issue" ? setExpanded(open ? null : row.key) : onOpenRow(row))}>
                {row.reasons.map((reason, i) => (
                  <Text key={i} style={styles.text.strong} numberOfLines={row.kind === "issue" && !open ? 2 : undefined}>{reason}</Text>
                ))}
                <Text style={styles.text.body}>{row.title}</Text>
                <Pill styles={styles} text={row.typeLabel} />
              </Pressable>
            );
          })}
          {!all && rows.length > SHOWN ? <Button styles={styles} label={`Show all ${rows.length}`} tall onPress={() => setAll(true)} /> : null}
        </View>
      )}
      {blockedCount > 0 ? (
        <Pressable accessibilityRole="button" style={styles.cardLink} onPress={onShowBlocked}>
          <Text style={styles.text.muted}>{blockedCount === 1 ? "1 task is blocked" : `${blockedCount} tasks are blocked`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
