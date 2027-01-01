import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { Button, Pill } from "./controls.tsx";
import type { DecisionQueue, QueueRow } from "./decision-queue.ts";
import type { ProposalsState } from "./proposals.ts";
import type { Styles } from "./styles.ts";

// The "Needs you" card on the Planning screen (spec: SPEC-needs-your-decision.md, slice 2).
// Presentational only: it draws the queue exactly as buildDecisionQueue returned it, in that order,
// and its only action is opening a row (a record, or a proposal's pull request on GitHub). It has no approve, reject, accept, mark-reviewed, dismiss,
// snooze or seen control, and it keeps no state beyond whether the list is expanded and which row failed to open.

const SHOWN = 5;

// not-loaded: Planning has not settled yet. loading: Discover is being loaded. ok: it loaded.
// failed: it did not, so rows 5 to 9 were not checked. Only "ok" may say that nothing needs a decision.
export type DiscoverState = "not-loaded" | "loading" | "ok" | "failed";

interface Props {
  readonly styles: Styles;
  readonly queue: DecisionQueue;
  readonly discoverState: DiscoverState;
  // Whether the proposal pull requests were checked. Only ok and not-configured allow the full calm text.
  readonly proposalsState: ProposalsState;
  // "3 min ago", "just now" or "unknown", from the screen's existing freshness().
  readonly exportedAtText: string;
  readonly onOpenRow: (row: QueueRow) => void;
  // Opens a proposal's pull request on GitHub; rejects when the host cannot open it.
  readonly onOpenPull: (url: string) => Promise<void>;
  readonly onShowBlocked: () => void;
  readonly onOpenSettings: () => void;
}

// The identity line under the title: the record's id as the rest of the app writes it (a task or feature
// "netlens/0093", research and decisions "0093", a proposal "#12"), then its date or finding count when known.
// Everything is sanitized again here, so a hand-built row cannot put raw text on the screen.
const clean = (s: string, cap: number): string => sanitizeText(s, cap);
export function rowIdentity(row: QueueRow): { readonly id: string; readonly title: string; readonly line: string } {
  const title = clean(row.title, CAPS.title);
  const raw = clean(row.id, CAPS.ref).trim();
  const id = row.kind === "proposal" && raw !== "" ? `#${raw}` : raw;
  const detail = clean(row.detail, CAPS.ref).trim();
  // A records error is identified by its path, which is also its title: do not print it twice.
  const line = [id === title ? "" : id, detail].filter((p) => p !== "").join(" · ");
  return { id, title, line };
}

export const rowLabel = (row: QueueRow): string => {
  const { id, title } = rowIdentity(row);
  return [clean(row.kindLabel, CAPS.ref), id, title, ...row.reasons.map((r) => clean(r, CAPS.prose)), row.url ? "Opens the pull request on GitHub" : ""].map((p) => p.trim().replace(/\.$/, "")).filter((p) => p !== "").join(". ");
};

const checkedText = (age: string): string => (age === "unknown" ? "check time unknown" : `checked ${age}`);

export function NeedsYouCard({ styles, queue, discoverState, proposalsState, exportedAtText, onOpenRow, onOpenPull, onShowBlocked, onOpenSettings }: Props) {
  const [all, setAll] = useState(false);
  // Issue rows open nothing; a tap shows their whole message instead.
  const [expanded, setExpanded] = useState<string | null>(null);
  const [unopened, setUnopened] = useState<string | null>(null);
  async function openPull(row: QueueRow, url: string) {
    setUnopened(null);
    try {
      await onOpenPull(url);
    } catch {
      setUnopened(row.key);
    }
  }
  const { rows, blockedCount, sourcesMissing } = queue;
  const shown = all ? rows : rows.slice(0, SHOWN);
  // A missing evidence source is shown whatever else is listed: the rows below cannot reveal proof that was never read.
  const unchecked = sourcesMissing > 0;
  const failed = discoverState === "failed";
  const proposalsFailed = proposalsState === "failed";
  const undirected = proposalsState === "no-destination";
  const calm = discoverState === "ok" && (proposalsState === "ok" || proposalsState === "not-configured" || undirected) && rows.length === 0 && sourcesMissing === 0 && !queue.incomplete;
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
        <Text style={styles.text.body}>{undirected ? "Nothing else needs a decision right now." : "Nothing needs a decision right now."}</Text>
      ) : null}
      {discoverState === "loading" ? <Text style={styles.text.muted}>Checking decisions and research.</Text> : null}
      {failed ? <Text style={styles.text.warning}>Decisions and research could not be checked. Try again.</Text> : null}
      {discoverState === "ok" && proposalsState === "not-checked" ? <Text style={styles.text.muted}>Checking proposal pull requests.</Text> : null}
      {undirected ? <Text style={styles.text.muted}>Draft pull requests of this project are not checked, because its repository is not set up. Settings says why.</Text> : null}
      {proposalsFailed ? <Text style={styles.text.muted}>Proposal PR status could not be checked.</Text> : null}
      {queue.incomplete ? <Text style={styles.text.warning}>List may be incomplete.</Text> : null}
      {shown.length === 0 ? null : (
        <View style={styles.stack}>
          {shown.map((row) => {
            const ident = rowIdentity(row);
            const open = row.kind === "issue" ? expanded === row.key : false;
            const url = row.url;
            const pressable = (
              <Pressable key={row.key} accessibilityRole="button" accessibilityLabel={rowLabel(row)} style={styles.decisionRow}
                onPress={() => (row.kind === "issue" ? setExpanded(open ? null : row.key) : url ? void openPull(row, url) : onOpenRow(row))}>
                {row.reasons.map((reason, i) => (
                  <Text key={i} style={styles.text.strong} numberOfLines={row.kind === "issue" && !open ? 2 : undefined}>{reason}</Text>
                ))}
                <Text style={styles.text.body} numberOfLines={2}>{ident.title}</Text>
                {ident.line === "" ? null : <Text style={styles.text.muted} numberOfLines={3}>{ident.line}</Text>}
                <Pill styles={styles} text={clean(row.kindLabel, CAPS.ref)} />
              </Pressable>
            );
            return url && unopened === row.key ? (
              <View key={row.key} style={styles.tight}>
                {pressable}
                <Text accessibilityRole="alert" style={styles.text.warning}>Could not open GitHub. Use this link.</Text>
                <Text selectable style={styles.text.muted}>{url}</Text>
              </View>
            ) : pressable;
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
