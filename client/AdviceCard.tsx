import { usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { adviceCheck, adviceCreateDraft, advicePrepare, advicePrompt, type Advice, type AdviceAnswer, type AdviceRound, type Recommendation } from "../shared/advice-contract.ts";
import { TEXT_LIMIT } from "../shared/discover-proposal-contract.ts";
import { REVIEWER_LIMIT } from "../shared/review-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { codesNote } from "../shared/unseen.ts";
import { adviceCandidates, decisionFor, localDate, parseAdvice } from "./advice-model.ts";
import { AdvicePage } from "./AdvicePage.tsx";
import { adviceKey, adviceRun, closeAdvice, getAdvice, startAdvice, subscribeAdvice, type AdviceRun } from "./advice-store.ts";
import { Button } from "./controls.tsx";
import type { DiscoverVm } from "./discover-view-model.ts";
import { followNote } from "./NextSteps.tsx";
import { usePlanningFeatures } from "./planning-features.ts";
import { proposalFailure } from "./ProposalPreview.tsx";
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

function unpublishedText(code: string, repository: string): string {
  switch (code) {
    case "pr-closed": return `A pull request with this same decision was already closed or merged in ${repository}. Nothing new was published.`;
    case "changed": return "The records or the settings changed, so nothing was published. Answer again.";
    case "base-changed": return `The default branch of ${repository} changed, or it already has a decision with this number. Nothing was published. Merge or close the other decision, sync the workspace, then start again.`;
    case "unavailable": return "Draft pull requests are no longer set up, so nothing was published. Copy the patch instead.";
    default: return `GitHub did not confirm the draft. Look for it in ${repository} before you answer again.`;
  }
}

/** Recommends, argues against itself and shows one page to answer. Each prompt is shown first and sent by its own tap. */
export function AdviceCard({ styles, revision, project, discover, hostId }: Props) {
  const { agents } = usePaseo();
  const settings = useSettings(clientSettings);
  const values = settings.status === "ready" ? settings.values : {};
  const ask = useRpc(advicePrompt);
  const checkAnswer = useRpc(adviceCheck);
  const prepare = useRpc(advicePrepare);
  const createDraft = useRpc(adviceCreateDraft);
  const features = usePlanningFeatures(project).filter((f) => f.linkId?.startsWith(`${project}/`));
  const candidates = adviceCandidates(features, discover);
  const keyOf = (feature: string) => adviceKey(hostId, values.workspace ?? "", project, feature);
  const [, redraw] = useState(0);
  useEffect(() => subscribeAdvice(() => redraw((n: number) => n + 1)), []);
  const [name, setName] = useState("");
  const [pasted, setPasted] = useState<string | null>(null);

  const open = features.find((f) => getAdvice(keyOf(f.linkId!)) !== null);
  const key = open ? keyOf(open.linkId!) : "";
  const state = open ? getAdvice(key) : null;

  // Prepares one prompt and names the session it would go to. It sends nothing. Until the new prompt is there, the screen
  // keeps what it had, so a refused answer can be corrected.
  async function load(run: AdviceRun, feature: string, round?: AdviceRound, explain = failureText): Promise<boolean> {
    run.update({ busy: "Preparing the prompt…", note: null, pending: null });
    try {
      const [result, found] = await Promise.all([
        ask({ feature, revision, ...(round ? { round } : {}) }),
        findDecisionTarget(agents, project).catch(() => ({ ok: false, error: "Could not look for the research session." }) as const),
      ]);
      if (!result.ok) { run.update({ busy: null, note: explain(result) }); return false; }
      const { ok: _ok, ...prompt } = result;
      run.update({ busy: null, prompt, target: found.ok ? found.target : null, note: found.ok ? null : found.error });
      return true;
    } catch {
      run.update({ busy: null, note: explain({ code: "unavailable" }) });
      return false;
    }
  }

  const correct = (result: Failed) => result.code === "stale" ? failureText(result) : `${failureText(result)} ${CORRECT}`;
  const CORRECT = "Send the prompt again, or paste a corrected answer.";

  // An answer to round 1 leads to the prompt that argues against it. That prompt also waits for a tap. État-major checks
  // the final answer before the page shows it, so the page never offers a decision that would be refused.
  async function accept(run: AdviceRun, feature: string, answer: Recommendation | Advice) {
    const { prompt } = run.state();
    if (!prompt) return;
    if (prompt.round === 1) {
      if (await load(run, feature, { base: prompt.base, answer }, correct)) { run.update({ first: answer }); setPasted(null); }
      return;
    }
    run.update({ busy: "Checking the answer…", note: null, pending: null });
    const result = await checkAnswer({ feature, revision, base: prompt.base, answer: answer as Advice }).catch(() => ({ ok: false, code: "unavailable" }) as const);
    if (!result.ok) { run.update({ busy: null, note: correct(result) }); return; }
    setPasted(null);
    run.update({ final: answer as Advice, base: prompt.base, repository: prompt.repository ?? null, findings: prompt.findings, opened: [], remark: "", prompt: null, target: null, busy: null, unpublished: null, note: null });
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
    const { final, base, opened, openedOn, remark, busy, done, prompt, repository } = run.state();
    const who = values.decider || name.trim();
    if (!final || busy || done || prompt || !who) return;
    if (opened.length > 0 && openedOn !== localDate(new Date())) {
      run.update({ opened: [], note: "You confirmed a source on an earlier day, and the decision records today. Confirm it again, then answer." });
      return;
    }
    run.update({ busy: "Recording your answer…", recording: true, unpublished: null, note: null });
    const stop = (note: string, patch: string | null = null) => run.update({ busy: null, recording: false, unpublished: patch, note });
    const decision = decisionFor({ feature, base, advice: final, answer, name: who, now: new Date(), opened, note: remark });
    try {
      const result = await prepare({ decision, revision });
      if (!run.active()) return;
      if (!result.ok) { stop(failureText(result)); return; }
      const finish = (text: string, error: boolean, published: boolean) => run.update({ busy: null, recording: false, done: { patch: result.patch, notice: { text, error }, published } });
      const place = result.draft?.repository ?? null;
      if (place !== repository) {
        // The person agreed to publish where the page said, and nowhere else.
        run.update({ repository: place });
        stop(place ? `The destination is now ${place}. Nothing was published. Check it, then answer again.` : "Draft pull requests are no longer set up. Nothing was published. Answer again to get a patch.");
        return;
      }
      if (!result.draft) {
        finish("Copy the patch and apply it to record your decision.", false, false);
      } else {
        const draft = await createDraft({ decision, revision, digest: result.draft.digest }).catch(() => ({ ok: false, code: "failed" }) as const);
        if (!draft.ok) { stop(unpublishedText(draft.code, result.draft.repository), result.patch); return; }
        finish(`Draft pull request #${draft.number} created in ${result.draft.repository}. Your decision counts when you merge it. ${followNote(draft.remembered)}`, !draft.remembered, true);
      }
      // Saved last, because a saved setting reloads this screen.
      if (!values.decider && settings.status === "ready") await settings.save({ ...settings.values, decider: who }, settings.revision);
    } catch {
      if (!run.state().done) stop(failureText({ code: "unavailable" }));
    }
  }

  function revise(run: AdviceRun, feature: string) {
    const { final, base, remark, busy, done, prompt } = run.state();
    const said = remark.replace(/\s+/g, " ").trim();
    if (!final || busy || done || prompt || !said) return;
    void load(run, feature, { base, answer: final, note: said });
  }

  async function copy(run: AdviceRun, text: string) {
    try { await copyText(text); run.update({ note: "Copied." }); }
    catch { run.update({ note: "Copying is unavailable here. Select the text instead." }); }
  }

  // The advice on the page and the remark stay as they were, also when the session did not answer the revision.
  function back(run: AdviceRun) {
    if (run.state().busy) return;
    setPasted(null);
    run.update({ prompt: null, target: null, pending: null, note: null });
  }

  function confirm(run: AdviceRun, ref: string) {
    const { opened, busy, done } = run.state();
    if (!busy && !done) run.update({ opened: opened.includes(ref) ? opened.filter((r) => r !== ref) : [...opened, ref], openedOn: localDate(new Date()) });
  }

  function begin(feature: FeatureRow) {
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
      <Button styles={styles} label={done?.published ? "Done" : "Stop and close"} disabled={state.recording} onPress={() => { closeAdvice(key); setPasted(null); }} />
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
          ) : (
            <>
              <Button styles={styles} label="Check for the answer" disabled={busy !== null} onPress={() => void check(run, feature)} />
              <Button styles={styles} label="Show the prompt to send it again" disabled={busy !== null} onPress={() => { if (!run.state().busy) run.update({ pending: null, note: null }); }} />
            </>
          )}
          {final ? <Button styles={styles} label="Back to the current advice" disabled={busy !== null} onPress={() => back(run)} /> : null}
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
      {final && !prompt ? (
        <AdvicePage styles={styles} advice={final} state={state} project={project} savedName={values.decider ?? ""} name={name} onName={setName}
          remark={state.remark} onRemark={(remark) => run.update({ remark })} nameLimit={REVIEWER_LIMIT} remarkLimit={TEXT_LIMIT}
          onConfirm={(ref) => confirm(run, ref)}
          onAnswer={(answer) => void decide(run, feature, answer)}
          onRevise={() => revise(run, feature)}
          onCopy={(text) => void copy(run, text)} />
      ) : null}
      {busy ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{busy}</Text> : null}
      {note ? <Text accessibilityRole="alert" style={styles.text.warning}>{note}</Text> : null}
      {!prompt && !busy && !final ? <Button styles={styles} label="Start again" onPress={() => begin(open)} /> : null}
    </View>
  );
}
