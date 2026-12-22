import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { HORIZONS } from "../shared/roadmap-schema.ts";
import { Button } from "./controls.tsx";
import { MilestoneChange } from "./MilestoneChange.tsx";
import { RecordEdit } from "./RecordEdit.tsx";
import { RoadmapLanes } from "./RoadmapLanes.tsx";
import { RoadmapTimeline } from "./RoadmapTimeline.tsx";
import { buildLanes, buildTimeline } from "./roadmap-chart-model.ts";
import type { RoadmapVm } from "./roadmap-view-model.ts";
import type { Styles } from "./styles.ts";

const LABELS = { now: "Now", next: "Next", later: "Later" } as const;
const VIEWS = ["Lanes", "Timeline", "List"] as const;
type Milestone = RoadmapVm["milestones"][number];
type Task = Milestone["tasks"][number];

function TaskCard({ styles, task, exportedAt, onOpenTask }: { styles: Styles; task: Task; exportedAt: string; onOpenTask: (id: string) => void }) {
  return (
    <View style={styles.card}>
      <Text style={styles.text.strong}>{task.title}</Text>
      <Text style={styles.text.muted}>{`${task.id} · ${task.lane}`}</Text>
      {task.explicitlyBlocked ? <Text style={styles.text.warning}>This task is marked blocked.</Text> : null}
      {task.blockers?.map((blocker, index) => (
        <Text key={index} style={styles.text.warning}>{`Dependency ${blocker.id} · ${blocker.status}`}</Text>
      ))}
      {task.evidence ? <Text style={styles.text.body}>{task.evidence}</Text> : null}
      {task.acceptance ? <Text style={styles.text.muted}>{task.acceptance.text}</Text> : null}
      {task.acceptance?.warning ? <Text style={styles.text.warning}>{task.acceptance.warning}</Text> : null}
      {task.checklist === null ? <Text style={styles.text.warning}>Task details unavailable.</Text> : null}
      {task.checklist?.map((item, index) => <Text key={index} style={styles.text.body}>{`Acceptance item: ${item}`}</Text>)}
      {task.linkId === null ? null : <Button styles={styles} label={`Open task ${task.id}`} onPress={() => onOpenTask(task.linkId!)} />}
      {task.edit ? <RecordEdit key={`${task.id}:${exportedAt}`} styles={styles} data={{ kind: "task", ...task.edit }} /> : null}
    </View>
  );
}

