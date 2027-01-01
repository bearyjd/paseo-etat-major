import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { openExternalUrl, useRpc, useSettings } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { discoverCheck, discoverGet, discoverRefresh, planningGet, planningRefresh } from "../shared/contracts.ts";
import { researchCreateDraft, researchImportPreview, type ResearchDraftOffer, type ResearchDraftResult } from "../shared/research-import-contract.ts";
import { PROPOSAL_LIMIT, roadmapPreview, utf8Length, type RoadmapPreviewResult } from "../shared/roadmap-preview-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { ImportStep, LinkStep, type Imported } from "./BrainstormResearch.tsx";
import { ApproachesStep, BriefStep, ContextStep, ProposalStep, QuestionsStep, RationaleStep } from "./BrainstormSteps.tsx";
import { STEPS, STEP_LINES, emptyDraft, hasDraft, notesText, recordHint, type Draft } from "./brainstorm-model.ts";
import { Button } from "./controls.tsx";
import { CiteCard, FindingDraftForm } from "./FindingDraft.tsx";
import { emptyForm, freshWarning, hasForm, patchCites, proposalCites, staleCitation, suggestedIds, type Citation, type DraftForm } from "./finding-draft.ts";
import { FollowNote, NextSteps } from "./NextSteps.tsx";
import { buildDiscoverVm, discoverErrorView } from "./discover-view-model.ts";
import { linkCount, proposedFeatures, toggleLink, withResearchLinks, type Links } from "./research-links.ts";
import { clientSettings } from "./settings-def.ts";
import { walkStyles, type Styles, type WalkStyles } from "./styles.ts";
import { useExport } from "./use-export.ts";
import { PatchOnlyNote } from "./PatchOnlyNote.tsx";
import { buildPlanningVm, errorView } from "./view-model.ts";

// The guided brainstorm: one step per screen, ending in a Git patch. The draft lives in this component only, so closing
// the screen discards it. No model or network call, no workspace write and no publishing happen from here.

type Failure = Extract<RoadmapPreviewResult, { ok: false }>;
type Preview =
  | { readonly kind: "idle" | "busy" }
  // `research` is set when the patch includes a research import; `offer` only when draft publishing is configured.
  | { readonly kind: "patch"; readonly patch: string; readonly research?: string; readonly offer?: ResearchDraftOffer; readonly answer?: string; readonly proposal?: string }
  | ({ readonly kind: "failed" } & Omit<Failure, "ok">)
  // The finding this draft cites could not be confirmed, so there is no patch.
  | { readonly kind: "uncited"; readonly reason: string };

const DRAFT_ERRORS: Record<Extract<ResearchDraftResult, { ok: false }>["code"], string> = {
  unavailable: "Draft PR publishing is unavailable on this daemon.",
  changed: "The workspace, the answer or the destination changed since the preview. Prepare the patch again.",
  "base-changed": "A file in this patch already exists on GitHub, or the default branch changed. Sync the workspace and prepare the patch again.",
  "pr-closed": "A pull request for this change was already closed or merged. If it was merged, pull the workspace on the host. If it was closed, reopen it on GitHub or change what you propose.",
  "github-failed": "GitHub did not confirm the draft PR. Check access and retry.",
};

const FAILURES: Record<Failure["code"], string> = {
  refused: "État-major did not accept the proposals.",
  "too-large": "The proposals are over the 64 KiB limit.",
  unsupported: "This exporter cannot preview new records. Update État-major, then prepare the patch again.",
  "settings-changed": "The settings changed, so no patch was made. Prepare it again. If this repeats, copy your notes and reopen the brainstorm.",
  unavailable: "The patch could not be prepared. Check the connection and Settings, then try again.",
  "exporter-too-old": "Linking research needs État-major 0.8.0 or newer. Update État-major, or clear the research answer on Import findings to prepare the roadmap patch alone.",
  "workspace-too-large": "The workspace is too big or odd to check the links against: it has a link or special file, more than 2,000 entries, more than 8 MiB or folders more than six levels deep. Clear the links to prepare the roadmap patch alone, or tidy the workspace.",
  "import-changed": "The next free research ID changed since you previewed the import. Preview the import again, link the findings again, then prepare the patch.",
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
  // The reviewed finding this walk was started from. Its citation must be in every patch until the person removes it.
  readonly cite?: Citation | null;
}

const PROPOSALS = 6;
const CITE_UNCHECKED = "The cited finding could not be checked against the workspace. Try again.";

