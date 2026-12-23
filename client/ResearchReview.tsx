import { useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { REVIEW_EVIDENCE, researchReviewCreateDraft, researchReviewPrepare, type ProposalPatchResult, type ResearchReviewInput } from "../shared/discover-proposal-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { Button } from "./controls.tsx";
import type { ResearchRow } from "./discover-view-model.ts";
import { ProposalPreview, draftFailure, proposalFailure, type Notice } from "./ProposalPreview.tsx";
import { followNote } from "./NextSteps.tsx";
import type { Styles } from "./styles.ts";

type Evidence = (typeof REVIEW_EVIDENCE)[number];
type Prepared = Extract<ProposalPatchResult, { ok: true }>;

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** A real calendar date in YYYY-MM-DD form. */
export function isCalendarDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return month >= 1 && month <= 12 && day >= 1 && day <= (month === 2 && leap ? 29 : MONTH_DAYS[month - 1]!);
}

// Records a person's own check of a research record's sources as a patch for Git review. The reviewer name and the date are
// typed by the person: nothing here fills them in. The patch never sets the record to reviewed; the person does that where
// they apply it. Shown and copied only, or published as a draft pull request when that is configured.
export function ResearchReview({ styles, row, revision }: { styles: Styles; row: ResearchRow; revision: string }) {
  const prepare = useRpc(researchReviewPrepare);
  const createDraft = useRpc(researchReviewCreateDraft);
  const busy = useRef(false);
  const [open, setOpen] = useState(false);
  const [reviewer, setReviewer] = useState("");
  const [on, setOn] = useState("");
  const [picks, setPicks] = useState<Record<string, Evidence>>({});
  const [dates, setDates] = useState<Record<string, string>>({});
  const [prepared, setPrepared] = useState<{ readonly result: Prepared; readonly input: ResearchReviewInput } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState(false);

  if (row.status === "superseded" || row.linkId === null) {
    return <Text style={styles.text.muted}>{row.status === "superseded" ? "A superseded record cannot be reviewed." : "This record's id is not unique in the export, so it cannot be reviewed here. Refresh Discover."}</Text>;
  }
  const research = row.linkId;
  const sourced = row.findings.filter((f) => f.sourceUrl !== null && f.linkId !== null);
  const needsDate = (id: string) => {
    const f = sourced.find((s) => s.id === id);
    return f !== undefined && f.sourceDate === null && picks[id] !== undefined && picks[id] !== "unverified";
  };
  const chosen = sourced.filter((f) => picks[f.id] !== undefined);
  const ready = reviewer.trim() !== "" && isCalendarDate(on) && chosen.length > 0 && chosen.every((f) => !needsDate(f.id) || isCalendarDate(dates[f.id] ?? ""));

  const edit = () => { setPrepared(null); setNotice(null); };
  const build = (): ResearchReviewInput => ({
    research, reviewer: reviewer.trim(), reviewed_on: on,
    findings: chosen.map((f) => ({ id: f.id, evidence: picks[f.id]!, ...(needsDate(f.id) ? { date: dates[f.id]! } : {}) })),
  });
  function pick(id: string, evidence: Evidence) {
    edit();
    setPicks((now) => {
      const next = { ...now };
      if (next[id] === evidence) delete next[id];
      else next[id] = evidence;
      return next;
    });
  }

  async function preview() {
    if (busy.current || !ready) return;
    busy.current = true;
    setWorking(true);
    edit();
    const input = build();
    try {
      const result = await prepare({ review: input, revision });
      if (result.ok) setPrepared({ result, input });
      else setNotice({ text: `${proposalFailure(result.code, "Recording a source review")}${result.message ? ` ${sanitizeText(result.message, CAPS.prose)}` : ""}`, error: true });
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
      const result = await createDraft({ review: prepared.input, revision, digest: prepared.result.draft.digest });
      setNotice(result.ok
        ? { text: `Draft pull request #${result.number} created. Review it in GitHub. The record's status stays unreviewed until you change it yourself. ${followNote(result.remembered)}`, error: !result.remembered }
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

  return (
    <View style={styles.stack}>
      <Button styles={styles} label={open ? "Hide source review" : "Record a source review"} onPress={() => setOpen(!open)} />
      {open ? (
        <View style={styles.card}>
          <Text style={styles.text.muted}>Open every source link yourself first, then record what you found. You type the reviewer name and the date yourself. This prepares a Git patch; it never sets the record to reviewed or changes a source URL. You set the status where you apply the patch.</Text>
          <Text style={styles.text.strong}>Reviewer</Text>
          <TextInput accessibilityLabel="Reviewer name" placeholder="Your name" placeholderTextColor={styles.text.muted.color} maxLength={80}
            value={reviewer} editable={!working} onChangeText={(v) => { edit(); setReviewer(v); }} style={[styles.reviewInput, styles.text.body]} />
          <TextInput accessibilityLabel="Review date (YYYY-MM-DD)" placeholder="Review date, YYYY-MM-DD" placeholderTextColor={styles.text.muted.color} maxLength={10}
            value={on} editable={!working} onChangeText={(v) => { edit(); setOn(v); }} style={[styles.reviewInput, styles.text.body]} />
          {on !== "" && !isCalendarDate(on) ? <Text style={styles.text.warning}>Use a real date in YYYY-MM-DD form.</Text> : null}
          <Text style={styles.text.strong}>Findings you checked</Text>
          {row.findings.map((f) => {
            if (f.sourceUrl === null || f.linkId === null) {
              return <Text key={f.key} style={styles.text.muted}>{`${f.id} has no source URL, so it stays unverified. A review cannot make it sourced.`}</Text>;
            }
            return (
              <View key={f.key} style={styles.card}>
                <Text style={styles.text.body}>{`${f.id}: ${f.text}`}</Text>
                <Text selectable style={styles.text.muted}>{f.sourceUrl}</Text>
                <Text style={styles.text.muted}>{f.sourceDate === null ? "No source date is recorded." : `Source date ${f.sourceDate}`}</Text>
                <Text style={styles.text.strong}>{picks[f.id] ? `Your check: ${picks[f.id]}` : "Not part of this review"}</Text>
                <View style={styles.row}>
                  {REVIEW_EVIDENCE.map((e) => <Button key={e} styles={styles} label={`Finding ${f.id}: ${e}`} disabled={working} onPress={() => pick(f.id, e)} />)}
                </View>
                {needsDate(f.id) ? (
                  <>
                    <Text style={styles.text.muted}>The source has no recorded date. Type the publication date you found.</Text>
                    <TextInput accessibilityLabel={`Source date for ${f.id} (YYYY-MM-DD)`} placeholder="YYYY-MM-DD" placeholderTextColor={styles.text.muted.color} maxLength={10}
                      value={dates[f.id] ?? ""} editable={!working} onChangeText={(v) => { edit(); setDates((now) => ({ ...now, [f.id]: v })); }} style={[styles.reviewInput, styles.text.body]} />
                  </>
                ) : null}
              </View>
            );
          })}
          {row.omitted.length > 0 ? <Text style={styles.text.warning}>Some findings were left out of the export and cannot be reviewed here.</Text> : null}
          <Button styles={styles} label={working && !prepared ? "Preparing Git patch" : "Preview patch"} disabled={working || !ready} onPress={() => void preview()} />
          {prepared ? (
            <ProposalPreview styles={styles} patch={prepared.result.patch} busy={working} canCopy={typeof copyText === "function"} notice={notice}
              repository={prepared.result.draft?.repository}
              note="Apply this patch on a branch and open a pull request for review. The status stays unreviewed: after you have checked the sources, you change it yourself."
              onCopy={() => void copy(prepared.result.patch)} onDraft={() => void draft()} />
          ) : notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}
