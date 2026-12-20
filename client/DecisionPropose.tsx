import { useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { DECISION_LIST_LIMIT, EvidenceRef, TEXT_LIMIT, decisionCreateDraft, decisionPrepare, type DecisionInput, type ProposalPatchResult } from "../shared/discover-proposal-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { Button } from "./controls.tsx";
import { ProposalPreview, draftFailure, proposalFailure, type Notice } from "./ProposalPreview.tsx";
import { BriefSend } from "./BriefSend.tsx";
import { ANSWER_LIMIT, draftChoices, featureDraft, parseAnswer } from "./decision-draft.ts";
import type { DiscoverVm } from "./discover-view-model.ts";
import type { SendTarget } from "./ProjectResearchBrief.tsx";
import type { Styles } from "./styles.ts";
import { usePlanningFeatures } from "./planning-features.ts";
import type { FeatureRow } from "./view-model.ts";

type Prepared = Extract<ProposalPatchResult, { ok: true }>;
type Alternative = { readonly option: string; readonly why_not: string };

interface Props {
  styles: Styles;
  revision: string;
  discover?: DiscoverVm;
  send?: SendTarget | null;
}

export function DecisionPropose({ styles, revision, discover, send }: Props) {
  const features = usePlanningFeatures();
  const [selected, select] = useState<FeatureRow | "manual" | null>(null);
  const choices = discover ? draftChoices(features, discover) : [];
  const feature = selected && selected !== "manual" ? choices.find(f => f === selected) ?? choices.find(f => f.linkId && f.linkId === selected.linkId) : null;
  const seed = feature && discover ? featureDraft(feature, discover) : null;
  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Propose a decision</Text>
      <Text style={styles.text.muted}>This makes a patch that adds a proposed decision to the repo. It does not decide anything. You review and merge it, then set approved or rejected yourself.</Text>
      <Text style={styles.text.muted}>Back it with findings from research you have reviewed.</Text>
      {seed || selected === "manual" ? (
        <DecisionForm key={seed ? JSON.stringify([seed.question, seed.offered.map(f => f.ref)]) : "manual"} styles={styles} revision={revision}
          seed={seed} send={send} close={() => select(null)} />
      ) : (
        <View style={styles.stack}>
          {choices.map((f, i) => (
            <View key={i} style={styles.tight}>
              <Text style={styles.text.strong}>{`Draft for: ${f.title} (${f.id})`}</Text>
              <Button styles={styles} label="Draft decision" accessibilityLabel={`Draft decision for ${f.title}`} onPress={() => select(f)} />
            </View>
          ))}
          <Button styles={styles} label="Write my own decision" onPress={() => select("manual")} />
        </View>
      )}
    </View>
  );
}

