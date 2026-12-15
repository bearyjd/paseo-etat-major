import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { discoverGet, discoverRefresh, planningGet, planningRefresh } from "../shared/contracts.ts";
import { PROPOSAL_LIMIT, roadmapPreview, utf8Length, type RoadmapPreviewResult } from "../shared/roadmap-preview-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { ApproachesStep, BriefStep, ContextStep, ProposalStep, QuestionsStep, RationaleStep } from "./BrainstormSteps.tsx";
import { STEPS, emptyDraft, hasDraft, notesText, recordHint, type Draft } from "./brainstorm-model.ts";
import { Button } from "./controls.tsx";
import { buildDiscoverVm, discoverErrorView } from "./discover-view-model.ts";
import { clientSettings } from "./settings-def.ts";
import { walkStyles, type Styles, type WalkStyles } from "./styles.ts";
import { useExport } from "./use-export.ts";
import { buildPlanningVm, errorView } from "./view-model.ts";

// The guided brainstorm: one step per screen, ending in a Git patch. The draft lives in this component only, so closing
// the screen discards it. No model or network call, no workspace write and no publishing happen from here.

type Failure = Extract<RoadmapPreviewResult, { ok: false }>;
type Preview = { readonly kind: "idle" | "busy" } | { readonly kind: "patch"; readonly patch: string } | ({ readonly kind: "failed" } & Omit<Failure, "ok">);

const FAILURES: Record<Failure["code"], string> = {
  refused: "État-major did not accept the proposals.",
  "too-large": "The proposals are over the 64 KiB limit.",
  unsupported: "This exporter cannot preview new records. Update État-major, then prepare the patch again.",
  "settings-changed": "The settings changed while this was open. Copy your notes, close the brainstorm and start again.",
  unavailable: "The patch could not be prepared. Check the connection and Settings, then try again.",
};

// Hidden and reordering characters are shown as a marker; copying keeps what was typed or returned.
const visible = (text: string) => text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => ("\r\n\t".includes(char) ? char : "�"));

interface Props {
  readonly styles: Styles;
  readonly onClose: () => void;
}

export function BrainstormView(props: Props) {
  const settings = useSettings(clientSettings);
  const ready = settings.status === "ready" ? settings : null;
  // A new settings revision can mean another project, so it starts a new draft.
  return <Walk key={ready?.revision ?? null} styles={walkStyles(props.styles)} onClose={props.onClose}
    revision={ready?.revision ?? null} project={sanitizeText(ready?.values.project ?? "", CAPS.ref)} />;
}

