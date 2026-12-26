import { usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { adviceCreateDraft, advicePrepare, advicePrompt, type Advice, type AdviceAnswer, type AdviceRound, type Recommendation } from "../shared/advice-contract.ts";
import { TEXT_LIMIT } from "../shared/discover-proposal-contract.ts";
import { REVIEWER_LIMIT } from "../shared/review-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { codesNote } from "../shared/unseen.ts";
import { adviceCandidates, decisionFor, parseAdvice } from "./advice-model.ts";
import { AdvicePage } from "./AdvicePage.tsx";
import { adviceKey, adviceRun, closeAdvice, getAdvice, startAdvice, subscribeAdvice, type AdviceRun } from "./advice-store.ts";
import { Button } from "./controls.tsx";
import type { DiscoverVm } from "./discover-view-model.ts";
import { followNote } from "./NextSteps.tsx";
import { usePlanningFeatures } from "./planning-features.ts";
import { draftFailure, proposalFailure } from "./ProposalPreview.tsx";
import { findDecisionTarget, sendAdvicePrompt } from "./research-send.ts";
import { clientSettings } from "./settings-def.ts";
import type { Styles } from "./styles.ts";
import type { FeatureRow } from "./view-model.ts";

type Props = { styles: Styles; revision: string; project: string; discover: DiscoverVm; hostId: string };
type Failed = { readonly code: Parameters<typeof proposalFailure>[0]; readonly message?: string | undefined };

function failureText({ code, message }: Failed): string {
  if (code === "exporter-too-old") return "Advice needs an État-major newer than 0.9.0. Update État-major to use this. Everything else works as it is.";
  if (code === "stale") return "The feature or its research changed since this advice was asked for. Start again.";
  return `${proposalFailure(code, "Advice")}${message ? ` ${sanitizeText(message, CAPS.prose)}` : ""}`;
}

/** Recommends, argues against itself and shows one page to answer. Each prompt is shown first and sent by its own tap. */
export function AdviceCard({ styles, revision, project, discover, hostId }: Props) {
  const { agents } = usePaseo();
  const settings = useSettings(clientSettings);
  const values = settings.status === "ready" ? settings.values : {};
  const ask = useRpc(advicePrompt);
  const prepare = useRpc(advicePrepare);
  const createDraft = useRpc(adviceCreateDraft);
  const features = usePlanningFeatures(project).filter((f) => f.linkId?.startsWith(`${project}/`));
  const candidates = adviceCandidates(features, discover);
  const keyOf = (feature: string) => adviceKey(hostId, values.workspace ?? "", project, feature);
  const [, redraw] = useState(0);
  useEffect(() => subscribeAdvice(() => redraw((n: number) => n + 1)), []);
  const [name, setName] = useState("");
  const [remark, setRemark] = useState("");
  const [pasted, setPasted] = useState<string | null>(null);

  const open = features.find((f) => getAdvice(keyOf(f.linkId!)) !== null);
  const key = open ? keyOf(open.linkId!) : "";
  const state = open ? getAdvice(key) : null;

  // Prepares one prompt and names the session it would go to. It sends nothing.
  async function load(run: AdviceRun, feature: string, round?: AdviceRound) {
    run.update({ busy: "Preparing the prompt…", note: null, prompt: null, target: null, pending: null });
    try {
      const [result, found] = await Promise.all([
        ask({ feature, revision, ...(round ? { round } : {}) }),
        findDecisionTarget(agents, project).catch(() => ({ ok: false, error: "Could not look for the research session." }) as const),
      ]);
      if (!result.ok) { run.update({ busy: null, note: failureText(result) }); return; }
      const { ok: _ok, ...prompt } = result;
      run.update({ busy: null, prompt, target: found.ok ? found.target : null, note: found.ok ? null : found.error });
    } catch {
      run.update({ busy: null, note: failureText({ code: "unavailable" }) });
    }
  }

  // An answer to round 1 leads to the prompt that argues against it. That prompt also waits for a tap.
  async function accept(run: AdviceRun, feature: string, answer: Recommendation | Advice) {
    const { prompt } = run.state();
    if (!prompt) return;
    setPasted(null);
    if (prompt.round === 1) {
      run.update({ first: answer, pending: null });
      await load(run, feature, { base: prompt.base, answer });
      return;
    }
    run.update({ final: answer as Advice, base: prompt.base, repository: prompt.repository ?? null, opened: [], prompt: null, target: null, pending: null, busy: null, note: null });
  }

  async function send(run: AdviceRun) {
    const { prompt, target, busy, pending } = run.state();
    if (!prompt || !target || busy || pending) return;
    run.update({ busy: "Sending the prompt…", note: null });
    try {
      const sent = await sendAdvicePrompt(agents, project, prompt, target, run.active);
      run.update(sent.ok ? { busy: null, pending: sent, note: "Sent. Come back when the session has finished. You can leave this screen meanwhile." } : { busy: null, target: null, note: sent.error });
    } catch {
      run.update({ busy: null, target: null, note: "Could not confirm delivery. Check the session before you send again." });
    }
  }

  async function check(run: AdviceRun, feature: string) {
    const { pending, busy } = run.state();
    if (!pending || busy) return;
    run.update({ busy: "Checking for the answer…", note: null });
    try {
      const result = await pending.check();
      if (!result.ok) { run.update({ busy: null, note: result.error }); return; }
      await accept(run, feature, result.value);
    } catch {
      run.update({ busy: null, note: "Could not check for the answer. Try again or paste it." });
    }
  }

  async function decide(run: AdviceRun, feature: string, answer: AdviceAnswer) {
    const { final, base, opened, busy } = run.state();
    const who = values.decider || name.trim();
    if (!final || busy || !who) return;
    run.update({ busy: "Recording your answer…", note: null });
    const decision = decisionFor({ feature, base, advice: final, answer, name: who, now: new Date(), opened, note: remark });
    try {
      const result = await prepare({ decision, revision });
      if (!result.ok) { run.update({ busy: null, note: failureText(result) }); return; }
      const finish = (text: string, error: boolean, published: boolean) => run.update({ busy: null, done: { patch: result.patch, notice: { text, error }, published } });
      if (!result.draft) {
        finish("Draft pull requests are not set up on this host. Copy the patch and apply it to record your decision.", false, false);
      } else {
        const draft = await createDraft({ decision, revision, digest: result.draft.digest }).catch(() => ({ ok: false, code: "failed" }) as const);
        if (!draft.ok) { finish(`${draftFailure(draft.code)} Your decision is not recorded yet.`, true, false); return; }
        finish(`Draft pull request #${draft.number} created in ${result.draft.repository}. Your decision counts when you merge it. ${followNote(draft.remembered)}`, !draft.remembered, true);
      }
      // Saved last, because a saved setting reloads this screen.
      if (!values.decider && settings.status === "ready") await settings.save({ ...settings.values, decider: who }, settings.revision);
    } catch {
      run.update({ busy: null, note: failureText({ code: "unavailable" }) });
    }
  }

  async function copy(run: AdviceRun, text: string) {
    try { await copyText(text); run.update({ note: "Copied." }); }
    catch { run.update({ note: "Copying is unavailable here. Select the text instead." }); }
  }

  function begin(feature: FeatureRow) {
    setRemark("");
    setPasted(null);
    void load(startAdvice(keyOf(feature.linkId!)), feature.linkId!);
  }

  const intro = (
    <>
      <Text style={styles.text.heading}>Get a recommendation</Text>
      <Text style={styles.text.body}>Your research session recommends what to do, argues against itself, and proposes a way ahead. You answer with one tap.</Text>
    </>
  );
  if (!open || !state) {
    return (
      <View style={styles.card}>
        {intro}
        {candidates.length === 0 ? <Text style={styles.text.muted}>{!discover.decisionLinksComplete ? "Discover cannot show all decision links, so it cannot tell which features are undecided."
          : features.length === 0 ? "Open Planning once to load the features." : "No proposed feature is waiting for a decision."}</Text> : null}
        {candidates.map((f) => (
          <View key={f.linkId} style={styles.tight}>
            <Text style={styles.text.strong}>{`${f.title} (${f.id})`}</Text>
            <Button styles={styles} label="Get a recommendation" accessibilityLabel={`Get a recommendation for ${f.title}`} onPress={() => begin(f)} />
          </View>
        ))}
      </View>
    );
  }

  const run = adviceRun(key)!;
  const feature = open.linkId!;
  const { prompt, target, pending, first, final, busy, note, done } = state;
  const codes = prompt ? codesNote("This prompt", prompt.prompt) : null;
  const applyPasted = () => {
    if (!prompt || pasted === null || busy) return;
    const parsed = parseAdvice(pasted, prompt);
    if (parsed.ok) void accept(run, feature, parsed.value);
    else run.update({ note: parsed.error });
  };

  return (
    <View style={styles.card}>
      {intro}
      <Text style={styles.text.strong}>{`${open.title} (${open.id})`}</Text>
      <Button styles={styles} label={done?.published ? "Done" : "Stop and close"} onPress={() => { closeAdvice(key); setRemark(""); setPasted(null); }} />
      {prompt ? (
        <View style={styles.stack}>
          <Text style={styles.text.strong}>{prompt.round === 1 ? "Step 1 of 2: ask for a recommendation" : final ? "Ask for a revised version" : "Step 2 of 2: argue against it"}</Text>
          {first && prompt.round === 2 && !final ? <Text style={styles.text.body}>The first recommendation is in. The same session now attacks it before you see the result.</Text> : null}
          {!pending ? (
            <>
              <TextInput accessibilityLabel="Advice prompt" editable={false} multiline value={prompt.prompt} placeholderTextColor={styles.text.muted.color} style={styles.text.brief} />
              {codes ? <Text accessibilityRole="alert" style={styles.text.warningStrong}>{codes}</Text> : null}
              {target ? (
                <>
                  <Text style={styles.text.body}>{`Goes to: ${target.title ? `${target.title} (${target.agentId})` : target.agentId}. It runs on your own login, after any running turn.`}</Text>
                  <Button styles={styles} label="Send prompt" disabled={busy !== null} onPress={() => void send(run)} />
                </>
              ) : <Button styles={styles} label="Look for the session again" disabled={busy !== null}
                  onPress={() => void findDecisionTarget(agents, project).then((f) => run.update(f.ok ? { target: f.target, note: null } : { note: f.error })).catch(() => run.update({ note: "Could not look for the research session." }))} />}
            </>
          ) : <Button styles={styles} label="Check for the answer" disabled={busy !== null} onPress={() => void check(run, feature)} />}
          {pasted === null ? (
            <View style={styles.row}>
              <Button styles={styles} label="Copy prompt" onPress={() => void copy(run, prompt.prompt)} />
              <Button styles={styles} label="Paste an answer" disabled={busy !== null} onPress={() => setPasted("")} />
            </View>
          ) : (
            <>
              <TextInput accessibilityLabel="Paste the answer" placeholder="Paste the answer" placeholderTextColor={styles.text.muted.color} multiline autoCorrect={false} autoCapitalize="none"
                value={pasted} onChangeText={setPasted} style={[styles.reviewInput, styles.text.body]} />
              <Button styles={styles} label="Use this answer" disabled={busy !== null || !pasted.trim()} onPress={applyPasted} />
            </>
          )}
        </View>
      ) : null}
      {busy ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{busy}</Text> : null}
      {note ? <Text accessibilityRole="alert" style={styles.text.warning}>{note}</Text> : null}
      {!prompt && !busy && !final ? <Button styles={styles} label="Start again" onPress={() => begin(open)} /> : null}
      {final && !prompt ? (
        <AdvicePage styles={styles} advice={final} discover={discover} state={state} project={project} savedName={values.decider ?? ""} name={name} onName={setName}
          remark={remark} onRemark={setRemark} nameLimit={REVIEWER_LIMIT} remarkLimit={TEXT_LIMIT}
          onConfirm={(ref) => run.update({ opened: state.opened.includes(ref) ? state.opened.filter((r) => r !== ref) : [...state.opened, ref] })}
          onAnswer={(answer) => void decide(run, feature, answer)}
          onRevise={() => { const said = remark.replace(/\s+/g, " ").trim(); if (said) void load(run, feature, { base: state.base, answer: final, note: said }).then(() => { if (run.state().prompt) setRemark(""); }); }}
          onCopy={(text) => void copy(run, text)} />
      ) : null}
    </View>
  );
}
