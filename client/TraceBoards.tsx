import { Text, View } from "react-native";
import { Button, Pill } from "./controls.tsx";
import { FeatureArchitecture } from "./FeatureArchitecture.tsx";
import type { Styles } from "./styles.ts";
import type { Delivery, TaskTrace, TraceCite, TraceDecision } from "./trace-view-model.ts";

// Stateless drawing of the joins in trace-view-model.ts. All record text arrives already sanitized
// and is rendered as plain Text; source URLs included.

function Notices({ styles, lines }: { styles: Styles; lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <View accessibilityRole="alert" style={styles.cardWarning}>
      {lines.map((line) => <Text key={line} style={styles.text.warning}>{line}</Text>)}
    </View>
  );
}

function Cite({ styles, cite }: { styles: Styles; cite: TraceCite }) {
  const f = cite.finding;
  return (
    <View style={cite.needsCheck ? styles.cardWarning : styles.card}>
      <Text style={styles.text.strong}>{cite.ref}</Text>
      <Text style={cite.needsCheck ? styles.text.warning : styles.text.muted}>{cite.detail}</Text>
      {cite.researchTitle === null ? null : <Text style={styles.text.muted}>{cite.researchTitle}</Text>}
      {cite.note === null ? null : <Text style={styles.text.warning}>{cite.note}</Text>}
      {f === null ? null : <Text style={styles.text.body}>{f.text}</Text>}
      {f?.unsourced ? <Pill styles={styles} text="unsourced" /> : null}
      {!f || f.sourceUrl === null ? null : <Text selectable style={styles.text.muted}>{f.sourceUrl}</Text>}
      {!f || f.sourceDate === null ? null : <Text style={styles.text.muted}>{`Source date ${f.sourceDate}`}</Text>}
    </View>
  );
}

function Decision({ styles, decision, onOpen }: { styles: Styles; decision: TraceDecision; onOpen: (decisionId: string) => void }) {
  const { row } = decision;
  const id = row.linkId;
  return (
    <View style={styles.tight}>
      <View style={row.tone === "rejected" ? styles.rowDanger : row.tone === "pending" ? styles.rowWarning : styles.taskRow}>
        <Text style={row.tone === "rejected" ? styles.text.dangerStrong : row.tone === "pending" ? styles.text.warningStrong : styles.text.strong}>{row.statusText}</Text>
        <Text style={styles.text.body}>{row.question}</Text>
        <Text style={styles.text.muted}>{`${row.id} · ${row.dateText}`}</Text>
        {row.chosen === null ? null : <Text style={styles.text.body}>{`Chosen: ${row.chosen}`}</Text>}
        {row.alternatives.map((a, i) => <Text key={i} style={styles.text.muted}>{`Not taken: ${a.option}. ${a.whyNot}`}</Text>)}
        {row.omitted.map((line) => <Text key={line} style={styles.text.warning}>{line}</Text>)}
        <Text style={row.evidenceNeedsCheck ? styles.text.warning : styles.text.muted}>{row.evidenceText}</Text>
      </View>
      {decision.cites.map((c) => <Cite key={c.key} styles={styles} cite={c} />)}
      {id === null ? null : <Button styles={styles} label={`Open decision ${id}`} onPress={() => onOpen(id)} />}
    </View>
  );
}

export function TaskTraceBoard({ styles, trace, onOpenDecision }: { styles: Styles; trace: TaskTrace; onOpenDecision: (decisionId: string) => void }) {
  return (
    <View style={styles.stack}>
      <Notices styles={styles} lines={trace.notices} />
      {trace.emptyLine === null ? null : <Text style={styles.text.warning}>{trace.emptyLine}</Text>}
      {trace.features.map((f) => (
        <View key={f.key} style={styles.stack}>
          <View style={styles.card}>
            <Text style={styles.text.strong}>{f.feature.title}</Text>
            <Text style={styles.text.muted}>{`${f.feature.id} · ${f.feature.status} · ${f.feature.state}`}</Text>
            {f.feature.outcome ? <Text style={styles.text.body}>{f.feature.outcome}</Text> : null}
            <FeatureArchitecture styles={styles} rows={f.feature.architecture} />
          </View>
          {f.note === null ? null : <Text style={styles.text.warning}>{f.note}</Text>}
          {f.decisions?.map((d) => <Decision key={d.row.key} styles={styles} decision={d} onOpen={onOpenDecision} />)}
        </View>
      ))}
    </View>
  );
}

export function DeliveryBoard({ styles, delivery, onOpenTask }: { styles: Styles; delivery: Delivery; onOpenTask: (taskId: string) => void }) {
  return (
    <View style={styles.stack}>
      <Notices styles={styles} lines={delivery.notices} />
      {delivery.emptyLine === null ? null : <Text style={styles.text.warning}>{delivery.emptyLine}</Text>}
      {delivery.features.map((f) => (
        <View key={f.key} style={styles.stack}>
          <View style={f.feature === null ? styles.cardWarning : styles.card}>
            <Text style={styles.text.strong}>{f.feature === null ? f.id : f.feature.title}</Text>
            {f.feature === null ? null : <Text style={styles.text.muted}>{`${f.id} · ${f.feature.status} · ${f.feature.state}`}</Text>}
            {f.note === null ? null : <Text style={styles.text.warning}>{f.note}</Text>}
          </View>
          {f.tasks.map((t) => {
            const found = t.found;
            if (found === null) {
              return (
                <View key={t.key} style={styles.cardWarning}>
                  <Text style={styles.text.strong}>{t.id}</Text>
                  <Text style={styles.text.warning}>{t.note}</Text>
                </View>
              );
            }
            return (
              <View key={t.key} style={found.acceptance.warning === null ? styles.card : styles.cardWarning}>
                <Text style={styles.text.strong}>{found.title}</Text>
                <Text style={styles.text.muted}>{`${t.id} · ${found.lane}`}</Text>
                <Text style={styles.text.body}>{found.recorded}</Text>
                <Text style={found.acceptance.accepted ? styles.text.body : styles.text.muted}>{found.acceptance.text}</Text>
                {found.acceptance.warning === null ? null : <Text style={styles.text.warning}>{found.acceptance.warning}</Text>}
                <Button styles={styles} label={`Open task ${t.id}`} onPress={() => onOpenTask(found.linkId)} />
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}