// Two independent lists, never rows: a row would suggest that an item belongs to the checkpoint next to it.
function Comparison({ styles, row }: { styles: Styles; row: Milestone }) {
  return (
    <View style={styles.stack}>
      <Text accessibilityRole="header" style={styles.text.heading}>Acceptance items and checkpoints, for a person to compare</Text>
      <Text style={styles.text.muted}>The records do not link an item to a checkpoint, and the order here says nothing about it.</Text>
      {row.comparisonIncomplete ? <Text style={styles.text.warning}>The export left some data out, so this list may be incomplete.</Text> : null}
      <View style={styles.lanes}>
        <View style={styles.lane}>
          <Text accessibilityRole="header" style={styles.text.strong}>Acceptance items</Text>
          {row.features.length === 0 ? <Text style={styles.text.muted}>This export lists no features for this milestone.</Text> : null}
          {row.features.map((feature, index) => (
            <View key={index} style={styles.stack}>
              {feature.items === null ? <Text style={styles.text.warning}>{`The acceptance items of feature ${feature.id} are not available in this export.`}</Text> : null}
              {feature.items?.length === 0 ? <Text style={styles.text.muted}>{`This export lists no acceptance items for feature ${feature.id}.`}</Text> : null}
              {feature.items?.map((item, itemIndex) => (
                <View key={itemIndex} accessible accessibilityLabel={`Acceptance item ${item.id} of feature ${feature.id}${feature.title ? `, ${feature.title}` : ""}. Unverified. ${item.text}`} style={styles.card}>
                  <Text style={styles.text.strong}>{`${item.id} · Feature ${feature.id}`}</Text>
                  <Text style={styles.text.body}>{`Unverified acceptance item: ${item.text}`}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>
        <View style={styles.lane}>
          <Text accessibilityRole="header" style={styles.text.strong}>Milestone checkpoints</Text>
          {row.checkpointCards.length === 0 ? <Text style={styles.text.muted}>This export lists no checkpoints for this milestone.</Text> : null}
          {row.checkpointCards.map((c, index) => (
            <View key={index} accessible accessibilityLabel={`Checkpoint ${c.id}. Proof type: ${c.proof}. State: ${c.state}. ${c.text}`} style={styles.card}>
              <Text style={styles.text.strong}>{c.id}</Text>
              <Text style={styles.text.body}>{`Checkpoint, ${c.state}: ${c.text}`}</Text>
              <Text style={styles.text.muted}>{`Proof type: ${c.proof} · State: ${c.state}`}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

function MilestoneDetail({ styles, row, exportedAt, onBack, onOpenTask }: { styles: Styles; row: Milestone; exportedAt: string; onBack: () => void; onOpenTask: (id: string) => void }) {
  return (
    <View style={styles.stack}>
      <Button styles={styles} label="Back to milestones" onPress={onBack} />
      <Text style={styles.text.detailTitle}>{row.title}</Text>
      {row.targetDate ? <Text style={styles.text.muted}>{`Target ${row.targetDate}`}</Text> : null}
      <Text style={styles.text.body}>{row.outcome}</Text>
      <MilestoneChange key={`${row.id}:${exportedAt}`} styles={styles} milestone={row.id} horizon={row.horizon} checkpoints={row.checkpointRows} canEdit={row.canEdit} />
      <Comparison styles={styles} row={row} />
      {row.features.map((feature, index) => (
        <View key={index} style={styles.card}>
          <Text style={styles.text.strong}>{feature.title ?? feature.id}</Text>
          {feature.title === null || feature.items === null ? <Text style={styles.text.warning}>Feature details unavailable.</Text> : null}
          {feature.edit ? <RecordEdit key={`${feature.id}:${exportedAt}`} styles={styles} data={{ kind: "feature", ...feature.edit }} /> : null}
        </View>
      ))}
      {row.tasks.map((task, index) => <TaskCard key={index} styles={styles} task={task} exportedAt={exportedAt} onOpenTask={onOpenTask} />)}
    </View>
  );
}

export function MilestoneView({ styles, roadmap, exportedAt = "", onOpenTask, focus = null }: { styles: Styles; roadmap?: RoadmapVm | null | undefined; exportedAt?: string; onOpenTask: (id: string) => void; focus?: string | null }) {
  const [horizon, setHorizon] = useState<(typeof HORIZONS)[number]>("now");
  // focus opens one milestone first (the "Needs you" list); an id that is not in the export shows the list.
  const [selected, setSelected] = useState<string | null>(focus);
  const [view, setView] = useState<(typeof VIEWS)[number]>("Lanes");
  if (!roadmap) {
    return <Text style={styles.text.muted}>{roadmap === null ? "The milestone export has an unexpected shape." : "Milestone data unavailable. Use an État-major exporter with milestone support."}</Text>;
  }
  const open = (target: (typeof HORIZONS)[number], id: string) => { setHorizon(target); setSelected(id); };
  const rows = roadmap.milestones.filter((row) => row.horizon === horizon);
  // Resolve selection against the current export so a refresh cannot display old evidence.
  // Look in every horizon: a merged move changes the milestone's horizon, and the reviewer should stay on it.
  const matches = selected === null ? [] : roadmap.milestones.filter((row) => row.id === selected);
  const detail = matches.length === 1 ? matches[0]! : null;
  return (
    <View style={styles.loose}>
      <Text style={styles.text.heading}>Milestones</Text>
      {!roadmap.complete ? <View accessibilityRole="alert" style={styles.cardWarning}><Text style={styles.text.warning}>Milestone data is incomplete.</Text></View> : null}
      {detail ? <MilestoneDetail styles={styles} row={detail} exportedAt={exportedAt} onBack={() => { setHorizon(detail.horizon); setSelected(null); }} onOpenTask={onOpenTask} /> : (
        <>
          <View accessibilityRole="tablist" style={styles.row}>
            {VIEWS.map((item) => (
              <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: item === view }} onPress={() => setView(item)} style={item === view ? styles.tabSelected : styles.tab}>
                <Text style={item === view ? styles.text.tabSelected : styles.text.tab}>{item}</Text>
              </Pressable>
            ))}
          </View>
          {view === "Lanes" ? <RoadmapLanes styles={styles} lanes={buildLanes(roadmap)} onOpen={open} /> : null}
          {view === "Timeline" ? <RoadmapTimeline styles={styles} timeline={buildTimeline(roadmap, exportedAt)} onOpen={open} /> : null}
          {view === "List" ? <>
          <View accessibilityRole="tablist" style={styles.row}>
            {HORIZONS.map((item) => (
              <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: item === horizon }} onPress={() => { setHorizon(item); setSelected(null); }} style={item === horizon ? styles.tabSelected : styles.tab}>
                <Text style={item === horizon ? styles.text.tabSelected : styles.text.tab}>{LABELS[item]}</Text>
              </Pressable>
            ))}
          </View>
          {rows.length === 0 ? <Text style={styles.text.muted}>{roadmap.complete ? "No milestones in this horizon." : "No milestones are available in this horizon."}</Text> : null}
          {rows.map((row, index) => (
            <Pressable key={index} accessibilityRole="button" onPress={() => setSelected(row.id)} style={styles.taskRow}>
              <Text style={styles.text.strong}>{row.title}</Text>
              {row.targetDate ? <Text style={styles.text.muted}>{`Target ${row.targetDate}`}</Text> : null}
            </Pressable>
          ))}
          </> : null}
        </>
      )}
    </View>
  );
}
