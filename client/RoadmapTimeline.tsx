import { Pressable, Text, View } from "react-native";
import type { Timeline } from "./roadmap-chart-model.ts";
import type { Styles } from "./styles.ts";

const LABELS = { now: "Now", next: "Next", later: "Later" } as const;

// Dated milestones as bars from the export date to the target date. Undated milestones are listed below.
export function RoadmapTimeline({ styles, timeline, onOpen }: { styles: Styles; timeline: Timeline | null; onOpen: (horizon: "now" | "next" | "later", id: string) => void }) {
  if (timeline === null) return <Text style={styles.text.muted}>The export time is unavailable, so the timeline cannot be drawn.</Text>;
  return (
    <View style={styles.loose}>
      {timeline.rows.length === 0 ? (
        <Text style={styles.text.muted}>No milestone has a target date.</Text>
      ) : (
        <Text style={styles.text.muted}>{`Bars run from the export date to each target date (${timeline.start} to ${timeline.end}).`}</Text>
      )}
      {timeline.rows.map((row, index) => (
        <Pressable key={index} accessibilityRole="button" onPress={() => onOpen(row.horizon, row.id)} style={styles.taskRow}>
          <Text style={styles.text.strong}>{row.title}</Text>
          <View accessible accessibilityLabel={`${row.when}, target ${row.targetDate}`} style={styles.timelineTrack}>
            <View style={[row.late ? styles.timelineLate : styles.timelineBar, { width: `${row.percent}%` }]} />
          </View>
          <Text style={row.late ? styles.text.warning : styles.text.muted}>{`Target ${row.targetDate} · ${row.when} · ${LABELS[row.horizon]}`}</Text>
          <Text style={styles.text.muted}>{row.progress.summary}</Text>
        </Pressable>
      ))}
      {timeline.undated.length > 0 ? (
        <View style={styles.stack}>
          <Text style={styles.text.heading}>No target date</Text>
          {timeline.undated.map((row, index) => (
            <Pressable key={index} accessibilityRole="button" onPress={() => onOpen(row.horizon, row.id)} style={styles.taskRow}>
              <Text style={styles.text.strong}>{row.title}</Text>
              <Text style={styles.text.muted}>{LABELS[row.horizon]}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
