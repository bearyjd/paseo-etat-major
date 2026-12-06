import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ArchitectureRow, ComponentVm } from "./architecture-view-model.ts";
import type { Styles } from "./styles.ts";

function ComponentDetails({ styles, component }: { styles: Styles; component: ComponentVm }) {
  return (
    <View style={styles.card}>
      <Text style={styles.text.strong}>{component.label}</Text>
      <Text style={styles.text.muted}>{`${component.id} · ${component.kind} · ${component.provenance}`}</Text>
      {component.parent ? <Text style={styles.text.muted}>{`Parent: ${component.parent}`}</Text> : null}
      {component.summary ? <Text style={styles.text.body}>{component.summary}</Text> : null}
      {component.summaryProvenance ? (
        <Text style={styles.text.muted}>{`Summary: ${component.summaryProvenance} · ${component.reviewed ? "reviewed" : "unreviewed"}`}</Text>
      ) : null}
      {component.paths.length > 0 ? <Text style={styles.text.strong}>Declared code paths</Text> : <Text style={styles.text.muted}>No paths declared directly on this component.</Text>}
      {component.paths.map((path, index) => <Text selectable key={index} style={styles.text.body}>{path}</Text>)}
      {component.omittedPaths ? <Text style={styles.text.muted}>{`${component.omittedPaths} more declared paths`}</Text> : null}
      <Text style={styles.text.muted}>Source revision unavailable in the Planning export.</Text>
    </View>
  );
}

export function FeatureArchitecture({ styles, rows }: { styles: Styles; rows: readonly ArchitectureRow[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  if (rows.length === 0) return null;
  return (
    <View style={styles.tight}>
      <Text style={styles.text.strong}>Code targets</Text>
      {rows.map((row, index) => {
        const key = `${row.ref}:${row.relation}:${index}`;
        const expanded = key === selected;
        const component = row.inspection?.kind === "resolved" ? row.inspection.component : null;
        return (
          <View key={key} style={styles.tight}>
            <Text style={styles.text.muted}>{`${row.relation} ${row.ref} (${row.state}, ${row.provenance})`}</Text>
            {row.inspection?.kind === "unavailable" ? <Text style={styles.text.warning}>{row.inspection.message}</Text> : null}
            {component ? (
              <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setSelected(expanded ? null : key)} style={styles.taskRow}>
                <Text style={styles.text.strong}>{`${expanded ? "Hide" : "Inspect"} ${component.label}`}</Text>
              </Pressable>
            ) : null}
            {component && expanded ? <ComponentDetails styles={styles} component={component} /> : null}
          </View>
        );
      })}
    </View>
  );
}
