import { Text, TextInput, View } from "react-native";
import { PROPOSAL_LIMIT, utf8Length } from "../shared/roadmap-preview-contract.ts";
import { ProjectResearchBrief } from "./ProjectResearchBrief.tsx";
import { Button } from "./controls.tsx";
import { FixTemplate } from "./FixTemplate.tsx";
import { MAX_APPROACHES, MAX_QUESTIONS, MIN_APPROACHES, addApproach, addQuestion, removeApproach, type Approach, type Draft, type Question } from "./brainstorm-model.ts";
import type { DiscoverVm } from "./discover-view-model.ts";
import type { WalkStyles } from "./styles.ts";
import type { ErrorView, Loaded, PlanningVm } from "./view-model.ts";

// One view per step of the brainstorm walk. None holds state: BrainstormWalk owns the draft.

interface DraftProps {
  readonly styles: WalkStyles;
  readonly draft: Draft;
  readonly onChange: (next: Draft) => void;
}

function Field({ styles, label, value, onChangeText, multiline }: {
  styles: WalkStyles; label: string; value: string; onChangeText: (value: string) => void; multiline?: boolean;
}) {
  return (
    <View style={styles.tight}>
      <Text style={styles.text.strong}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} multiline={multiline}
        placeholderTextColor={styles.text.muted.color} style={[multiline ? styles.area : styles.reviewInput, styles.text.body]} />
    </View>
  );
}

function Failed({ styles, view }: { styles: WalkStyles; view: ErrorView }) {
  return (
    <View accessibilityRole="alert" style={styles.cardDanger}>
      <Text style={styles.text.dangerStrong}>{view.sentence}</Text>
      <Text style={styles.text.body}>{view.fix === "settings" ? `${view.hint} Close the brainstorm to open Settings.` : view.hint}</Text>
      <FixTemplate styles={styles} lines={view.template} />
    </View>
  );
}

function Features({ styles, vm }: { styles: WalkStyles; vm: PlanningVm }) {
  const roadmap = vm.roadmap;
  return (
    <View style={styles.stack}>
      <Text style={styles.text.heading}>{`Features ${vm.features.length}`}</Text>
      {vm.features.length === 0 ? <Text style={styles.text.muted}>No features.</Text> : null}
      {vm.features.map((f, i) => (
        <View key={i} style={styles.card}>
          <Text style={styles.text.strong}>{f.title}</Text>
          <Text style={styles.text.muted}>{`${f.id} · ${f.status}`}</Text>
          {f.outcome ? <Text style={styles.text.body}>{f.outcome}</Text> : null}
        </View>
      ))}
      {roadmap ? (
        <>
          <Text style={styles.text.heading}>{`Milestones ${roadmap.milestones.length}`}</Text>
          {roadmap.milestones.length === 0 ? <Text style={styles.text.muted}>No milestones.</Text> : null}
          {roadmap.milestones.map((m, i) => (
            <View key={i} style={styles.card}>
              <Text style={styles.text.strong}>{m.title}</Text>
              <Text style={styles.text.muted}>{`${m.id} · ${m.horizon}`}</Text>
              <Text style={styles.text.body}>{m.outcome}</Text>
            </View>
          ))}
          {roadmap.complete ? null : <Text style={styles.text.warning}>Some roadmap records are not included in this export.</Text>}
        </>
      ) : <Text style={styles.text.warning}>Milestones are not in this export.</Text>}
    </View>
  );
}

function Decisions({ styles, vm }: { styles: WalkStyles; vm: DiscoverVm }) {
  return (
    <View style={styles.stack}>
      <Text style={styles.text.heading}>{vm.decisionsLabel}</Text>
      {vm.decisions.length === 0 ? <Text style={styles.text.muted}>No decisions.</Text> : null}
      {vm.decisions.map((d) => (
        <View key={d.key} style={d.tone === "rejected" ? styles.cardDanger : d.tone === "pending" ? styles.cardWarning : styles.card}>
          <Text style={styles.text.strong}>{d.question}</Text>
          <Text style={styles.text.muted}>{`${d.id} · ${d.statusText}`}</Text>
          {d.chosen === null ? null : <Text style={styles.text.body}>{`Chosen: ${d.chosen}`}</Text>}
          {d.alternatives.map((a, i) => <Text key={i} style={styles.text.body}>{`Not chosen: ${a.option}. ${a.whyNot}`}</Text>)}
        </View>
      ))}
      {vm.notices.map((n) => <Text key={n} style={styles.text.warning}>{n}</Text>)}
    </View>
  );
}

export function ContextStep({ styles, planning, discover, busy, onRetry }: {
  styles: WalkStyles; planning: Loaded<PlanningVm>; discover: Loaded<DiscoverVm>; busy: boolean; onRetry: () => void;
}) {
  return (
    <View style={styles.loose}>
      <Text style={styles.text.muted}>Check what already exists, so that evaluated ideas are not proposed again. The project vision is not in this list. It is part of the research brief on the next step.</Text>
      {planning.kind === "error" || discover.kind === "error"
        ? <Button styles={styles} label={busy ? "Trying again" : "Try again"} disabled={busy} onPress={onRetry} /> : null}
      {planning.kind === "loading" ? <Text style={styles.text.muted}>Loading features and milestones.</Text>
        : planning.kind === "error" ? <Failed styles={styles} view={planning.view} /> : <Features styles={styles} vm={planning.vm} />}
      {discover.kind === "loading" ? <Text style={styles.text.muted}>Loading decisions.</Text>
        : discover.kind === "error" ? <Failed styles={styles} view={discover.view} /> : <Decisions styles={styles} vm={discover.vm} />}
    </View>
  );
}

