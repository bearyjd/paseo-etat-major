import { useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { DECISION_LIST_LIMIT, EvidenceRef, TEXT_LIMIT, decisionCreateDraft, decisionPrepare, type DecisionInput, type ProposalPatchResult } from "../shared/discover-proposal-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { Button } from "./controls.tsx";
import { ProposalPreview, draftFailure, proposalFailure, type Notice } from "./ProposalPreview.tsx";
import type { Styles } from "./styles.ts";

type Prepared = Extract<ProposalPatchResult, { ok: true }>;
type Alternative = { readonly option: string; readonly why_not: string };

// Proposes a Decision from the person's own fields as a patch for Git review. The patch is always `proposed`: the person
// records the decision themselves where they apply it, and État-major refuses evidence that is not reviewed research.
// Shown and copied only, or published as a draft pull request when that is configured.
export function DecisionPropose({ styles, revision }: { styles: Styles; revision: string }) {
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

  const edit = () => { setPrepared(null); setNotice(null); };
  const ready = question.trim() !== "" && chosen.trim() !== "" && rationale.trim() !== "" && alternatives.length > 0 && evidence.length > 0;
  const refValue = ref.trim();
  const refOk = EvidenceRef.safeParse(refValue).success && !evidence.includes(refValue) && evidence.length < DECISION_LIST_LIMIT;
  const altOk = option.trim() !== "" && whyNot.trim() !== "" && alternatives.length < DECISION_LIST_LIMIT;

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
    <View style={styles.card}>
      <Text style={styles.text.heading}>Decision</Text>
      <Button styles={styles} label={open ? "Hide decision form" : "Propose a decision"} onPress={() => setOpen(!open)} />
      {open ? (
        <View style={styles.stack}>
          <Text style={styles.text.muted}>This prepares a Git patch for a decision that is only proposed. Only reviewed research can back a decision. You record the decision yourself where you apply the patch: the plugin never approves it or writes who decided and when.</Text>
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
          {evidence.map((e) => (
            <View key={e} style={styles.row}>
              <Text style={styles.text.body}>{e}</Text>
              <Button styles={styles} label={`Remove evidence ${e}`} disabled={working} onPress={() => { edit(); setEvidence(evidence.filter((x) => x !== e)); }} />
            </View>
          ))}
          <TextInput accessibilityLabel="Research reference, for example research:0007#f1" placeholder="research:0007#f1" placeholderTextColor={styles.text.muted.color} maxLength={32}
            autoCapitalize="none" autoCorrect={false} value={ref} editable={!working} onChangeText={setRef} style={[styles.reviewInput, styles.text.body]} />
          <Button styles={styles} label="Add evidence" disabled={working || !refOk} onPress={() => { if (!refOk) return; edit(); setEvidence([...evidence, refValue]); setRef(""); }} />
          <Button styles={styles} label={working && !prepared ? "Preparing Git patch" : "Preview patch"} disabled={working || !ready} onPress={() => void preview()} />
          {prepared ? (
            <ProposalPreview styles={styles} patch={prepared.result.patch} busy={working} canCopy={typeof copyText === "function"} notice={notice}
              repository={prepared.result.draft?.repository}
              note="Apply this patch on a branch and open a pull request for review. The decision is proposed: to record it, you set its status and add who decided and when."
              onCopy={() => void copy(prepared.result.patch)} onDraft={() => void draft()} />
          ) : notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}
