import { Text, TextInput, View } from "react-native";
import type { Advice, AdviceAnswer } from "../shared/advice-contract.ts";
import { HEADLINE, choices, needsSource, sourceRows } from "./advice-model.ts";
import type { AdviceState } from "./advice-store.ts";
import { Button } from "./controls.tsx";
import { DRAFTS_OFF } from "./PatchOnlyNote.tsx";
import type { Styles } from "./styles.ts";

// The one page: what is recommended, the case against it, the way ahead, the sources, and three buttons. It sends nothing itself.
export function AdvicePage({ styles, advice, state, project, savedName, name, onName, remark, onRemark, nameLimit, remarkLimit, onConfirm, onAnswer, onRevise, onCopy }: {
  styles: Styles; advice: Advice; state: AdviceState; project: string; savedName: string; name: string; onName: (v: string) => void;
  remark: string; onRemark: (v: string) => void; nameLimit: number; remarkLimit: number; onConfirm: (ref: string) => void;
  onAnswer: (answer: AdviceAnswer) => void; onRevise: () => void; onCopy: (text: string) => void;
}) {
  const { opened, busy, done, repository } = state;
  const who = savedName || name.trim();
  const blocked = needsSource(advice, opened);
  const rows = sourceRows(advice, state.findings, opened);
  const buttons = choices(advice);
  const remarked = remark.trim() !== "";
  return (
    <View style={styles.loose}>
      <Text style={styles.text.warningStrong}>AI advice. No person has reviewed it.</Text>
      <View style={styles.tight}>
        <Text style={styles.text.heading}>{`Recommendation: ${HEADLINE[advice.recommendation]}`}</Text>
        <Text style={styles.text.strong}>{advice.chosen}</Text>
        <Text style={styles.text.body}>{advice.rationale}</Text>
      </View>
      <View style={styles.tight}>
        <Text style={styles.text.heading}>Case against</Text>
        {advice.against.map((line, i) => <Text key={i} style={styles.text.body}>{`• ${line}`}</Text>)}
      </View>
      <View style={styles.tight}>
        <Text style={styles.text.heading}>Way ahead</Text>
        <Text style={styles.text.body}>{`Changed after the argument: ${advice.changed}`}</Text>
        <Text style={styles.text.body}>{`Would change this advice: ${advice.would_change}`}</Text>
        {advice.alternatives.map((a, i) => <Text key={i} style={styles.text.muted}>{`Not taken: ${a.option}. ${a.why_not}`}</Text>)}
      </View>
      <View style={styles.stack}>
        <Text style={styles.text.heading}>Sources</Text>
        {rows.length === 0 ? <Text style={styles.text.warning}>This feature cites no research.</Text> : null}
        {rows.map((r) => (
          <View key={r.ref} style={styles.card}>
            <Text style={styles.text.body}>{r.claim}</Text>
            <Text style={r.confirmed ? styles.text.success : styles.text.strong}>{r.text}</Text>
            {r.quote ? <Text style={styles.text.muted}>{`“${r.quote}”`}</Text> : null}
            {r.url ? <Text selectable style={styles.text.muted}>{r.url}</Text> : null}
            {r.canConfirm && !done ? <Button styles={styles} label={r.confirmed ? "Undo" : "I opened it and it supports this"} disabled={busy !== null}
              accessibilityLabel={`${r.confirmed ? "Undo for" : "I opened it and it supports this:"} ${r.ref}`} onPress={() => onConfirm(r.ref)} /> : null}
          </View>
        ))}
      </View>
      {done ? (
        <View style={styles.stack}>
          <Text accessibilityRole="alert" style={done.notice.error ? styles.text.warning : styles.text.success}>{done.notice.text}</Text>
          {done.published ? null : <Button styles={styles} label="Copy Git patch" onPress={() => onCopy(done.patch)} />}
          <Text selectable style={styles.text.patch}>{done.patch.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => ("\r\n\t".includes(c) ? c : "�"))}</Text>
        </View>
      ) : (
        <View style={styles.stack}>
          <Text style={styles.text.heading}>Your answer</Text>
          {savedName ? null : (
            <>
              <Text style={styles.text.body}>Your name goes on the decision. You are asked once.</Text>
              <TextInput accessibilityLabel="Your name" placeholder="Your name" placeholderTextColor={styles.text.muted.color} maxLength={nameLimit} value={name} onChangeText={onName} style={[styles.reviewInput, styles.text.body]} />
            </>
          )}
          <TextInput accessibilityLabel="What would you change?" placeholder="What would you change? (optional)" placeholderTextColor={styles.text.muted.color} maxLength={remarkLimit} multiline
            value={remark} onChangeText={onRemark} style={[styles.reviewInput, styles.text.body]} />
          {remarked ? (
            <>
              <Text style={styles.text.body}>Get a revised version with this remark. It is also recorded as your reason if you overrule the advice. To agree with the advice as it is, clear the text.</Text>
              <Button styles={styles} label="Get a revised version" disabled={busy !== null} onPress={onRevise} />
            </>
          ) : null}
          {blocked ? <Text style={styles.text.warning}>{rows.some((r) => r.canConfirm) ? "Agree is off: no source that backs this has been opened. Open one above and confirm it, or choose another answer." : "Agree is off: no source backs this. Choose another answer, or say what you would change."}</Text> : null}
          <Text style={styles.text.muted}>{`${buttons.map((b) => `${b.label} records “${b.records}”`).join(". ")}, with ${who ? `the name ${who}` : "your name"} and today's date.`}</Text>
          {repository ? (
            <>
              <Text style={styles.text.strong}>{`Your answer opens a draft pull request in ${repository}.`}</Text>
              <Text style={styles.text.body}>{`Settings names that repository for ${project}. Your decision counts when you merge it.`}</Text>
            </>
          ) : (
            <>
              <Text style={styles.text.body}>Your answer makes a patch to copy. It counts when you apply it.</Text>
              <Text style={styles.text.muted}>{DRAFTS_OFF}</Text>
            </>
          )}
          <View style={styles.row}>
            {buttons.map((b) => <Button key={b.answer} styles={styles} label={b.label} disabled={busy !== null || !who || (b.answer === "agree" && (blocked || remarked))} onPress={() => onAnswer(b.answer)} />)}
          </View>
          {state.unpublished ? <Button styles={styles} label="Copy Git patch" onPress={() => onCopy(state.unpublished!)} /> : null}
        </View>
      )}
    </View>
  );
}
