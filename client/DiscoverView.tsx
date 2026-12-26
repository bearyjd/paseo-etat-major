import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { discoverGet, discoverRefresh } from "../shared/contracts.ts";
import { DiscoverBoard, type DiscoverSection } from "./DiscoverBoard.tsx";
import { DeliverySection } from "./TraceSections.tsx";
import { AdviceCard } from "./AdviceCard.tsx";
import { DecisionPropose } from "./DecisionPropose.tsx";
import { ResearchReview } from "./ResearchReview.tsx";
import { ProjectResearchBrief, type SendTarget } from "./ProjectResearchBrief.tsx";
import { Button } from "./controls.tsx";
import { FixTemplate } from "./FixTemplate.tsx";
import { buildDiscoverVm, discoverErrorView } from "./discover-view-model.ts";
import type { Citation } from "./finding-draft.ts";
import { findOne } from "./links.ts";
import { awaitedNote } from "./merged-note.ts";
import { clientSettings } from "./settings-def.ts";
import type { Styles } from "./styles.ts";
import { useExportLane } from "./planning-features.ts";
import { useExport } from "./use-export.ts";
import { freshness, refreshLabel } from "./view-model.ts";

// Loads the Discover export and keeps the selection; DiscoverBoard draws it.
interface DiscoverViewProps {
  readonly styles: Styles;
  readonly nowMs: number;
  readonly onOpenSettings: () => void;
  // A decision to open once the export has loaded.
  readonly focusDecision?: string | null;
  // The same for a research record.
  readonly focusResearch?: string | null;
  // With focusResearch: the finding in it that a closed brainstorm was started from.
  readonly focusFinding?: string | null;
  // That finding is on screen, so the page can scroll to it.
  readonly onFindingShown?: (node: View) => void;
  // Starts a brainstorm from a finding of a reviewed record.
  readonly onDraft?: (cite: Citation) => void;
  // The record asked for comes from a merged pull request, so it may arrive only with a later refresh.
  readonly awaited?: boolean;
  // Discover's own Refresh ran, so what the board loaded before is older.
  readonly onRefreshed?: () => void;
  readonly onOpenTask: (taskId: string) => void;
  // Where a brief can be sent: this host's navigation, absent on older hosts.
  readonly send?: { readonly hostId: string; readonly openAgent: SendTarget["openAgent"] } | null;
}

export function DiscoverView(props: DiscoverViewProps) {
  const settings = useSettings(clientSettings);
  const revision = settings.status === "ready" ? settings.revision : null;
  return <DiscoverBoardView key={revision} {...props} revision={revision} project={settings.status === "ready" ? settings.values.project ?? "" : ""} />;
}

