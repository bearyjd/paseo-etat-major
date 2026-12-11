import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { discoverGet, discoverRefresh } from "../shared/contracts.ts";
import { DiscoverBoard, type DiscoverSection } from "./DiscoverBoard.tsx";
import { DeliverySection } from "./TraceSections.tsx";
import { ProjectResearchBrief } from "./ProjectResearchBrief.tsx";
import { Button } from "./controls.tsx";
import { buildDiscoverVm, discoverErrorView } from "./discover-view-model.ts";
import { findOne } from "./links.ts";
import { clientSettings } from "./settings-def.ts";
import type { Styles } from "./styles.ts";
import { useExport } from "./use-export.ts";
import { freshness } from "./view-model.ts";

// Loads the Discover export and keeps the selection; DiscoverBoard draws it.
interface DiscoverViewProps {
  readonly styles: Styles;
  readonly nowMs: number;
  readonly onOpenSettings: () => void;
  // A decision to open once the export has loaded.
  readonly focusDecision?: string | null;
  readonly onOpenTask: (taskId: string) => void;
}

export function DiscoverView(props: DiscoverViewProps) {
  const settings = useSettings(clientSettings);
  const revision = settings.status === "ready" ? settings.revision : null;
  return <DiscoverBoardView key={revision} {...props} revision={revision} />;
}

function DiscoverBoardView({ styles, nowMs, onOpenSettings, focusDecision = null, onOpenTask, revision }:
  DiscoverViewProps & { readonly revision: string | null }) {
  const getRpc = useRpc(discoverGet);
  const refreshRpc = useRpc(discoverRefresh);
  const pending = useRef(focusDecision);
  const [section, setSection] = useState<DiscoverSection>("decisions");
  const [selected, setSelected] = useState<string | null>(null);
  const [deliveryRunning, setDeliveryRunning] = useState(false);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const { loaded, running, run } = useExport({
    get: () => getRpc({}),
    refresh: () => refreshRpc({}),
    build: buildDiscoverVm,
    errorFor: discoverErrorView,
    onSettled: (next, prev) => {
      // Row keys are positional, so a new export drops the selection.
      if (next.kind !== "vm" || prev.kind !== "vm" || next.vm !== prev.vm) setSelected(null);
      const wanted = pending.current;
      if (next.kind !== "vm" || wanted === null) return;
      pending.current = null;
      const hit = findOne(next.vm.decisions, (d) => d.linkId, wanted);
      if (hit.kind === "one") setSelected(hit.row.key);
      else setFocusNote(hit.kind === "none" ? `Decision ${wanted} is not in this export.` : `More than one decision has the id ${wanted}.`);
    },
  });

  const vm = loaded.kind === "vm" ? loaded.vm : null;
  const fresh = vm ? freshness(vm.exportedAt, nowMs) : null;
  return (
    <View style={styles.loose}>
      <View style={styles.tight}>
        <Text style={styles.text.heading}>Discover</Text>
        {vm ? <Text style={styles.text.muted}>{`Exported ${fresh!.exportedAtText} · ${vm.version}`}</Text> : null}
        <View style={styles.row}>
          <Button styles={styles} label={running ? "Trying again" : deliveryRunning ? "Waiting for Planning" : "Try again"}
            disabled={running || deliveryRunning} onPress={() => void run(true)} />
        </View>
      </View>
      {loaded.kind === "loading" ? (
        <Text style={styles.text.muted}>Loading the Discover export.</Text>
      ) : loaded.kind === "error" ? (
        <View style={styles.cardDanger}>
          <Text style={styles.text.dangerStrong}>{loaded.view.sentence}</Text>
          <Text style={styles.text.body}>{loaded.view.hint}</Text>
          {loaded.code === "NOT_CONFIGURED" ? <Button styles={styles} label="Open Settings" onPress={onOpenSettings} /> : null}
        </View>
      ) : (
        <>
          {loaded.vm.notices.length === 0 ? null : (
            <View accessibilityRole="alert" style={styles.cardWarning}>
              {loaded.vm.notices.map((n) => <Text key={n} style={styles.text.warning}>{n}</Text>)}
            </View>
          )}
          {loaded.refreshError ? (
            <View accessibilityRole="alert" style={styles.cardDanger}>
              <Text style={styles.text.dangerStrong}>{loaded.refreshError.sentence}</Text>
              <Text style={styles.text.body}>{`${loaded.refreshError.hint} The records below are from the last export that loaded.`}</Text>
            </View>
          ) : null}
          {fresh!.stale ? (
            <View style={styles.cardWarning}>
              <Text style={styles.text.warningStrong}>{fresh!.stale.sentence}</Text>
              <Text style={styles.text.body}>{fresh!.stale.hint}</Text>
            </View>
          ) : null}
          {focusNote === null ? null : <Text style={styles.text.warning}>{focusNote}</Text>}
          {revision && <ProjectResearchBrief styles={styles} revision={revision} />}
          <DiscoverBoard
            styles={styles}
            vm={loaded.vm}
            section={section}
            selected={selected}
            onSection={(next) => { setSection(next); setSelected(null); setFocusNote(null); }}
            onSelect={(key) => { setSelected(key); setFocusNote(null); }}
            onOpenDecision={(key) => { setSection("decisions"); setSelected(key); }}
            delivery={(row) => <DeliverySection key={row.key} styles={styles} nowMs={nowMs} decision={row} onOpenTask={onOpenTask}
              paused={running} onRunningChange={setDeliveryRunning} />}
          />
        </>
      )}
    </View>
  );
}
