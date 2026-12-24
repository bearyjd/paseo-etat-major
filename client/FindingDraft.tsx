import { Text, TextInput, View } from "react-native";
import { Button } from "./controls.tsx";
import { FIELD_LIMIT, HORIZONS, formProposal, type Citation, type DraftForm } from "./finding-draft.ts";
import type { WalkStyles } from "./styles.ts";

// The cited finding and the short form that starts a proposal from it. Neither holds state: BrainstormWalk owns it.
// Everything is stacked, never side by side, so that it fits a 360 wide screen and large text.

/** What the draft cites. Shown in full where the proposal is written and where its patch is shown, in one line elsewhere. */
export function CiteCard({ styles, cite, full }: { styles: WalkStyles; cite: Citation; full: boolean }) {
  if (!full) return <Text style={styles.text.muted}>{`Cites ${cite.ref}. Close brainstorm returns to this finding.`}</Text>;
  return (
    <View style={cite.unsourced || cite.reviewWarning !== null ? styles.cardWarning : styles.card}>
      <Text style={styles.text.heading}>{`Cites ${cite.ref}`}</Text>
      <Text style={styles.text.muted}>{`From reviewed research: ${cite.title}`}</Text>
      <Text style={styles.text.body}>{cite.text}</Text>
      {cite.reviewWarning === null ? null : <Text style={styles.text.warning}>{`${cite.reviewWarning} Close brainstorm and check the record before you rely on it.`}</Text>}
      {cite.unsourced ? <Text style={styles.text.warning}>This finding is unsourced: it has no source URL and date.</Text> : null}
      {cite.sourceUrl === null ? null : <Text selectable style={styles.text.muted}>{cite.sourceUrl}</Text>}
      {cite.sourceDate === null ? null : <Text style={styles.text.muted}>{`Source date ${cite.sourceDate}`}</Text>}
      <Text style={styles.text.muted}>Close brainstorm returns to this finding.</Text>
    </View>
  );
}

function Field({ styles, label, value, onChangeText }: { styles: WalkStyles; label: string; value: string; onChangeText: (value: string) => void }) {
  return (
    <View style={styles.tight}>
      <Text style={styles.text.strong}>{label}</Text>
      <TextInput accessibilityLabel={label} multiline maxLength={FIELD_LIMIT} value={value} onChangeText={onChangeText}
        placeholderTextColor={styles.text.muted.color} style={[styles.reviewInput, styles.text.body]} />
    </View>
  );
}

export function FindingDraftForm({ styles, cite, form, ids, project, asking, placed, onForm, onPlace, onReplace, onKeep }: {
  styles: WalkStyles; cite: Citation; form: DraftForm; ids: { readonly feature: string; readonly milestone: string }; project: string;
  // Proposals already holds other text, so the person is asked before it is replaced.
  asking: boolean;
  placed: boolean;
  onForm: (next: DraftForm) => void; onPlace: (text: string) => void; onReplace: (text: string) => void; onKeep: () => void;
}) {
  const built = formProposal(form, ids, project, cite);
  const set = (patch: Partial<DraftForm>) => onForm({ ...form, ...patch });
  const milestone = form.kind === "milestone";
  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Draft from this finding</Text>
      <Text style={styles.text.body}>{milestone
        ? "Drafting a milestone and its first feature. A milestone record holds no research links, so the citation goes on the feature."
        : "Drafting a feature. The citation is already linked to it."}</Text>
      <Button styles={styles} label={milestone ? "Draft a feature only" : "Draft a milestone instead"} onPress={() => set({ kind: milestone ? "feature" : "milestone" })} />
      {milestone ? (
        <>
          <Field styles={styles} label="Milestone ID" value={form.milestoneId ?? ids.milestone} onChangeText={(milestoneId) => set({ milestoneId })} />
          <Field styles={styles} label="Milestone title" value={form.milestoneTitle} onChangeText={(milestoneTitle) => set({ milestoneTitle })} />
          <Field styles={styles} label="Milestone outcome" value={form.milestoneOutcome} onChangeText={(milestoneOutcome) => set({ milestoneOutcome })} />
          <Text style={styles.text.strong}>{`Horizon: ${form.horizon ?? "not picked"}`}</Text>
          {HORIZONS.filter((h) => h !== form.horizon).map((h) => <Button key={h} styles={styles} label={`Pick horizon ${h}`} onPress={() => set({ horizon: h })} />)}
        </>
      ) : null}
      <Field styles={styles} label="Feature ID" value={form.featureId ?? ids.feature} onChangeText={(featureId) => set({ featureId })} />
      <Field styles={styles} label="Feature title" value={form.title} onChangeText={(title) => set({ title })} />
      <Field styles={styles} label="Problem (optional)" value={form.problem} onChangeText={(problem) => set({ problem })} />
      <Field styles={styles} label="Outcome (optional)" value={form.outcome} onChangeText={(outcome) => set({ outcome })} />
      <Text style={styles.text.muted}>IDs are suggestions from the last export. État-major refuses one that is taken.</Text>
      {built.ok ? null : <Text style={styles.text.warning}>{built.missing}</Text>}
      {asking && built.ok ? (
        <View accessibilityRole="alert" style={styles.cardWarning}>
          <Text style={styles.text.warningStrong}>Proposals JSON already has text. Replacing it discards that text and any links ticked for it.</Text>
          <Button styles={styles} label="Replace proposals" onPress={() => onReplace(built.text)} />
          <Button styles={styles} label="Keep my text" onPress={onKeep} />
        </View>
      ) : <Button styles={styles} label="Put this draft in Proposals" disabled={!built.ok} onPress={() => { if (built.ok) onPlace(built.text); }} />}
      {placed ? <Text accessibilityLiveRegion="polite" style={styles.text.success}>The draft is in Proposals JSON below. Check it, then continue to Patch. Nothing was sent or written.</Text> : null}
    </View>
  );
}
