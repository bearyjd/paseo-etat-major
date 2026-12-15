import { useEffect, useRef, useState } from "react";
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
  "settings-changed": "The settings changed, so no patch was made. Prepare it again. If this repeats, copy your notes and reopen the brainstorm.",
  unavailable: "The patch could not be prepared. Check the connection and Settings, then try again.",
};

// Hidden and reordering characters are shown as a marker; copying keeps what was typed or returned.
// Joiners and soft hyphens are ordinary writing (emoji, several scripts) and are left alone.
const visible = (text: string) => text.replace(/(?![\u00ad\u200c\u200d])[\p{C}\p{Zl}\p{Zp}]/gu, (char) => ("\r\n\t".includes(char) ? char : "�"));

// The exporter runs one thing at a time: a first load told it is busy is tried again this often.
const BUSY_WAIT_MS = 2000;
const BUSY_TRIES = 5;

// The settings a draft belongs to.
interface Scope {
  readonly revision: string;
  readonly project: string;
}

interface Props {
  readonly styles: Styles;
  readonly onClose: () => void;
}

export function BrainstormView(props: Props) {
  const settings = useSettings(clientSettings);
  const now = settings.status === "ready"
    ? { revision: settings.revision, project: sanitizeText(settings.values.project ?? "", CAPS.ref) } : null;
  // Not keyed by the settings: a change or a reload must not discard the draft.
  return <Walk styles={walkStyles(props.styles)} onClose={props.onClose} now={now} />;
}

function Walk({ styles, onClose, now }: { styles: WalkStyles; onClose: () => void; now: Scope | null }) {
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
  const [copyFailed, setCopyFailed] = useState(false);
  // The settings the person last accepted for this draft.
  const [accepted, setAccepted] = useState<Scope | null>(now);
  if (accepted === null && now !== null) setAccepted(now);
  const changed = accepted !== null && now !== null && now.revision !== accepted.revision;
  const projectChanged = changed && now.project !== accepted.project;
  const blocked = accepted === null || now === null || changed;
  const project = (accepted ?? now)?.project ?? "";
  // Counts proposal edits and accepted settings, so a late answer for older input is dropped.
  const edition = useRef(0);
  // The edition being prepared, so a second tap before the next render starts nothing.
  const preparing = useRef<number | null>(null);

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

  const busyTries = useRef(0);
  const busy = [planning.loaded, discover.loaded].some((load) => load.kind === "error" && load.code === "BUSY");
  useEffect(() => {
    if (!busy || planning.running || discover.running || busyTries.current >= BUSY_TRIES) return;
    const timer = setTimeout(() => { busyTries.current += 1; void retry(); }, BUSY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [busy, planning.running, discover.running]);

  // New settings can mean other records, so the lists on the first step are read again.
  const listsFor = useRef(now?.revision ?? null);
  const settled = !planning.running && !discover.running && planning.loaded.kind !== "loading" && discover.loaded.kind !== "loading";
  useEffect(() => {
    if (now === null || !settled) return;
    const before = listsFor.current;
    listsFor.current = now.revision;
    if (before !== null && before !== now.revision) void planning.run(false).then(() => discover.run(false));
  }, [now?.revision, settled]);

  function acknowledge() {
    edition.current += 1;
    setPreview({ kind: "idle" });
    setAccepted(now);
  }

  const tooBig = utf8Length(draft.proposal) > PROPOSAL_LIMIT;

  async function preparePatch() {
    if (blocked || tooBig || !draft.proposal.trim() || preparing.current === edition.current) return;
    const asked = edition.current;
    preparing.current = asked;
    setPreview({ kind: "busy" });
    setNotice("");
    let next: Preview;
    try {
      const result = await prepare({ proposal: draft.proposal, revision: accepted.revision });
      next = result.ok ? { kind: "patch", patch: result.patch } : { kind: "failed", code: result.code, message: result.message };
    } catch {
      next = { kind: "failed", code: "unavailable" };
    }
    if (preparing.current === asked) preparing.current = null;
    if (edition.current === asked) setPreview(next);
  }

  async function copy(text: string, done: string) {
    try {
      await copyText(text);
      setNotice(done);
    } catch {
      setCopyFailed(true);
      setNotice("Copying is unavailable here. Select the text instead.");
    }
  }

  const canCopy = typeof copyText === "function";
  const notes = notesText(project, draft);
  // A patch or refusal from earlier settings is not offered.
  const shown: Preview = changed ? { kind: "idle" } : preview;
  const hint = shown.kind === "failed" && shown.message ? recordHint(shown.message) : null;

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

      {changed ? (
        <View accessibilityRole="alert" style={styles.cardWarning}>
          <Text style={styles.text.warningStrong}>{projectChanged
            ? `The configured project changed from ${accepted.project} to ${now.project}.`
            : "The settings changed while this draft was open."}</Text>
          <Text style={styles.text.body}>{projectChanged
            ? `This draft was written for ${accepted.project}. Your notes are on the Patch step and can still be copied. Check what exists before you use the draft for ${now.project}.`
            : "Your draft is kept. Check what exists, then continue. Prepare patch waits until you do."}</Text>
          <Button styles={styles} label={projectChanged ? `Use this draft for ${now.project}` : "Keep this draft"} onPress={acknowledge} />
        </View>
      ) : null}

      {step === 0 ? <ContextStep styles={styles} planning={planning.loaded} discover={discover.loaded}
        busy={planning.running || discover.running} onRetry={() => void retry()} /> : null}
      {/* Kept mounted, so that a generated brief is still there on return. */}
      <View style={step === 1 ? styles.stack : styles.hidden}><BriefStep styles={styles} revision={accepted?.revision ?? null} /></View>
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
            {now === null ? <Text style={styles.text.warning}>Settings are not ready yet.</Text> : null}
            <Button styles={styles} label={preview.kind === "busy" ? "Preparing patch" : "Prepare patch"}
              disabled={preview.kind === "busy" || blocked || tooBig || draft.proposal.trim() === ""} onPress={() => void preparePatch()} />
            {shown.kind === "failed" ? (
              <View accessibilityRole="alert" style={styles.cardDanger}>
                <Text style={styles.text.dangerStrong}>{FAILURES[shown.code]}</Text>
                {shown.message ? <Text style={styles.text.body}>{sanitizeText(shown.message, CAPS.prose)}</Text> : null}
                {hint ? <Text style={styles.text.body}>{hint}</Text> : null}
                {shown.code === "refused" ? <Text style={styles.text.body}>Go back to Proposals, correct it and prepare the patch again.</Text> : null}
              </View>
            ) : null}
            {shown.kind === "patch" ? (
              <>
                <Text style={styles.text.body}>Apply this patch on a branch and open a pull request for review. New features stay proposed and checkpoints unverified.</Text>
                <Text selectable={visible(shown.patch) === shown.patch || !canCopy || copyFailed} style={styles.text.patch}>{visible(shown.patch)}</Text>
                {canCopy ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(shown.patch, "Git patch copied.")} /> : null}
              </>
            ) : null}
          </View>
          <View style={styles.card}>
            <Text style={styles.text.heading}>Your notes</Text>
            <Text style={styles.text.muted}>Keep them in the commit message or pull request description. Nothing else saves them.</Text>
            <Text style={styles.text.warning}>The picked approach becomes a Decision only when you record one.</Text>
            {notes === "" ? <Text style={styles.text.muted}>No notes yet.</Text> : (
              <>
                <Text selectable style={styles.text.body}>{visible(notes)}</Text>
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
