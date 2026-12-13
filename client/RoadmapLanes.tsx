import { Pressable, Text, View } from "react-native";
import { SEGMENTS, type Lane, type Progress } from "./roadmap-chart-model.ts";
import type { Styles } from "./styles.ts";

const LABELS = { now: "Now", next: "Next", later: "Later" } as const;

export function ProgressBar({ styles, progress }: { styles: Styles; progress: Progress }) {
  return (
    <View accessible accessibilityLabel={`Progress: ${progress.summary}`} style={styles.barTrack}>
      {SEGMENTS.filter((key) => progress.counts[key] > 0).map((key) => (
        <View key={key} style={[key === "done" ? styles.barDone : key === "review" ? styles.barReview : key === "active" ? styles.barActive : key === "blocked" ? styles.barBlocked : styles.barTodo, { flex: progress.counts[key] }]} />
      ))}
    </View>
  );
}

// Now, Next and Later as lanes of milestone cards, each with a task progress bar. Selecting a card opens it.
export function RoadmapLanes({ styles, lanes, onOpen }: { styles: Styles; lanes: readonly Lane[]; onOpen: (horizon: Lane["horizon"], id: string) => void }) {
  return (
    <View style={styles.lanes}>
      {lanes.map((lane) => (
        <View key={lane.horizon} style={styles.lane}>
          <Text style={styles.text.heading}>{`${LABELS[lane.horizon]} (${lane.cards.length})`}</Text>
          {lane.cards.length === 0 ? <Text style={styles.text.muted}>No milestones.</Text> : null}
          {lane.cards.map((card, index) => (
            <Pressable key={index} accessibilityRole="button" onPress={() => onOpen(lane.horizon, card.id)} style={styles.taskRow}>
              <Text style={styles.text.strong}>{card.title}</Text>
              <ProgressBar styles={styles} progress={card.progress} />
              <Text style={styles.text.muted}>{card.progress.summary}</Text>
              {card.progress.unavailable > 0 ? <Text style={styles.text.warning}>{`${card.progress.unavailable} linked task${card.progress.unavailable === 1 ? "" : "s"} unavailable`}</Text> : null}
              {card.checkpoints > 0 ? <Text style={styles.text.muted}>{`${card.checkpoints} unverified checkpoint${card.checkpoints === 1 ? "" : "s"}`}</Text> : null}
              {card.targetDate ? <Text style={styles.text.muted}>{`Target ${card.targetDate}`}</Text> : null}
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}
