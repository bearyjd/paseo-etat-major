import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { DECISION_LIST_LIMIT, EvidenceRef, TEXT_LIMIT, decisionCreateDraft, decisionPrepare, type DecisionInput, type ProposalPatchResult } from "../shared/discover-proposal-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { codesNote } from "../shared/unseen.ts";
import { Button } from "./controls.tsx";
import { ProposalPreview, draftFailure, proposalFailure, type Notice } from "./ProposalPreview.tsx";
import { findDecisionTarget, sendDecisionPrompt, type DecisionTarget, type PendingDecision } from "./research-send.ts";
import { ANSWER_LIMIT, candidates, decisionDraft, evidenceWarning, parseAnswer, type DecisionDraft } from "./decision-draft.ts";
import type { DiscoverVm } from "./discover-view-model.ts";
import { usePlanningFeatures } from "./planning-features.ts";
import type { FeatureRow } from "./view-model.ts";
import { followNote } from "./NextSteps.tsx";
import type { Styles } from "./styles.ts";

type Prepared = Extract<ProposalPatchResult, { ok: true }>;
type Alternative = { readonly option: string; readonly why_not: string };

// Proposes a Decision from the person's own fields as a patch for Git review. The patch is always `proposed`: the person
// records the decision themselves where they apply it, and État-major refuses evidence that is not reviewed research.
// Shown and copied only, or published as a draft pull request when that is configured.
type Props = {
  styles: Styles; revision: string; project: string; discover: DiscoverVm; hostId?: string;
};

export function DecisionPropose(props: Props) {
  return props.hostId ? <ConnectedDecision key={props.hostId} {...props} /> : <DecisionForm {...props} />;
}

function ConnectedDecision(props: Props) {
  const { agents } = usePaseo();
  return <DecisionForm {...props} agents={agents} />;
}

