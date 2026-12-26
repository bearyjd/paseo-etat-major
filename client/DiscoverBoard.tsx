import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Button, Pill } from "./controls.tsx";
import type { DecisionRow, DiscoverVm, ResearchRow } from "./discover-view-model.ts";
import { citationFor, recordBlock, type Citation } from "./finding-draft.ts";
import { ReviewChangesBlock } from "./ReviewChangesBlock.tsx";
import type { ReviewChangesVm } from "./review-changes-model.ts";
import type { Styles } from "./styles.ts";
import { citingDecisions } from "./trace-view-model.ts";

// Stateless: section and selection come from the caller. Every payload string arrives already
// sanitized from discover-view-model.ts and is rendered as plain Text; source URLs included.

export type DiscoverSection = "decisions" | "research";

function DecisionStatus({ styles, row }: { styles: Styles; row: DecisionRow }) {
  return (
    <Text style={row.tone === "rejected" ? styles.text.dangerStrong : row.tone === "pending" ? styles.text.warningStrong : styles.text.strong}>
      {row.statusText}
    </Text>
  );
}

function ResearchTrust({ styles, row }: { styles: Styles; row: ResearchRow }) {
  return (
    <View style={styles.tight}>
      <Text style={row.needsCheck ? styles.text.warningStrong : styles.text.strong}>{row.statusText}</Text>
      <Text style={row.needsCheck ? styles.text.warning : styles.text.muted}>{row.provenanceText}</Text>
    </View>
  );
}

function Notes({ styles, features, omitted }: { styles: Styles; features: readonly string[]; omitted: readonly string[] }) {
  return (
    <View style={styles.tight}>
      {features.length === 0 ? null : <Text style={styles.text.muted}>{`Features: ${features.join(", ")}`}</Text>}
      {omitted.map((line) => <Text key={line} style={styles.text.warning}>{line}</Text>)}
    </View>
  );
}

// One line on a list row. Every state has its own words; without a value the row is as it was.
function ChangesLine({ styles, changes }: { styles: Styles; changes: ReviewChangesVm | null }) {
  if (!changes?.listText) return null;
  return <Text style={changes.state === "unchanged" ? styles.text.muted : styles.text.warning}>{changes.listText}</Text>;
}
const spoken = (changes: ReviewChangesVm | null): string => (changes?.listText ? `. ${changes.listText}` : "");

function DecisionDetail({ styles, row, delivery, outdated }: { styles: Styles; row: DecisionRow; delivery: ReactNode; outdated: boolean }) {
  return (
    <View style={styles.stack}>
      <View style={row.tone === "rejected" ? styles.rowDanger : row.tone === "pending" ? styles.rowWarning : styles.taskRow}>
        <DecisionStatus styles={styles} row={row} />
        <Text style={styles.text.detailTitle}>{row.question}</Text>
        <Text style={styles.text.muted}>{`${row.id} · ${row.dateText}`}</Text>
      </View>
      <ReviewChangesBlock key={row.key} styles={styles} changes={row.changes} outdated={outdated} />
      {row.adviceText === null ? null : <Text style={styles.text.warningStrong}>{row.adviceText}</Text>}
      {row.chosen === null ? null : (
        <View style={styles.card}>
          <Text style={styles.text.strong}>Chosen</Text>
          <Text style={styles.text.body}>{row.chosen}</Text>
        </View>
      )}
      {row.rationale === null ? null : (
        <View style={styles.card}>
          <Text style={styles.text.strong}>Rationale</Text>
          <Text style={styles.text.body}>{row.rationale}</Text>
        </View>
      )}
      {row.alternatives.length === 0 ? null : <Text style={styles.text.heading}>Alternatives not taken</Text>}
      {row.alternatives.map((a, i) => (
        <View key={i} style={styles.card}>
          <Text style={styles.text.strong}>{a.option}</Text>
          <Text style={styles.text.body}>{a.whyNot}</Text>
        </View>
      ))}
      <Text style={styles.text.heading}>Evidence</Text>
      <Text style={row.evidenceNeedsCheck ? styles.text.warning : styles.text.muted}>{row.evidenceText}</Text>
      {row.cites.map((c) => (
        <View key={c.key} style={c.needsCheck ? styles.cardWarning : styles.card}>
          <Text style={styles.text.strong}>{c.ref}</Text>
          <Text style={c.needsCheck ? styles.text.warning : styles.text.body}>{c.detail}</Text>
        </View>
      ))}
      <Notes styles={styles} features={row.features.map((f) => f.id)} omitted={row.omitted} />
      {delivery}
    </View>
  );
}