function DiscoverBoardView({ styles, nowMs, onOpenSettings, focusDecision = null, focusResearch = null, focusFinding = null, onFindingShown, onDraft, awaited = false, onRefreshed, onOpenTask, revision, project, send = null }:
  DiscoverViewProps & { readonly revision: string | null; readonly project: string }) {
  const runExport = useExportLane();
  const getRpc = useRpc(discoverGet);
  const refreshRpc = useRpc(discoverRefresh);
  const pending = useRef(focusDecision ?? focusResearch);
  const [section, setSection] = useState<DiscoverSection>(focusDecision === null && focusResearch !== null ? "research" : "decisions");
  const [selected, setSelected] = useState<string | null>(null);
  const [deliveryRunning, setDeliveryRunning] = useState(false);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const { loaded, running, run } = useExport({
    get: () => runExport(() => getRpc({})),
    refresh: () => runExport(() => refreshRpc({})),
    build: buildDiscoverVm,
    errorFor: discoverErrorView,
    onSettled: (next, prev) => {
      if (next.kind !== "vm") return;

      function restore(rows: readonly { key: string; linkId: string | null }[], id: string, name: "decision" | "research record") {
        const hit = findOne(rows, (row) => row.linkId, id);
        setSelected(hit.kind === "one" ? hit.row.key : null);
        setFocusNote(hit.kind === "none" ? `${name === "decision" ? "Decision" : "Research record"} ${id} is not in this export.`
          : hit.kind === "many" ? `More than one ${name} has the id ${id}.` : null);
      }

      const wanted = pending.current;
      if (wanted !== null) {
        const name = focusDecision === null ? "research record" : "decision";
        const rows = focusDecision === null ? next.vm.research : next.vm.decisions;
        if (awaited && findOne<{ linkId: string | null }>(rows, (row) => row.linkId, wanted).kind === "none") {
          // Kept, so the refresh that brings the record opens it.
          setFocusNote(awaitedNote(`${name === "decision" ? "Decision" : "Research record"} ${wanted}`));
          return;
        }
        pending.current = null;
        restore(rows, wanted, name);
        if (focusDecision === null && focusFinding !== null) {
          const record = findOne(next.vm.research, (row) => row.linkId, wanted);
          if (record.kind === "one" && findOne(record.row.findings, (f) => f.linkId, focusFinding).kind !== "one") {
            setFocusNote(`Finding ${focusFinding} is no longer in research ${wanted}.`);
          }
        }
        return;
      }
      if (selected === null || prev.kind !== "vm" || next.vm === prev.vm) return;

      const previousRows: readonly { key: string; linkId: string | null }[] = prev.vm[section];
      const id = previousRows.find((row) => row.key === selected)?.linkId;
      // A row key only identifies a position in one export.
      if (!id || findOne(previousRows, (row) => row.linkId, id).kind !== "one") {
        setSelected(null);
        setFocusNote("Choose the record again after refreshing Discover.");
        return;
      }
      restore(next.vm[section], id, section === "decisions" ? "decision" : "research record");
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
          <Button styles={styles} label={refreshLabel(running, deliveryRunning ? "Waiting for Planning" : null, loaded.kind === "error" || (loaded.kind === "vm" && loaded.refreshError !== undefined))}
            disabled={running || deliveryRunning} onPress={() => void run(true).then(onRefreshed)} />
        </View>
      </View>
      {loaded.kind === "loading" ? (
        <Text style={styles.text.muted}>Loading the Discover export.</Text>
      ) : loaded.kind === "error" ? (
        <View style={styles.cardDanger}>
          <Text style={styles.text.dangerStrong}>{loaded.view.sentence}</Text>
          <Text style={styles.text.body}>{loaded.view.hint}</Text>
          <FixTemplate styles={styles} lines={loaded.view.template} />
          {loaded.view.fix === "settings" ? <Button styles={styles} label="Open Settings" onPress={onOpenSettings} /> : null}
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
              <FixTemplate styles={styles} lines={loaded.refreshError.template} />
              {loaded.refreshError.fix === "settings" ? <Button styles={styles} label="Open Settings" onPress={onOpenSettings} /> : null}
            </View>
          ) : null}
          {fresh!.stale ? (
            <View style={styles.cardWarning}>
              <Text style={styles.text.warningStrong}>{fresh!.stale.sentence}</Text>
              <Text style={styles.text.body}>{fresh!.stale.hint}</Text>
            </View>
          ) : null}
          {focusNote === null ? null : <Text style={styles.text.warning}>{focusNote}</Text>}
          {revision && <ProjectResearchBrief styles={styles} revision={revision} version={loaded.vm.version} onOpenSettings={onOpenSettings} send={send ? { ...send, project } : null} />}
          {revision && send && project ? <AdviceCard styles={styles} revision={revision} project={project} discover={loaded.vm} hostId={send.hostId} /> : null}
          {revision && <DecisionPropose key={loaded.vm.exportedAt} styles={styles} revision={revision}
            project={project} discover={loaded.vm}
            hostId={send?.hostId} />}
          <DiscoverBoard
            styles={styles}
            vm={loaded.vm}
            section={section}
            selected={selected}
            outdated={fresh!.stale !== null || loaded.refreshError !== undefined}
            onSection={(next) => { pending.current = null; setSection(next); setSelected(null); setFocusNote(null); }}
            onSelect={(key) => { pending.current = null; setSelected(key); setFocusNote(null); }}
            review={revision ? (row) => <ResearchReview key={row.key} styles={styles} row={row} revision={revision} /> : undefined}
            onDraft={revision ? onDraft : undefined}
            returned={focusDecision === null && focusResearch !== null && focusFinding !== null
              ? { research: focusResearch, finding: focusFinding, onShown: (node) => onFindingShown?.(node) } : null}
            onOpenDecision={(key) => { pending.current = null; setSection("decisions"); setSelected(key); setFocusNote(null); }}
            delivery={(row) => <DeliverySection key={row.key} styles={styles} nowMs={nowMs} decision={row} onOpenTask={onOpenTask} onOpenSettings={onOpenSettings}
              paused={running} onRunningChange={setDeliveryRunning} />}
          />
        </>
      )}
    </View>
  );
}