function DecisionForm({ styles, revision, project, discover, agents }: Props & { agents?: ReturnType<typeof usePaseo>["agents"] }) {
  const generation = useRef<symbol | null>(null);
  const [pending, setPending] = useState<PendingDecision | null>(null);
  const [sessionNote, setSessionNote] = useState("");
  const [sending, setSending] = useState(false);
  const [looking, setLooking] = useState(false);
  // The form was closed or filled during a send, so that prompt may still arrive. Shown until another send succeeds.
  const [leftSend, setLeftSend] = useState(false);
  const [target, setTarget] = useState<DecisionTarget | null>(null);
  useEffect(() => () => { generation.current = null; }, []);
  const planningFeatures = usePlanningFeatures(project).filter(f => f.linkId?.startsWith(`${project}/`));
  const features = planningFeatures.length ? candidates(planningFeatures, discover) : [];
  const [source, setSource] = useState<DecisionDraft | null>(null);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState("");
  const [ai, setAi] = useState(false);
  const prepare = useRpc(decisionPrepare);
  const createDraft = useRpc(decisionCreateDraft);
  const busy = useRef(false);
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [chosen, setChosen] = useState("");
  const [rationale, setRationale] = useState("");
  const [alternatives, setAlternatives] = useState<readonly Alternative[]>([]);
  const [option, setOption] = useState("");
  const [whyNot, setWhyNot] = useState("");
  const [evidence, setEvidence] = useState<readonly string[]>([]);
  const [ref, setRef] = useState("");
  const [prepared, setPrepared] = useState<{ readonly result: Prepared; readonly input: DecisionInput } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState(false);
  const [checking, setChecking] = useState(false);

  const edit = () => { setPrepared(null); setNotice(null); };
  const ready = question.trim() !== "" && chosen.trim() !== "" && rationale.trim() !== "" && alternatives.length > 0 && evidence.length > 0;
  const refValue = ref.trim();
  const refOk = EvidenceRef.safeParse(refValue).success && !evidence.includes(refValue) && evidence.length < DECISION_LIST_LIMIT;
  const altOk = option.trim() !== "" && whyNot.trim() !== "" && alternatives.length < DECISION_LIST_LIMIT;

  function fill(value: DecisionInput, fromAI: boolean) {
    edit();
    setAi(fromAI);
    setQuestion(value.question);
    setChosen(value.chosen);
    setRationale(value.rationale);
    setAlternatives(value.alternatives);
    setEvidence(value.evidence);
    setOption("");
    setWhyNot("");
    setRef("");
    setAnswer("");
    setFeedback("");
  }

  function clearSession() {
    generation.current = null;
    if (sending) setLeftSend(true);
    setPending(null);
    setSending(false);
    setLooking(false);
    setTarget(null);
    setSessionNote("");
  }

  function start(feature?: FeatureRow) {
    if (generation.current || busy.current) return;
    const draft = feature ? decisionDraft(feature, discover) : null;
    setSource(draft);
    fill({ question: draft?.question ?? "", chosen: "", rationale: "", alternatives: [],
      evidence: draft?.findings.map(f => f.ref) ?? [] }, false);
    setOpen(true);
  }

  // Looks for the labelled session once per tap and names it. Send prompt is offered only after that.
  async function lookup() {
    if (!agents || generation.current || busy.current) return;
    const id = Symbol();
    generation.current = id;
    setLooking(true);
    setSessionNote("");
    try {
      const found = await findDecisionTarget(agents, project);
      if (generation.current !== id) return;
      if (found.ok) setTarget(found.target);
      else setSessionNote(found.error);
    } catch {
      if (generation.current === id) setSessionNote("Could not look for the research session. Try again.");
    } finally {
      if (generation.current === id) { generation.current = null; setLooking(false); }
    }
  }

  // Sends the prompt on screen to the session on screen, once per tap. It is not offered again while an answer to it can still be checked.
  async function sendPrompt(draft: DecisionDraft, to: DecisionTarget) {
    if (!agents || !draft.prompt || generation.current || busy.current) return;
    const id = Symbol();
    generation.current = id;
    const active = () => generation.current === id;
    setSending(true);
    setSessionNote("Sending the prompt…");
    try {
      const sent = await sendDecisionPrompt(agents, project, draft, to, active);
      if (!active()) return;
      if (sent.ok) { setPending(sent); setLeftSend(false); }
      else generation.current = null;
      setSessionNote(sent.ok ? "Prompt sent. Check for the answer when the session has finished." : sent.error);
    } catch {
      if (!active()) return;
      generation.current = null;
      setSessionNote("Could not confirm delivery. Check the session before sending again.");
    }
    // Only a send that still owned the form gets here. One that settles late must not clear a newer target.
    setSending(false);
    setTarget(null);
  }

  async function checkAnswer(request: PendingDecision) {
    const id = generation.current;
    if (!id || busy.current) return;
    busy.current = true;
    setWorking(true);
    setChecking(true);
    setSessionNote("Checking for the answer…");
    try {
      const result = await request.check();
      if (generation.current !== id) return;
      if (!result.ok) { setSessionNote(result.error); return; }
      clearSession();
      fill(result.value, true);
    } catch {
      if (generation.current === id) setSessionNote("Could not check for the answer. Try again or paste it.");
    } finally {
      busy.current = false;
      setWorking(false);
      setChecking(false);
    }
  }

  function applyAnswer() {
    if (!source || busy.current) return;
    const parsed = parseAnswer(answer, source);
    if (!parsed.ok) { setFeedback(parsed.error); return; }
    clearSession();
    fill(parsed.value, true);
  }

  async function copyPrompt(prompt: string) {
    try { await copyText(prompt); setFeedback("Prompt copied."); }
    catch { setFeedback("Select and copy the prompt text."); }
  }

  async function preview() {
    if (busy.current || !ready) return;
    busy.current = true;
    setWorking(true);
    edit();
    const input: DecisionInput = { question: question.trim(), chosen: chosen.trim(), rationale: rationale.trim(), alternatives: [...alternatives], evidence: [...evidence] };
    try {
      const result = await prepare({ decision: input, revision });
      if (result.ok) setPrepared({ result, input });
      else setNotice({ text: `${proposalFailure(result.code, "Proposing a decision")}${result.message ? ` ${sanitizeText(result.message, CAPS.prose)}` : ""}`, error: true });
    } catch {
      setNotice({ text: proposalFailure("unavailable", ""), error: true });
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  async function draft() {
    if (busy.current || !prepared?.result.draft) return;
    busy.current = true;
    setWorking(true);
    try {
      const result = await createDraft({ decision: prepared.input, revision, digest: prepared.result.draft.digest });
      setNotice(result.ok
        ? { text: `Draft pull request #${result.number} created. Review it in GitHub. The decision stays proposed until you record it yourself. ${followNote(result.remembered)}`, error: !result.remembered }
        : { text: draftFailure(result.code), error: true });
    } catch {
      setNotice({ text: draftFailure("failed"), error: true });
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  async function copy(text: string) {
    try {
      await copyText(text);
      setNotice({ text: "Git patch copied.", error: false });
    } catch {
      setNotice({ text: "Copying is unavailable here. Select the patch text instead.", error: true });
    }
  }

  const codes = source?.prompt ? codesNote("This prompt", source.prompt) : null;
  const warningFor = (evidenceRef: string) => {
    const warning = evidenceWarning(discover, evidenceRef);
    return warning === null ? null : <Text style={styles.text.warning}>{warning}</Text>;
  };
  const field = (label: string, value: string, set: (v: string) => void, multiline = false) => (
    <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={styles.text.muted.color} maxLength={TEXT_LIMIT} multiline={multiline}
      value={value} editable={!working} onChangeText={(v) => { edit(); set(v); }} style={[styles.reviewInput, styles.text.body]} />
  );

  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Propose a decision</Text>
      <Text style={styles.text.body}>This makes a patch that adds a proposed decision to the repo. It does not decide anything. You review and merge it, then set approved or rejected yourself.</Text>
      <Text style={styles.text.muted}>Back it with findings from research you have reviewed.</Text>
      {!open ? (
        <View style={styles.stack}>
          {planningFeatures.length && !discover.decisionLinksComplete ? (
            <Text style={styles.text.warning}>Discover cannot show all decision links. Check the feature’s decisions before writing a new one.</Text>
          ) : null}
          {agents && features.length ? (
            <Text style={styles.text.muted}>{`Draft decision opens a form with a prompt that holds the feature and its reviewed findings. Send to session then names the session labelled etat-major-research=${project}. Nothing is sent until you tap Send prompt.`}</Text>
          ) : null}
          {features.map(feature => (
            <View key={feature.linkId} style={styles.tight}>
              <Text style={styles.text.strong}>{`Draft for: ${feature.title} (${feature.id})`}</Text>
              <Button styles={styles} label="Draft decision" accessibilityLabel={`Draft decision for ${feature.title}`} onPress={() => start(feature)} />
            </View>
          ))}
          <Button styles={styles} label="Write manually" onPress={() => start()} />
        </View>
      ) : (
        <View style={styles.stack}>
          <Button styles={styles} label="Close form" disabled={working} onPress={() => { clearSession(); setOpen(false); setSource(null); setAnswer(""); }} />
          {source?.more ? <Text style={styles.text.muted}>{`Only the first ${DECISION_LIST_LIMIT} reviewed findings are included.`}</Text> : null}
          {source?.findings.some(f => f.review_note) ? (
            <View accessibilityRole="alert" style={styles.cardWarning}>
              <Text style={styles.text.warningStrong}>Some of these findings may not be covered by their review.</Text>
              <Text style={styles.text.body}>Their research record changed after its review, or that could not be verified. They are marked under Evidence. Open the record under Research below to check it before you use them.</Text>
            </View>
          ) : null}
          {source && source.findings.length > 0 && !source.prompt ? (
            <Text style={styles.text.warning}>The prompt exceeds the sending limit. Fill in the decision below.</Text>
          ) : null}
          {source?.prompt ? (
            <View style={styles.tight}>
              <Text style={styles.text.strong}>Draft the recommendation</Text>
              <TextInput placeholderTextColor={styles.text.muted.color} accessibilityLabel="Decision prompt" editable={false} multiline value={source.prompt} style={styles.text.brief} />
              {codes ? <Text accessibilityRole="alert" style={styles.text.warningStrong}>{codes}</Text> : null}
              {leftSend ? <Text accessibilityRole="alert" style={styles.text.warning}>An earlier prompt may still arrive. Check the session before sending again.</Text> : null}
              {agents && !pending && !target ? (
                <>
                  <Text style={styles.text.muted}>{`Send to session finds the session labelled etat-major-research=${project} and shows it here. It sends nothing.`}</Text>
                  <Button styles={styles} label={looking ? "Looking for session" : "Send to session"} disabled={looking || working} onPress={() => void lookup()} />
                </>
              ) : null}
              {agents && !pending && target ? (
                <>
                  <Text accessibilityLiveRegion="polite" style={styles.text.body}>{`Target: ${target.title ? `${target.title} (${target.agentId})` : target.agentId}. Send prompt sends exactly the text above. Your own login in that session runs it. The message waits for any running turn to end.`}</Text>
                  <View style={styles.row}>
                    <Button styles={styles} label={sending ? "Sending prompt" : "Send prompt"} disabled={sending || working} onPress={() => void sendPrompt(source, target)} />
                    <Button styles={styles} label="Cancel" disabled={sending} onPress={clearSession} />
                  </View>
                </>
              ) : null}
              {sessionNote ? <Text accessibilityLiveRegion="polite" style={styles.text.body}>{sessionNote}</Text> : null}
              {pending ? <Button styles={styles} label="Check for the answer" disabled={working} onPress={() => void checkAnswer(pending)} /> : null}
              <Button styles={styles} label="Copy prompt" onPress={() => void copyPrompt(source.prompt!)} />

              <Text style={styles.text.strong}>Paste the answer</Text>
              <TextInput placeholderTextColor={styles.text.muted.color} accessibilityLabel="Paste the answer" maxLength={ANSWER_LIMIT + 1} multiline autoCorrect={false} autoCapitalize="none"
                editable={!working} value={answer} onChangeText={v => { setAnswer(v); setFeedback(""); }} style={[styles.reviewInput, styles.text.body]} />
              <Button styles={styles} label="Fill from answer" disabled={working || !answer} onPress={applyAnswer} />
              {feedback ? <Text accessibilityRole="alert" style={styles.text.body}>{feedback}</Text> : null}
            </View>
          ) : null}
          {ai ? <Text style={styles.text.warningStrong}>AI draft, not reviewed</Text> : null}
          {field("Question", question, setQuestion)}
          {field("Chosen option", chosen, setChosen)}
          {field("Rationale", rationale, setRationale, true)}
          <Text style={styles.text.strong}>Alternatives not taken</Text>
          {alternatives.map((a, i) => (
            <View key={i} style={styles.row}>
              <Text style={styles.text.body}>{`${a.option}: ${a.why_not}`}</Text>
              <Button styles={styles} label={`Remove alternative ${i + 1}`} disabled={working} onPress={() => { edit(); setAlternatives(alternatives.filter((_, at) => at !== i)); }} />
            </View>
          ))}
          {field("Alternative option", option, setOption)}
          {field("Why not", whyNot, setWhyNot)}
          <Button styles={styles} label="Add alternative" disabled={working || !altOk}
            onPress={() => { if (!altOk) return; edit(); setAlternatives([...alternatives, { option: option.trim(), why_not: whyNot.trim() }]); setOption(""); setWhyNot(""); }} />
          <Text style={styles.text.strong}>Evidence</Text>
          {source ? source.findings.length === 0 ? (
            <Text style={styles.text.warning}>No reviewed findings are linked to this feature. Review research first, then refresh Discover to preview a patch.</Text>
          ) : source.findings.map(({ ref, claim }) => {
            const included = evidence.includes(ref);
            return (
              <View key={ref} style={styles.tight}>
                <Text style={styles.text.body}>{`${ref} · ${claim}`}</Text>
                {warningFor(ref)}
                <Button styles={styles} label={`${included ? "Remove" : "Add"} evidence ${ref}`} disabled={working}
                  onPress={() => { edit(); setEvidence(included ? evidence.filter(e => e !== ref) : [...evidence, ref]); }} />
              </View>
            );
          }) : (
            <>
              {evidence.map((e) => (
                <View key={e} style={styles.tight}>
                  <View style={styles.row}>
                    <Text style={styles.text.body}>{e}</Text>
                    <Button styles={styles} label={`Remove evidence ${e}`} disabled={working} onPress={() => { edit(); setEvidence(evidence.filter((x) => x !== e)); }} />
                  </View>
                  {warningFor(e)}
                </View>
              ))}
              <TextInput accessibilityLabel="Research reference, for example research:0007#f1" placeholder="research:0007#f1" placeholderTextColor={styles.text.muted.color} maxLength={32}
                autoCapitalize="none" autoCorrect={false} value={ref} editable={!working} onChangeText={setRef} style={[styles.reviewInput, styles.text.body]} />
              <Button styles={styles} label="Add evidence" disabled={working || !refOk} onPress={() => { if (!refOk) return; edit(); setEvidence([...evidence, refValue]); setRef(""); }} />
            </>
          )}
          <Button styles={styles} label={working && !checking && !prepared ? "Preparing Git patch" : "Preview patch"} disabled={working || !ready} onPress={() => void preview()} />
          {prepared ? (
            <ProposalPreview styles={styles} patch={prepared.result.patch} busy={working} canCopy={typeof copyText === "function"} notice={notice}
              repository={prepared.result.draft?.repository}
              note={source?.featureId
                ? `Link the proposed decision to feature ${source.featureId} in Git during review. To record the outcome, set its status and add who decided and when.`
                : "Apply this patch on a branch and open a pull request for review. The decision is proposed: to record it, you set its status and add who decided and when."}
              onCopy={() => void copy(prepared.result.patch)} onDraft={() => void draft()} />
          ) : notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
        </View>
      )}
    </View>
  );
}