function CitedBy({ styles, vm, row, onOpen }: { styles: Styles; vm: DiscoverVm; row: ResearchRow; onOpen: (key: string) => void }) {
  const citing = citingDecisions(vm, row);
  return (
    <View style={styles.tight}>
      <Text style={styles.text.heading}>Cited by</Text>
      {citing.length === 0 ? <Text style={styles.text.muted}>No decision in this export cites this record.</Text> : null}
      {citing.map((c) => (
        <Pressable key={c.row.key} accessibilityRole="button" accessibilityLabel={`Open decision. ${c.row.statusText}. ${c.row.question}. ${c.citedText}`} onPress={() => onOpen(c.row.key)} style={c.row.tone === "rejected" ? styles.rowDanger : c.row.tone === "pending" ? styles.rowWarning : styles.taskRow}>
          <DecisionStatus styles={styles} row={c.row} />
          <Text style={styles.text.body}>{c.row.question}</Text>
          <Text style={styles.text.muted}>{c.citedText}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function ResearchDetail({ styles, vm, row, citedBy, review, onDraft, returned, outdated }: { styles: Styles; vm: DiscoverVm; row: ResearchRow; outdated: boolean; citedBy: ReactNode; review: ReactNode; onDraft: DiscoverBoardProps["onDraft"]; returned: DiscoverBoardProps["returned"] }) {
  const blocked = onDraft ? recordBlock(vm, row) : null;
  return (
    <View style={styles.stack}>
      <View style={row.needsCheck ? styles.cardWarning : styles.card}>
        <ResearchTrust styles={styles} row={row} />
        <Text style={styles.text.detailTitle}>{row.title}</Text>
        <Text style={styles.text.muted}>{`${row.id} · ${row.project} · ${row.findingsText}`}</Text>
      </View>
      <ReviewChangesBlock key={row.key} styles={styles} changes={row.changes} outdated={outdated} />
      {blocked === null || row.findings.length === 0 ? null : <Text style={styles.text.warning}>{blocked}</Text>}
      {row.findings.map((f) => {
        const cite = onDraft && blocked === null ? citationFor(vm, row, f) : null;
        const back = returned != null && returned.research === row.linkId && returned.finding === f.linkId;
        let node: View | null = null;
        return (
        <View key={f.key} style={f.unsourced ? styles.cardWarning : styles.card}
          {...(back ? { ref: (n: View | null) => { node = n; }, onLayout: () => { if (node) returned.onShown(node); } } : {})}>
          {back ? <Text style={styles.text.strong}>You came from this finding.</Text> : null}
          <Text style={styles.text.muted}>{f.id}</Text>
          <Text style={styles.text.body}>{f.text}</Text>
          {f.kindText === null ? null : <Pill styles={styles} text={f.kindText} />}
          {f.unsourced ? <Pill styles={styles} text="unsourced" /> : null}
          {f.sourceUrl === null ? null : <Text selectable style={styles.text.muted}>{f.sourceUrl}</Text>}
          {f.sourceDate === null ? null : <Text style={styles.text.muted}>{`Source date ${f.sourceDate}`}</Text>}
          {onDraft && blocked === null ? (cite
            ? (
              <>
                {cite.reviewWarning === null ? null : <Text style={styles.text.warning}>{cite.reviewWarning}</Text>}
                <Button styles={styles} tall label="Draft from this finding" accessibilityLabel={`Draft a feature or milestone from finding ${f.id}`} onPress={() => onDraft(cite)} />
              </>
            )
            : <Text style={styles.text.warning}>This finding's id is not usable or not unique in the record, so it cannot start a draft.</Text>) : null}
        </View>
        );
      })}
      <Notes styles={styles} features={row.features} omitted={row.omitted} />
      {review}
      {citedBy}
    </View>
  );
}

function DecisionList({ styles, rows, onSelect }: { styles: Styles; rows: readonly DecisionRow[]; onSelect: (key: string) => void }) {
  if (rows.length === 0) return <Text style={styles.text.muted}>No decisions recorded.</Text>;
  return (
    <View style={styles.tight}>
      {rows.map((d) => (
        <Pressable key={d.key} accessibilityRole="button" accessibilityLabel={`${d.statusText}. ${d.question}. ${d.evidenceText}${spoken(d.changes)}`} onPress={() => onSelect(d.key)} style={d.tone === "rejected" ? styles.rowDanger : d.tone === "pending" ? styles.rowWarning : styles.taskRow}>
          <DecisionStatus styles={styles} row={d} />
          <Text style={styles.text.body}>{d.question}</Text>
          <Text style={d.evidenceNeedsCheck ? styles.text.warning : styles.text.muted}>{d.evidenceText}</Text>
          <ChangesLine styles={styles} changes={d.changes} />
        </Pressable>
      ))}
    </View>
  );
}

function ResearchList({ styles, rows, onSelect }: { styles: Styles; rows: readonly ResearchRow[]; onSelect: (key: string) => void }) {
  if (rows.length === 0) return <Text style={styles.text.muted}>No research recorded.</Text>;
  return (
    <View style={styles.tight}>
      {rows.map((r) => (
        <Pressable key={r.key} accessibilityRole="button" accessibilityLabel={`${r.title}. ${r.statusText}. ${r.provenanceText}. ${r.findingsText}${spoken(r.changes)}`} onPress={() => onSelect(r.key)} style={r.needsCheck ? styles.rowWarning : styles.taskRow}>
          <Text style={styles.text.strong}>{r.title}</Text>
          <ResearchTrust styles={styles} row={r} />
          <Text style={styles.text.muted}>{r.findingsText}</Text>
          <ChangesLine styles={styles} changes={r.changes} />
        </Pressable>
      ))}
    </View>
  );
}

export interface DiscoverBoardProps {
  readonly styles: Styles;
  readonly vm: DiscoverVm;
  readonly section: DiscoverSection;
  readonly selected: string | null;
  // The export is old or could not be refreshed, so what it says about changes may no longer hold.
  readonly outdated?: boolean;
  readonly onSection: (section: DiscoverSection) => void;
  readonly onSelect: (key: string | null) => void;
  readonly onOpenDecision: (key: string) => void;
  // Drawn under an open decision: where its features stand in delivery.
  readonly delivery?: (row: DecisionRow) => ReactNode;
  // Drawn under an open research record: where a person records their own source review.
  readonly review?: (row: ResearchRow) => ReactNode;
  // Starts a brainstorm from a finding of a reviewed record. Absent when there is nowhere to start one.
  readonly onDraft?: ((cite: Citation) => void) | undefined;
  // The finding a closed brainstorm was started from, marked and reported once it has a place on screen.
  readonly returned?: { readonly research: string; readonly finding: string; readonly onShown: (node: View) => void } | null | undefined;
}

export function DiscoverBoard({ styles, vm, section, selected, onSection, onSelect, onOpenDecision, delivery, review, onDraft, returned, outdated = false }: DiscoverBoardProps) {
  const decision = section === "decisions" ? vm.decisions.find((d) => d.key === selected) : undefined;
  const research = section === "research" ? vm.research.find((r) => r.key === selected) : undefined;
  if (decision || research) {
    return (
      <View style={styles.stack}>
        <Button styles={styles} label="Back to list" onPress={() => onSelect(null)} />
        {decision ? (
          <DecisionDetail styles={styles} row={decision} outdated={outdated} delivery={delivery?.(decision)} />
        ) : (
          <ResearchDetail styles={styles} vm={vm} row={research!} outdated={outdated} onDraft={onDraft} returned={returned} review={review?.(research!)} citedBy={<CitedBy styles={styles} vm={vm} row={research!} onOpen={onOpenDecision} />} />
        )}
      </View>
    );
  }
  const tabs: readonly (readonly [DiscoverSection, string])[] = [["decisions", vm.decisionsLabel], ["research", vm.researchLabel]];
  return (
    <View style={styles.loose}>
      <View accessibilityRole="tablist" style={styles.row}>
        {tabs.map(([id, text]) => (
          <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: id === section }} onPress={() => onSection(id)} style={id === section ? styles.tabSelected : styles.tab}>
            <Text style={id === section ? styles.text.tabSelected : styles.text.tab}>{text}</Text>
          </Pressable>
        ))}
      </View>
      {section === "decisions" ? <DecisionList styles={styles} rows={vm.decisions} onSelect={onSelect} /> : <ResearchList styles={styles} rows={vm.research} onSelect={onSelect} />}
    </View>
  );
}
