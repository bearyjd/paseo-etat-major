import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { milestoneCreateDraft, milestonePrepareMove, type MilestoneCheckpoint, type MilestoneDraftResult, type MilestoneMoveInput, type MilestoneMoveResult } from "../shared/milestone-contract.ts";
import { HORIZONS, PROOFS } from "../shared/roadmap-schema.ts";
import { Button } from "./controls.tsx";
import type { Styles } from "./styles.ts";

const LABELS = { now: "Now", next: "Next", later: "Later" } as const;
const errors = {
  unavailable: "The move could not be prepared. Check the connection and try again.",
  "milestone-changed": "The milestone could not be matched to its source file. Refresh Planning and check the workspace.",
  "not-prepared": "A patch could not be prepared from this file. Check that its horizon is now, next or later and that the file is not very large.",
  "no-change": "The milestone is already in that horizon.",
  rejected: "État-major did not accept this change. Check the date (YYYY-MM-DD), keep text to one line, and keep checkpoints to 20.",
  stale: "État-major has newer records than this export. Refresh Planning, check the current milestone, then preview again.",
} satisfies Record<Extract<MilestoneMoveResult, { ok: false }>["code"], string>;

const draftErrors = {
  unavailable: "Draft PR publishing is unavailable on this daemon.",
  "milestone-changed": "The milestone or destination changed. Preview the patch again.",
  "base-changed": "The milestone on GitHub differs from this workspace. Sync the workspace and preview the patch again.",
  "pr-closed": "A pull request for this move was already closed. Delete its branch on GitHub, then preview again.",
  "github-failed": "GitHub did not confirm the draft PR. Check access and retry.",
} satisfies Record<Extract<MilestoneDraftResult, { ok: false }>["code"], string>;

