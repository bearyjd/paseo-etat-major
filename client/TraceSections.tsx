import { Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { discoverGet, discoverRefresh, planningGet, planningRefresh } from "../shared/contracts.ts";
import { DeliveryBoard, TaskTraceBoard } from "./TraceBoards.tsx";
import { Button } from "./controls.tsx";
import { FixTemplate } from "./FixTemplate.tsx";
import { buildDiscoverVm, discoverErrorView, type DecisionRow } from "./discover-view-model.ts";
import type { Styles } from "./styles.ts";
import { decisionDelivery, taskTrace } from "./trace-view-model.ts";
import { useExport } from "./use-export.ts";
import { buildPlanningVm, errorView, freshness, type ErrorView, type Loaded, type PlanningVm, type TaskRow } from "./view-model.ts";

// Each section loads the other view's export, shows how old it is, and draws the join.

interface StatusProps {
  readonly styles: Styles;
  readonly name: "Planning" | "Discover";
  readonly loaded: Loaded<{ readonly exportedAt: string; readonly version: string }>;
  readonly running: boolean;
  readonly paused: boolean;
  readonly nowMs: number;
  readonly onRetry: () => void;
  readonly onOpenSettings: () => void;
}

function ErrorCard({ styles, view, extra, onOpenSettings }: { styles: Styles; view: ErrorView; extra: string; onOpenSettings: () => void }) {
  return (
    <View accessibilityRole="alert" style={styles.cardDanger}>
      <Text style={styles.text.dangerStrong}>{view.sentence}</Text>
      <Text style={styles.text.body}>{`${view.hint} ${extra}`}</Text>
      <FixTemplate styles={styles} lines={view.template} />
      {view.fix === "settings" ? <Button styles={styles} label="Open Settings" onPress={onOpenSettings} /> : null}
    </View>
  );
}

function ExportStatus({ styles, name, loaded, running, paused, nowMs, onRetry, onOpenSettings }: StatusProps) {
  if (loaded.kind === "loading") return <Text style={styles.text.muted}>{`Loading the ${name} export.`}</Text>;
  const fresh = loaded.kind === "vm" ? freshness(loaded.vm.exportedAt, nowMs) : null;
  return (
    <View style={styles.tight}>
      {loaded.kind === "error" ? (
        <ErrorCard styles={styles} view={loaded.view} extra="The links that need this export are unknown, not absent." onOpenSettings={onOpenSettings} />
      ) : (
        <Text style={styles.text.muted}>{`${name} exported ${fresh!.exportedAtText} · ${loaded.vm.version}`}</Text>
      )}
      {loaded.kind === "vm" && loaded.refreshError ? (
        <ErrorCard styles={styles} view={loaded.refreshError} extra="The links below are from the last export that loaded." onOpenSettings={onOpenSettings} />
      ) : null}
      {fresh?.stale ? <Text style={styles.text.warningStrong}>{fresh.stale.sentence}</Text> : null}
      <View style={styles.row}>
        <Button styles={styles} label={running ? `Trying ${name} again` : `Try ${name} again`} disabled={running || paused} onPress={onRetry} />
      </View>
    </View>
  );
}

interface TraceActivity {
  readonly paused?: boolean;
  readonly onRunningChange?: (running: boolean) => void;
}

export function TaskTraceSection({ styles, nowMs, planning, task, onOpenDecision, onOpenSettings, paused = false, onRunningChange }:
  TraceActivity & { styles: Styles; nowMs: number; planning: PlanningVm; task: TaskRow; onOpenDecision: (decisionId: string) => void; onOpenSettings: () => void }) {
  const get = useRpc(discoverGet);
  const refresh = useRpc(discoverRefresh);
  const { loaded, running, run } = useExport({ get: () => get({}), refresh: () => refresh({}), build: buildDiscoverVm, errorFor: discoverErrorView, onRunningChange }, paused);
  return (
    <View style={styles.stack}>
      <Text style={styles.text.heading}>Why this task</Text>
      <ExportStatus styles={styles} name="Discover" loaded={loaded} running={running} paused={paused} nowMs={nowMs} onRetry={() => void run(true)} onOpenSettings={onOpenSettings} />
      <TaskTraceBoard styles={styles} trace={taskTrace(planning, task, loaded.kind === "vm" ? loaded.vm : null)} onOpenDecision={onOpenDecision} />
    </View>
  );
}

export function DeliverySection({ styles, nowMs, decision, onOpenTask, onOpenSettings, paused = false, onRunningChange }:
  TraceActivity & { styles: Styles; nowMs: number; decision: DecisionRow; onOpenTask: (taskId: string) => void; onOpenSettings: () => void }) {
  const get = useRpc(planningGet);
  const refresh = useRpc(planningRefresh);
  const { loaded, running, run } = useExport({ get: () => get({}), refresh: () => refresh({}), build: buildPlanningVm, errorFor: errorView, onRunningChange }, paused);
  return (
    <View style={styles.stack}>
      <Text style={styles.text.heading}>Delivery</Text>
      <ExportStatus styles={styles} name="Planning" loaded={loaded} running={running} paused={paused} nowMs={nowMs} onRetry={() => void run(true)} onOpenSettings={onOpenSettings} />
      {loaded.kind === "vm" ? <DeliveryBoard styles={styles} delivery={decisionDelivery(decision, loaded.vm)} onOpenTask={onOpenTask} /> : null}
    </View>
  );
}