function Walk({ styles, onClose, revision, project }: { styles: WalkStyles; onClose: () => void; revision: string | null; project: string }) {
  const getPlanning = useRpc(planningGet);
  const refreshPlanning = useRpc(planningRefresh);
  const getDiscover = useRpc(discoverGet);
  const refreshDiscover = useRpc(discoverRefresh);
  const prepare = useRpc(roadmapPreview);
  const planning = useExport({ get: () => getPlanning({}), refresh: () => refreshPlanning({}), build: buildPlanningVm, errorFor: errorView });
  // One exporter runs at a time, so Discover waits for Planning instead of being told it is busy.
  const discover = useExport({ get: () => getDiscover({}), refresh: () => refreshDiscover({}), build: buildDiscoverVm, errorFor: discoverErrorView },
    planning.loaded.kind === "loading" || planning.running);
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [preview, setPreview] = useState<Preview>({ kind: "idle" });
  const [notice, setNotice] = useState("");
  const [closing, setClosing] = useState(false);
  // Counts proposal edits, so a late answer for older text is dropped.
  const edition = useRef(0);

  function change(next: Draft) {
    if (next.proposal !== draft.proposal) {
      edition.current += 1;
      setPreview({ kind: "idle" });
    }
    setDraft(next);
  }

  function go(to: number) {
    setStep(to);
    setNotice("");
    setClosing(false);
  }

  async function retry() {
    if (planning.loaded.kind === "error") await planning.run(true);
    if (discover.loaded.kind === "error") await discover.run(true);
  }

  const tooBig = utf8Length(draft.proposal) > PROPOSAL_LIMIT;

  async function preparePatch() {
    if (revision === null || tooBig || !draft.proposal.trim() || preview.kind === "busy") return;
    const asked = edition.current;
    setPreview({ kind: "busy" });
    setNotice("");
    let next: Preview;
    try {
      const result = await prepare({ proposal: draft.proposal, revision });
      next = result.ok ? { kind: "patch", patch: result.patch } : { kind: "failed", code: result.code, message: result.message };
    } catch {
      next = { kind: "failed", code: "unavailable" };
    }
    if (edition.current === asked) setPreview(next);
  }

  async function copy(text: string, done: string) {
    try {
      await copyText(text);
      setNotice(done);
    } catch {
      setNotice("Copying is unavailable here. Select the text instead.");
    }
  }

  const canCopy = typeof copyText === "function";
  const notes = notesText(project, draft);
  const hint = preview.kind === "failed" && preview.message ? recordHint(preview.message) : null;

  return (
    <View style={styles.loose}>
      <View style={styles.tight}>
        <Text style={styles.text.heading}>Brainstorm</Text>
        <Text accessibilityLiveRegion="polite" style={styles.text.strong}>{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}</Text>
        <Text style={styles.text.muted}>Nothing is saved. This draft is gone when you close it or leave this screen.</Text>
        <View style={styles.row}>
          <Button styles={styles} label="Close brainstorm" onPress={() => (hasDraft(draft) ? setClosing(true) : onClose())} />
        </View>
        {closing ? (
          <View accessibilityRole="alert" style={styles.cardWarning}>
            <Text style={styles.text.warningStrong}>Closing discards this draft. Copy anything you want to keep first.</Text>
            <View style={styles.row}>
              <Button styles={styles} label="Discard draft" onPress={onClose} />
              <Button styles={styles} label="Keep working" onPress={() => setClosing(false)} />
            </View>
          </View>
        ) : null}
      </View>

      {step === 0 ? <ContextStep styles={styles} planning={planning.loaded} discover={discover.loaded}
        busy={planning.running || discover.running} onRetry={() => void retry()} /> : null}
      {step === 1 ? <BriefStep styles={styles} revision={revision} /> : null}
      {step === 2 ? <ApproachesStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === 3 ? <QuestionsStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === 4 ? <RationaleStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === 5 ? <ProposalStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === 6 ? (
        <View style={styles.loose}>
          <View style={styles.card}>
            <Text style={styles.text.heading}>Git patch</Text>
            {draft.proposal.trim() === "" ? <Text style={styles.text.warning}>No proposals yet. Go back to Proposals and paste the JSON object.</Text> : null}
            {tooBig ? <Text style={styles.text.warning}>The proposals are over the 64 KiB limit. Go back to Proposals and shorten them.</Text> : null}
            <Button styles={styles} label={preview.kind === "busy" ? "Preparing patch" : "Prepare patch"}
              disabled={preview.kind === "busy" || tooBig || draft.proposal.trim() === "" || revision === null} onPress={() => void preparePatch()} />
            {preview.kind === "failed" ? (
              <View accessibilityRole="alert" style={styles.cardDanger}>
                <Text style={styles.text.dangerStrong}>{FAILURES[preview.code]}</Text>
                {preview.message ? <Text style={styles.text.body}>{sanitizeText(preview.message, CAPS.prose)}</Text> : null}
                {hint ? <Text style={styles.text.body}>{hint}</Text> : null}
                {preview.code === "refused" ? <Text style={styles.text.body}>Go back to Proposals, correct it and prepare the patch again.</Text> : null}
              </View>
            ) : null}
            {preview.kind === "patch" ? (
              <>
                <Text style={styles.text.body}>Apply this patch on a branch and open a pull request for review. New features stay proposed and checkpoints unverified.</Text>
                <Text selectable={visible(preview.patch) === preview.patch} style={styles.text.patch}>{visible(preview.patch)}</Text>
                {canCopy ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(preview.patch, "Git patch copied.")} /> : null}
              </>
            ) : null}
          </View>
          <View style={styles.card}>
            <Text style={styles.text.heading}>Your notes</Text>
            <Text style={styles.text.muted}>Keep them in the commit message or pull request description. Nothing else saves them.</Text>
            <Text style={styles.text.warning}>The picked approach becomes a Decision only when you record one.</Text>
            {notes === "" ? <Text style={styles.text.muted}>No notes yet.</Text> : (
              <>
                <Text selectable={visible(notes) === notes} style={styles.text.body}>{visible(notes)}</Text>
                {canCopy ? <Button styles={styles} label="Copy notes" onPress={() => void copy(notes, "Notes copied.")} /> : null}
              </>
            )}
          </View>
        </View>
      ) : null}
      {notice ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{notice}</Text> : null}

      <View style={styles.row}>
        <Button styles={styles} label="Back" disabled={step === 0} onPress={() => go(step - 1)} />
        {step < STEPS.length - 1 ? <Button styles={styles} label="Next" onPress={() => go(step + 1)} /> : null}
      </View>
    </View>
  );
}