const MAX_CHECKPOINTS = 20;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Proposes a change to one milestone as a Git patch. It never writes to the workspace; État-major validates the change and builds the patch.
export function MilestoneMove({ styles, milestone, horizon, checkpoints = [] }: { styles: Styles; milestone: string; horizon: (typeof HORIZONS)[number]; checkpoints?: readonly MilestoneCheckpoint[] }) {
  const prepare = useRpc(milestonePrepareMove);
  const create = useRpc(milestoneCreateDraft);
  const [patch, setPatch] = useState<{
    text: string; input: MilestoneMoveInput; summary: string; draft?: { repository: string; digest: string } | undefined;
  } | null>(null);
  const [editing, setEditing] = useState(false);
  // Blank means unchanged, so display text that was shortened for the screen can never overwrite the record.
  const [outcome, setOutcome] = useState("");
  const [date, setDate] = useState("");
  const [clearDate, setClearDate] = useState(false);
  const [edited, setEdited] = useState<MilestoneCheckpoint[] | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newProof, setNewProof] = useState<(typeof PROOFS)[number]>("check");
  const [pull, setPull] = useState<{ repository: string; number: number } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = patch?.text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => "\r\n\t".includes(char) ? char : "�");

  const list = edited ?? [...checkpoints];
  const dateText = date.trim();
  const dateInvalid = !clearDate && dateText !== "" && !DATE.test(dateText);
  const changes: Omit<MilestoneMoveInput, "milestone"> = {
    ...(outcome.trim() ? { outcome: outcome.trim() } : {}),
    ...(clearDate ? { target_date: null } : dateText && !dateInvalid ? { target_date: dateText } : {}),
    ...(edited ? { checkpoints: edited } : {}),
  };
  const canPreview = !busy && !dateInvalid && Object.keys(changes).length > 0;

  function addCheckpoint() {
    const title = newTitle.trim();
    if (!title || list.length >= MAX_CHECKPOINTS) return;
    let n = list.length + 1;
    while (list.some((item) => item.id === `c${n}`)) n++;
    setEdited([...list, { id: `c${n}`, title, proof: newProof }]);
    setNewTitle("");
  }

  async function move(target: (typeof HORIZONS)[number]) {
    await propose({ milestone, horizon: target }, `Proposed move to ${LABELS[target]}.`);
  }

  async function propose(input: MilestoneMoveInput, summary: string) {
    setBusy(true);
    setNotice(null);
    setPatch(null);
    setPull(null);
    try {
      const result = await prepare(input);
      if (result.ok) setPatch({ text: result.patch, input, summary, draft: result.draft });
      else setNotice({ text: errors[result.code], error: true });
    } catch {
      setNotice({ text: errors.unavailable, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function publish(current: NonNullable<typeof patch>) {
    if (busy || !current.draft) return;
    setBusy(true);
    setNotice(null);
    try {
      const reply = await create({ move: current.input, digest: current.draft.digest });
      if (reply.ok) setPull({ repository: current.draft.repository, number: reply.number });
      else setNotice({ text: draftErrors[reply.code], error: true });
    } catch {
      setNotice({ text: draftErrors["github-failed"], error: true });
    } finally {
      setBusy(false);
    }
  }

  async function openPull(target: NonNullable<typeof pull>) {
    try {
      await openExternalUrl(`https://github.com/${target.repository}/pull/${target.number}`);
    } catch {
      setNotice({ text: "Could not open GitHub. Use the pull request URL shown above.", error: true });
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
    <View style={styles.card}>
      <Text style={styles.text.strong}>Propose a change</Text>
      <Text style={styles.text.muted}>This prepares a Git patch for review. It does not change the workspace.</Text>
      <View style={styles.row}>
        {HORIZONS.filter((item) => item !== horizon).map((item) => (
          <Button key={item} styles={styles} label={`Move to ${LABELS[item]}`} disabled={busy} onPress={() => void move(item)} />
        ))}
      </View>
      <Button styles={styles} label={editing ? "Hide details form" : "Edit details"} onPress={() => setEditing(!editing)} />
      {editing ? (
        <View style={styles.stack}>
          <Text style={styles.text.muted}>Leave a field blank to keep it as it is.</Text>
          <TextInput accessibilityLabel="New outcome" placeholder="New outcome" placeholderTextColor={styles.text.muted.color}
            multiline maxLength={1000} value={outcome} editable={!busy} onChangeText={setOutcome} style={[styles.reviewInput, styles.text.body]} />
          <TextInput accessibilityLabel="New target date" placeholder="New target date (YYYY-MM-DD)" placeholderTextColor={styles.text.muted.color}
            maxLength={10} value={date} editable={!busy && !clearDate} onChangeText={setDate} style={[styles.reviewInput, styles.text.body]} />
          {dateInvalid ? <Text style={styles.text.warning}>Use the form YYYY-MM-DD.</Text> : null}
          <Button styles={styles} label={clearDate ? "Keep the target date" : "Remove the target date"} onPress={() => setClearDate(!clearDate)} />
          <Text style={styles.text.strong}>Checkpoints</Text>
          {edited ? <Text style={styles.text.muted}>Checkpoints will be replaced by this list. They stay unverified until their proof exists.</Text> : null}
          {list.map((item) => (
            <View key={item.id} style={styles.row}>
              <Text style={styles.text.body}>{`${item.title} · needs ${item.proof}`}</Text>
              <Button styles={styles} label={`Remove checkpoint ${item.id}`} disabled={busy} onPress={() => setEdited(list.filter((other) => other.id !== item.id))} />
            </View>
          ))}
          <TextInput accessibilityLabel="New checkpoint title" placeholder="New checkpoint title" placeholderTextColor={styles.text.muted.color}
            maxLength={1000} value={newTitle} editable={!busy} onChangeText={setNewTitle} style={[styles.reviewInput, styles.text.body]} />
          <View style={styles.row}>
            {PROOFS.map((kind) => (
              <Button key={kind} styles={styles} label={kind === newProof ? `Proof: ${kind} (chosen)` : `Proof: ${kind}`} onPress={() => setNewProof(kind)} />
            ))}
          </View>
          <Button styles={styles} label="Add checkpoint" disabled={busy || !newTitle.trim() || list.length >= MAX_CHECKPOINTS} onPress={addCheckpoint} />
          <Button styles={styles} label={busy ? "Preparing Git patch" : "Preview changes"} disabled={!canPreview}
            onPress={() => void (canPreview && propose({ milestone, ...changes }, "Proposed changes."))} />
        </View>
      ) : null}
      {patch && preview !== undefined ? (
        <>
          <Text style={styles.text.body}>{`${patch.summary} Apply this patch on a branch and open a pull request for review${patch.draft ? ", or create a draft PR" : ""}.`}</Text>
          {preview !== patch.text ? <Text style={styles.text.muted}>Copy the Git patch to keep the source file’s original characters.</Text> : null}
          <Text selectable={preview === patch.text} style={styles.text.patch}>{preview}</Text>
          {pull ? (
            <>
              <Text style={styles.text.success}>{`Draft PR #${pull.number} created in ${pull.repository}.`}</Text>
              <Text selectable style={styles.text.muted}>{`https://github.com/${pull.repository}/pull/${pull.number}`}</Text>
              <Button styles={styles} label="Open pull request" onPress={() => void openPull(pull)} />
            </>
          ) : patch.draft ? (
            <>
              <Text style={styles.text.body}>{`Publishing sends this milestone file to ${patch.draft.repository} as a draft pull request.`}</Text>
              <Button styles={styles} label={busy ? "Publishing draft PR" : "Create draft PR"} disabled={busy} onPress={() => void publish(patch)} />
            </>
          ) : null}
          {typeof copyText === "function" ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(patch.text)} /> : null}
        </>
      ) : null}
      {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
    </View>
  );
}