function DecisionForm({ styles, revision, seed, send, close }: Props & {
  seed: ReturnType<typeof featureDraft> | null;
  close: () => void;
}) {
  const prepare = useRpc(decisionPrepare);
  const createDraft = useRpc(decisionCreateDraft);
  const busy = useRef(false);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState("");
  const [ai, setAi] = useState(false);
  const [question, setQuestion] = useState(seed?.question ?? "");
  const [chosen, setChosen] = useState("");
  const [rationale, setRationale] = useState("");
  const [alternatives, setAlternatives] = useState<readonly Alternative[]>([]);
  const [option, setOption] = useState("");
  const [whyNot, setWhyNot] = useState("");
  const [evidence, setEvidence] = useState<readonly string[]>(seed?.offered.map(f => f.ref) ?? []);
  const [ref, setRef] = useState("");
  const [prepared, setPrepared] = useState<{ readonly result: Prepared; readonly input: DecisionInput } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState(false);

  const edit = () => { setPrepared(null); setNotice(null); };
  const ready = question.trim() !== "" && chosen.trim() !== "" && rationale.trim() !== "" && alternatives.length > 0 && evidence.length > 0;
  const refValue = ref.trim();
  const refOk = EvidenceRef.safeParse(refValue).success && !evidence.includes(refValue) && evidence.length < DECISION_LIST_LIMIT;
  const altOk = option.trim() !== "" && whyNot.trim() !== "" && alternatives.length < DECISION_LIST_LIMIT;

  function fill() {
    if (working || !seed?.prompt) return;
    const parsed = parseAnswer(answer, seed.offered.map(f => f.ref));
    if ("error" in parsed) { setFeedback(parsed.error); return; }
    edit();
    setQuestion(parsed.value.question);
    setChosen(parsed.value.chosen);
    setRationale(parsed.value.rationale);
    setAlternatives(parsed.value.alternatives);
    setEvidence(parsed.value.evidence);
    setOption("");
    setWhyNot("");
    setFeedback("");
    setAnswer("");
    setAi(true);
  }

  async function copyPrompt() {
    if (!seed?.prompt) return;
    try { await copyText(seed.prompt); setFeedback("Prompt copied."); }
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
        ? { text: `Draft pull request #${result.number} created. Review it in GitHub. The decision stays proposed until you record it yourself.`, error: false }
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

  const field = (label: string, value: string, set: (v: string) => void, multiline = false) => (
    <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={styles.text.muted.color} maxLength={TEXT_LIMIT} multiline={multiline}
      value={value} editable={!working} onChangeText={(v) => { edit(); set(v); }} style={[styles.reviewInput, styles.text.body]} />
  );

  return (
    <View style={styles.stack}>
      <Button styles={styles} label="Discard draft" disabled={working} onPress={close} />
      {seed && (seed.offered.length === 0 ? (
        <Text style={styles.text.warning}>Preview patch needs a reviewed finding linked to this feature. Review the research first, then refresh Discover.</Text>
      ) : (
        <View style={styles.tight}>
          <Text style={styles.text.strong}>Draft the recommendation</Text>
          {seed.more && <Text style={styles.text.muted}>Only the first {DECISION_LIST_LIMIT} findings are included.</Text>}
          {seed.prompt ? (
            <>
              <Text style={styles.text.muted}>Check this brief, then copy it into an AI session. Paste the JSON answer below.</Text>
              <TextInput accessibilityLabel="Decision prompt" placeholderTextColor={styles.text.muted.color} editable={false} multiline value={seed.prompt} style={styles.text.brief} />
              <Button styles={styles} label="Copy prompt" onPress={() => void copyPrompt()} />
              {send?.project && <BriefSend key={`${send.hostId}/${send.project}`} decision styles={styles} {...send} text={seed.prompt} copy={copyText} />}
              <TextInput accessibilityLabel="Paste the answer" placeholder="Paste the answer" placeholderTextColor={styles.text.muted.color} multiline value={answer}
                autoCorrect={false} autoCapitalize="none" maxLength={ANSWER_LIMIT + 1} editable={!working}
                onChangeText={v => { setAnswer(v); setFeedback(""); }} style={[styles.reviewInput, styles.text.body]} />
              <Button styles={styles} label="Fill from answer" disabled={working || !answer.trim()} onPress={fill} />
              {feedback ? <Text accessibilityLiveRegion="polite" style={styles.text.body}>{feedback}</Text> : null}
            </>
          ) : <Text style={styles.text.warning}>The brief is too long. Write the decision below.</Text>}
        </View>
      ))}
      {ai && <Text style={styles.text.warningStrong}>AI draft, not reviewed</Text>}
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
      {seed ? seed.offered.map(f => (
        <View key={f.ref} style={styles.tight}>
          <Text style={styles.text.body}>{`${f.ref}: ${f.claim}`}</Text>
          {evidence.includes(f.ref) ? (
            <Button styles={styles} label={`Remove evidence ${f.ref}`} disabled={working}
              onPress={() => { edit(); setEvidence(evidence.filter(e => e !== f.ref)); }} />
          ) : (
            <Button styles={styles} label={`Add evidence ${f.ref}`} disabled={working}
              onPress={() => { edit(); setEvidence([...evidence, f.ref]); }} />
          )}
        </View>
      )) : <>
        {evidence.map((e) => (
          <View key={e} style={styles.row}>
            <Text style={styles.text.body}>{e}</Text>
            <Button styles={styles} label={`Remove evidence ${e}`} disabled={working} onPress={() => { edit(); setEvidence(evidence.filter((x) => x !== e)); }} />
          </View>
        ))}
        <TextInput accessibilityLabel="Research reference, for example research:0007#f1" placeholder="research:0007#f1" placeholderTextColor={styles.text.muted.color} maxLength={32}
          autoCapitalize="none" autoCorrect={false} value={ref} editable={!working} onChangeText={setRef} style={[styles.reviewInput, styles.text.body]} />
        <Button styles={styles} label="Add evidence" disabled={working || !refOk} onPress={() => { if (!refOk) return; edit(); setEvidence([...evidence, refValue]); setRef(""); }} />
      </>}
      <Button styles={styles} label={working && !prepared ? "Preparing Git patch" : "Preview patch"} disabled={working || !ready} onPress={() => void preview()} />
      {prepared ? (
        <ProposalPreview styles={styles} patch={prepared.result.patch} busy={working} canCopy={typeof copyText === "function"} notice={notice}
          repository={prepared.result.draft?.repository}
          note="Apply this patch on a branch and open a pull request for review. The decision is proposed: to record it, you set its status and add who decided and when."
          onCopy={() => void copy(prepared.result.patch)} onDraft={() => void draft()} />
      ) : notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
    </View>
  );
}