export function BriefStep({ styles, revision }: { styles: WalkStyles; revision: string | null }) {
  return (
    <View style={styles.stack}>
      <Text style={styles.text.muted}>Generate the brief, read it, and paste it into your research tool yourself. Nothing is sent from here. Bring the answer back to the next steps.</Text>
      {revision === null ? <Text style={styles.text.warning}>Settings are not ready. Close the brainstorm and open Settings.</Text>
        : <ProjectResearchBrief key={revision} styles={styles} revision={revision} />}
    </View>
  );
}

export function ApproachesStep({ styles, draft, onChange }: DraftProps) {
  const set = (at: number, patch: Partial<Approach>) =>
    onChange({ ...draft, approaches: draft.approaches.map((a, i) => (i === at ? { ...a, ...patch } : a)) });
  return (
    <View style={styles.loose}>
      <Text style={styles.text.muted}>Write two or three approaches with their trade-offs, pick one, and say why not the others.</Text>
      {draft.approaches.map((a, i) => {
        const n = i + 1;
        const picked = draft.picked === i;
        return (
          <View key={i} style={styles.card}>
            <Text style={styles.text.heading}>{`Approach ${n}`}</Text>
            <Field styles={styles} label={`Approach ${n} name`} value={a.name} onChangeText={(name) => set(i, { name })} />
            <Field styles={styles} label={`Approach ${n} summary`} multiline value={a.summary} onChangeText={(summary) => set(i, { summary })} />
            <Field styles={styles} label={`Approach ${n} trade-offs`} multiline value={a.tradeoffs} onChangeText={(tradeoffs) => set(i, { tradeoffs })} />
            {picked ? <Text style={styles.text.success}>Picked: this is your approach.</Text> : (
              <>
                {draft.picked === null ? null : <Text style={styles.text.muted}>Not picked.</Text>}
                {draft.picked === null ? null
                  : <Field styles={styles} label={`Approach ${n} why not`} multiline value={a.whyNot} onChangeText={(whyNot) => set(i, { whyNot })} />}
                <Button styles={styles} label={`Pick approach ${n}`} onPress={() => onChange({ ...draft, picked: i })} />
              </>
            )}
            {draft.approaches.length > MIN_APPROACHES
              ? <Button styles={styles} label={`Remove approach ${n}`} onPress={() => onChange(removeApproach(draft, i))} /> : null}
          </View>
        );
      })}
      <Button styles={styles} label="Add a third approach" disabled={draft.approaches.length >= MAX_APPROACHES} onPress={() => onChange(addApproach(draft))} />
    </View>
  );
}

export function QuestionsStep({ styles, draft, onChange }: DraftProps) {
  const set = (at: number, patch: Partial<Question>) =>
    onChange({ ...draft, questions: draft.questions.map((q, i) => (i === at ? { ...q, ...patch } : q)) });
  return (
    <View style={styles.loose}>
      <Text style={styles.text.muted}>Note up to five clarifying questions and your answers. One without an answer stays open.</Text>
      {draft.questions.map((q, i) => (
        <View key={i} style={styles.card}>
          <Field styles={styles} label={`Question ${i + 1}`} multiline value={q.question} onChangeText={(question) => set(i, { question })} />
          <Field styles={styles} label={`Answer ${i + 1}`} multiline value={q.answer} onChangeText={(answer) => set(i, { answer })} />
          {q.answer.trim() === "" ? <Text style={styles.text.warning}>Open: no answer yet.</Text> : null}
          <Button styles={styles} label={`Remove question ${i + 1}`} onPress={() => onChange({ ...draft, questions: draft.questions.filter((_, at) => at !== i) })} />
        </View>
      ))}
      <Button styles={styles} label="Add a question" disabled={draft.questions.length >= MAX_QUESTIONS} onPress={() => onChange(addQuestion(draft))} />
    </View>
  );
}

export function RationaleStep({ styles, draft, onChange }: DraftProps) {
  return (
    <View style={styles.stack}>
      <Text style={styles.text.muted}>Say what comes now, next and later, and why. Name the method you used, for example MoSCoW or ICE. This is prose, not a score.</Text>
      <Field styles={styles} label="Why this order" multiline value={draft.rationale} onChangeText={(rationale) => onChange({ ...draft, rationale })} />
    </View>
  );
}

export function ProposalStep({ styles, draft, onChange }: DraftProps) {
  const tooBig = utf8Length(draft.proposal) > PROPOSAL_LIMIT;
  return (
    <View style={styles.stack}>
      <Text style={styles.text.muted}>Paste the JSON object from the answer: new milestones and proposed features, at most 20 of each. A research link works only for research already imported into the workspace.</Text>
      <Text style={styles.text.strong}>Proposals JSON</Text>
      <TextInput accessibilityLabel="Proposals JSON" multiline autoCapitalize="none" autoCorrect={false} spellCheck={false}
        value={draft.proposal} onChangeText={(proposal) => onChange({ ...draft, proposal })}
        placeholder={'{"milestones": [], "features": []}'} placeholderTextColor={styles.text.muted.color} style={[styles.area, styles.text.patch]} />
      {tooBig ? <Text accessibilityRole="alert" style={styles.text.warning}>This text is over the 64 KiB limit. Remove some records and prepare the rest separately.</Text> : null}
    </View>
  );
}