export function BrainstormView(props: Props) {
  const settings = useSettings(clientSettings);
  const now = settings.status === "ready"
    ? { revision: settings.revision, project: sanitizeText(settings.values.project ?? "", CAPS.ref) } : null;
  // Not keyed by the settings: a change or a reload must not discard the draft.
  return <Walk styles={walkStyles(props.styles)} onClose={props.onClose} now={now} from={props.cite ?? null} />;
}

function Walk({ styles, onClose, now, from }: { styles: WalkStyles; onClose: () => void; now: Scope | null; from: Citation | null }) {
  const getPlanning = useRpc(planningGet);
  const refreshPlanning = useRpc(planningRefresh);
  const getDiscover = useRpc(discoverGet);
  const refreshDiscover = useRpc(discoverRefresh);
  const checkDiscover = useRpc(discoverCheck);
  const prepare = useRpc(roadmapPreview);
  const previewImport = useRpc(researchImportPreview);
  const createDraft = useRpc(researchCreateDraft);
  const planning = useExport({ get: () => getPlanning({}), refresh: () => refreshPlanning({}), build: buildPlanningVm, errorFor: errorView });
  // One exporter runs at a time, so Discover waits for Planning instead of being told it is busy.
  const discover = useExport({ get: () => getDiscover({}), refresh: () => refreshDiscover({}), build: buildDiscoverVm, errorFor: discoverErrorView },
    planning.loaded.kind === "loading" || planning.running);
  const [step, setStep] = useState(from ? PROPOSALS : 0);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [preview, setPreview] = useState<Preview>({ kind: "idle" });
  const [notice, setNotice] = useState("");
  // Which control the notice answers, so it can be drawn next to that control: the patch, the notes, or the import patch.
  const [noticeAt, setNoticeAt] = useState<"patch" | "notes" | "import">("import");
  const [closing, setClosing] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // The patch text that was copied, so the next-step block follows that patch and nothing else.
  const [copiedPatch, setCopiedPatch] = useState<string | null>(null);
  const [imported, setImported] = useState<Imported>({ kind: "idle" });
  const [links, setLinks] = useState<Links>({});
  const [pull, setPull] = useState<{ readonly repository: string; readonly number: number; readonly remembered: boolean } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [draftNotice, setDraftNotice] = useState("");
  const [cite, setCite] = useState<Citation | null>(from);
  const [form, setForm] = useState<DraftForm>(emptyForm);
  // The text the form last put in Proposals: only that, with no links ticked, may be replaced without asking.
  const [placed, setPlaced] = useState<string | null>(null);
  const [askReplace, setAskReplace] = useState(false);
  // The settings the person last accepted for this draft.
  const [accepted, setAccepted] = useState<Scope | null>(now);
  if (accepted === null && now !== null) setAccepted(now);
  const changed = accepted !== null && now !== null && now.revision !== accepted.revision;
  const projectChanged = changed && now.project !== accepted.project;
  const blocked = accepted === null || now === null || changed;
  const project = (accepted ?? now)?.project ?? "";
  // Counts proposal edits and accepted settings, so a late answer for older input is dropped.
  const edition = useRef(0);
  // Counts edits of the pasted answer, so a late import preview for an older answer is dropped.
  const answerEdition = useRef(0);
  // The edition being prepared, so a second tap before the next render starts nothing.
  const preparing = useRef<number | null>(null);

  function change(next: Draft) {
    const answerChanged = next.answer !== draft.answer;
    if (next.proposal !== draft.proposal) setAskReplace(false);
    if (next.proposal !== draft.proposal || answerChanged) {
      edition.current += 1;
      setPreview({ kind: "idle" });
      setPull(null);
      setCopiedPatch(null);
      setDraftNotice("");
      // The links belong to this proposals text and this answer's findings.
      setLinks({});
    }
    if (answerChanged) {
      answerEdition.current += 1;
      setImported({ kind: "idle" });
    }
    setDraft(next);
  }

  function place(text: string, replace: boolean) {
    // Other text drops the ticked links, so they are asked about even when the text is the form's own.
    const theirs = draft.proposal !== placed || linkCount(links) > 0;
    if (!replace && draft.proposal.trim() !== "" && draft.proposal !== text && theirs) return setAskReplace(true);
    change({ ...draft, proposal: text });
    setPlaced(text);
    setAskReplace(false);
  }

  function dropCitation() {
    edition.current += 1;
    setPreview({ kind: "idle" });
    setCite(null);
  }

  // Runs the Discover export again (a refresh may answer from the cache), because the record can change while the draft is written. Null when the finding still stands.
  // A new review warning goes on the citation, which is shown beside the patch. Before a publish it also stops that tap, so that it is read first.
  async function citationProblem(current: Citation, publishing = false): Promise<string | null> {
    try {
      const fresh = await checkDiscover({});
      if (!fresh.ok) return CITE_UNCHECKED;
      const vm = buildDiscoverVm(fresh);
      const stale = staleCitation(vm, current);
      if (stale !== null) return stale;
      const warning = freshWarning(vm, current);
      if (warning === current.reviewWarning) return null;
      setCite((now) => (now === current ? { ...current, reviewWarning: warning } : now));
      return publishing && warning !== null ? `${warning} Check it, then tap Create draft PR again to go on.` : null;
    } catch {
      return CITE_UNCHECKED;
    }
  }

  function toggle(feature: number, finding: string) {
    edition.current += 1;
    setPreview({ kind: "idle" });
    setPull(null);
    setCopiedPatch(null);
    setDraftNotice("");
    setLinks((current) => toggleLink(current, feature, finding));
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

  // The proposals as they will be sent: with the ticked findings written in as links when an import was previewed.
  const withImport = imported.kind === "ok";
  const proposal = withImport ? withResearchLinks(draft.proposal, imported.id, links) : draft.proposal;
  const unlinkable = withImport && draft.proposal.trim() !== "" && proposal === null;
  const sent = proposal ?? draft.proposal;
  const uncited = cite !== null && draft.proposal.trim() !== "" && !proposalCites(sent, cite);
  const tooBig = utf8Length(sent) > PROPOSAL_LIMIT;

  async function previewFindings() {
    if (blocked || draft.answer.trim() === "" || imported.kind === "busy") return;
    const asked = answerEdition.current;
    setImported({ kind: "busy" });
    let next: Imported;
    try {
      const result = await previewImport({ answer: draft.answer, revision: accepted.revision });
      next = result.ok ? { kind: "ok", id: result.id, patch: result.patch, findings: result.findings } : { kind: "failed", code: result.code, message: result.message };
    } catch {
      next = { kind: "failed", code: "unavailable" };
    }
    // A late answer for an answer that has since changed is dropped.
    if (answerEdition.current === asked) {
      edition.current += 1;
      setPreview({ kind: "idle" });
      setImported(next);
      setLinks({});
    }
  }

  async function preparePatch() {
    if (blocked || tooBig || unlinkable || uncited || !draft.proposal.trim() || preparing.current === edition.current) return;
    const asked = edition.current;
    preparing.current = asked;
    setPreview({ kind: "busy" });
    setCopiedPatch(null);
    setNotice("");
    let next: Preview;
    const problem = cite ? await citationProblem(cite) : null;
    if (edition.current !== asked) {
      if (preparing.current === asked) preparing.current = null;
      return;
    }
    if (problem !== null) {
      preparing.current = null;
      return setPreview({ kind: "uncited", reason: problem });
    }
    try {
      const result = await prepare({
        proposal: sent, revision: accepted.revision,
        ...(imported.kind === "ok" ? { importAnswer: draft.answer, researchId: imported.id } : {}),
      });
      next = !result.ok ? { kind: "failed", code: result.code, message: result.message }
        : imported.kind === "ok" && result.importPatch !== undefined
          ? { kind: "patch", patch: result.importPatch + result.patch, research: imported.id, ...(result.draft ? { offer: result.draft, answer: draft.answer, proposal: sent } : {}) }
          : { kind: "patch", patch: result.patch };
      if (cite && next.kind === "patch" && !patchCites(next.patch, cite)) next = { kind: "uncited", reason: `The patch État-major returned does not cite ${cite.ref}, so it is not shown.` };
    } catch {
      next = { kind: "failed", code: "unavailable" };
    }
    if (preparing.current === asked) preparing.current = null;
    if (edition.current === asked) setPreview(next);
  }

  async function copy(text: string, done: string) {
    try {
      await copyText(text);
      if (shown.kind === "patch" && text === shown.patch) setCopiedPatch(text);
      setNoticeAt(step === 8 ? (shown.kind === "patch" && text === shown.patch ? "patch" : "notes") : "import");
      setNotice(done);
    } catch {
      setCopyFailed(true);
      setNoticeAt(step === 8 ? (shown.kind === "patch" && text === shown.patch ? "patch" : "notes") : "import");
      setNotice("Copying is unavailable here. Select the text instead.");
    }
  }

  async function publish(current: Extract<Preview, { kind: "patch" }>) {
    if (publishing || blocked || !current.offer || current.research === undefined || current.answer === undefined || current.proposal === undefined) return;
    setPublishing(true);
    setDraftNotice("");
    const asked = edition.current;
    try {
      const problem = cite ? await citationProblem(cite, true) : null;
      if (edition.current !== asked) return;
      if (problem !== null) return setDraftNotice(`${problem} Nothing was published.`);
      const reply = await createDraft({ answer: current.answer, proposal: current.proposal, researchId: current.research, revision: accepted.revision, digest: current.offer.digest });
      if (reply.ok) setPull({ repository: current.offer.repository, number: reply.number, remembered: reply.remembered });
      else setDraftNotice(DRAFT_ERRORS[reply.code]);
    } catch {
      setDraftNotice(DRAFT_ERRORS["github-failed"]);
    } finally {
      setPublishing(false);
    }
  }

  async function openPull(target: NonNullable<typeof pull>) {
    try {
      await openExternalUrl(`https://github.com/${target.repository}/pull/${target.number}`);
    } catch {
      setDraftNotice("Could not open GitHub. Use the pull request URL shown above.");
    }
  }

  const canCopy = typeof copyText === "function";
  const notes = notesText(project, draft);
  // A patch or refusal from earlier settings is not offered.
  const shown: Preview = changed ? { kind: "idle" } : preview;
  // The notice is drawn beside its own control when that control is on screen. If the control is gone (the patch after a
  // settings change, the import after an edit), it is drawn here, so a failure is never lost.
  const noticeDrawn = step === 8 ? (noticeAt === "patch" && shown.kind === "patch") || (noticeAt === "notes" && notes !== "")
    : step === 2 && imported.kind === "ok";
  const hint = shown.kind === "failed" && shown.message ? recordHint(shown.message) : null;

  return (
    <View style={styles.loose}>
      <View style={styles.tight}>
        <Text style={styles.text.heading}>Brainstorm</Text>
        <Text accessibilityLiveRegion="polite" style={styles.text.strong}>{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}</Text>
        <Text style={styles.text.muted}>{STEP_LINES[step]}</Text>
        <Text style={styles.text.muted}>Nothing is saved. This draft is gone when you close it or leave this screen.</Text>
        <View style={styles.row}>
          <Button styles={styles} label="Close brainstorm" onPress={() => (hasDraft(draft) || hasForm(form) ? setClosing(true) : onClose())} />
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

      {cite ? <CiteCard styles={styles} cite={cite} full={step === PROPOSALS || step === 8} /> : null}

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
      {step === 2 ? <ImportStep styles={styles} answer={draft.answer} imported={imported} blocked={blocked} canCopy={canCopy} copyFailed={copyFailed} notice={notice}
        onAnswer={(answer) => change({ ...draft, answer })} onPreview={() => void previewFindings()} onCopy={(text) => void copy(text, "Import patch copied.")} /> : null}
      {step === 3 ? <ApproachesStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === 4 ? <QuestionsStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === 5 ? <RationaleStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === PROPOSALS && cite ? <FindingDraftForm styles={styles} cite={cite} form={form} project={project}
        ids={suggestedIds(planning.loaded.kind === "vm" ? planning.loaded.vm : null)}
        asking={askReplace} placed={!askReplace && placed !== null && draft.proposal === placed}
        onForm={(next) => { setForm(next); setAskReplace(false); }} onPlace={(text) => place(text, false)} onReplace={(text) => place(text, true)} onKeep={() => setAskReplace(false)} /> : null}
      {step === PROPOSALS ? <ProposalStep styles={styles} draft={draft} onChange={change} /> : null}
      {step === 7 ? <LinkStep styles={styles} imported={imported} features={proposedFeatures(draft.proposal)} links={links} onToggle={toggle} /> : null}
      {step === 8 ? (
        <View style={styles.loose}>
          <View style={styles.card}>
            <Text style={styles.text.heading}>Git patch</Text>
            {draft.proposal.trim() === "" ? <Text style={styles.text.warning}>No proposals yet. Go back to Proposals and paste the JSON object.</Text> : null}
            {tooBig ? <Text style={styles.text.warning}>The proposals are over the 64 KiB limit. Go back to Proposals and shorten them.</Text> : null}
            {now === null ? <Text style={styles.text.warning}>Settings are not ready yet.</Text> : null}
            {unlinkable ? <Text style={styles.text.warning}>The links cannot be added because a feature's research is not a list. Go back to Proposals and correct it, or untick the links.</Text> : null}
            {uncited ? (
              <View accessibilityRole="alert" style={styles.cardWarning}>
                <Text style={styles.text.warningStrong}>{`No feature in the proposals cites ${cite.ref}.`}</Text>
                <Text style={styles.text.body}>Go back to Proposals and add it to a feature's research list, or go on without it.</Text>
                <Button styles={styles} label="Go on without the citation" onPress={dropCitation} />
              </View>
            ) : null}
            {withImport ? <Text style={styles.text.muted}>{`This patch will include research ${imported.id}${linkCount(links) ? ` and ${linkCount(links)} ${linkCount(links) === 1 ? "link" : "links"}` : ""}.`}</Text> : null}
            <Button styles={styles} label={preview.kind === "busy" ? "Preparing patch" : "Prepare patch"}
              disabled={preview.kind === "busy" || blocked || tooBig || unlinkable || uncited || draft.proposal.trim() === ""} onPress={() => void preparePatch()} />
            {shown.kind === "failed" ? (
              <View accessibilityRole="alert" style={styles.cardDanger}>
                <Text style={styles.text.dangerStrong}>{FAILURES[shown.code]}</Text>
                {shown.message ? <Text style={styles.text.body}>{sanitizeText(shown.message, CAPS.prose)}</Text> : null}
                {hint ? <Text style={styles.text.body}>{hint}</Text> : null}
                {shown.code === "refused" ? <Text style={styles.text.body}>Go back to Proposals, correct it and prepare the patch again.</Text> : null}
              </View>
            ) : null}
            {shown.kind === "uncited" ? (
              <View accessibilityRole="alert" style={styles.cardDanger}>
                <Text style={styles.text.dangerStrong}>{shown.reason}</Text>
                <Text style={styles.text.body}>No patch was made. Copy anything you want to keep, then close the brainstorm to see the finding as it is now.</Text>
              </View>
            ) : null}
            {shown.kind === "patch" ? (
              <>
                {cite ? <Text style={styles.text.strong}>{`This patch cites ${cite.ref}.`}</Text> : null}
                {shown.research !== undefined ? <Text style={styles.text.strong}>{`Includes research ${shown.research}: its findings stay ai-generated and unreviewed.`}</Text> : null}
                <Text style={styles.text.body}>Apply this patch on a branch and open a pull request for review. New features stay proposed and checkpoints unverified.</Text>
                {pull ? (
                  <>
                    <Text style={styles.text.success}>{`Draft PR #${pull.number} created in ${pull.repository}.`}</Text>
                    <Text selectable style={styles.text.muted}>{`https://github.com/${pull.repository}/pull/${pull.number}`}</Text>
                    <Button styles={styles} label="Open pull request" onPress={() => void openPull(pull)} />
                    <NextSteps styles={styles} kind="pr" />
                    <FollowNote styles={styles} remembered={pull.remembered} />
                  </>
                ) : shown.offer ? (
                  <>
                    <Text style={styles.text.body}>{`Publishing sends ${shown.offer.files} new files to ${shown.offer.repository} as a draft pull request. The diff below is what is sent.`}</Text>
                    <Button styles={styles} label={publishing ? "Publishing draft PR" : "Create draft PR"} disabled={publishing} onPress={() => void publish(shown)} />
                  </>
                ) : shown.research !== undefined ? <PatchOnlyNote styles={styles} /> : null}
                {canCopy ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(shown.patch, "Git patch copied.")} /> : null}
                {draftNotice ? <Text accessibilityRole="alert" style={styles.text.warning}>{draftNotice}</Text> : null}
                {notice && noticeAt === "patch" ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{notice}</Text> : null}
                {canCopy && copiedPatch === shown.patch && !pull ? <NextSteps styles={styles} kind="brainstorm" /> : null}
                <Text selectable={visible(shown.patch) === shown.patch || !canCopy || copyFailed} style={styles.text.patch}>{visible(shown.patch)}</Text>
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
                {notice && noticeAt === "notes" ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{notice}</Text> : null}
              </>
            )}
          </View>
        </View>
      ) : null}
      {notice && !noticeDrawn ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{notice}</Text> : null}

      <View style={styles.row}>
        <Button styles={styles} label="Back" disabled={step === 0} onPress={() => go(step - 1)} />
        {step < STEPS.length - 1 ? <Button styles={styles} label="Next" onPress={() => go(step + 1)} /> : null}
      </View>
    </View>
  );
}
