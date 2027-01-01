import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { recordCreateDraft, recordPrepareChange, type RecordChangeInput, type RecordChangeResult, type RecordDraftResult } from "../shared/record-contract.ts";
import { Button } from "./controls.tsx";
import { FollowNote, NextSteps } from "./NextSteps.tsx";
import { PatchOnlyNote } from "./PatchOnlyNote.tsx";
import type { Styles } from "./styles.ts";

const errors = {
  unavailable: "The change could not be prepared. Check the connection and try again.",
  stale: "État-major has newer records than this export. Refresh Planning, check the current record, then preview again.",
  rejected: "État-major did not accept this change. Keep each entry to one line, use dependency IDs from this project, and avoid dependency loops.",
  "no-change": "Nothing differs from the current record.",
  unsupported: "This exporter cannot propose task or feature changes. Use État-major v0.6.0 or newer.",
} satisfies Record<Extract<RecordChangeResult, { ok: false }>["code"], string>;

const draftErrors = {
  unavailable: "Draft PR publishing is unavailable on this daemon. Check the connection and try again.",
  stale: "État-major has newer records than this export. Refresh Planning, check the current record, then preview again.",
  "record-changed": "The record or destination changed. Preview the changes again.",
  "base-changed": "The record on GitHub differs from this workspace. Sync the workspace and preview the changes again.",
  "pr-closed": "A pull request for this edit was already closed. Reopen it on GitHub, or change the edit and preview again.",
  "github-failed": "GitHub did not confirm the draft PR. Check access and retry.",
} satisfies Record<Extract<RecordDraftResult, { ok: false }>["code"], string>;

const MAX = 20;

export type RecordEditData =
  | { readonly kind: "task"; readonly id: string; readonly acceptance: readonly string[]; readonly dependsOn: readonly string[] }
  | { readonly kind: "feature"; readonly id: string; readonly acceptance: readonly { readonly id: string; readonly text: string }[] };

// Proposes a change to a task's acceptance items and dependencies (its blockers), or a feature's acceptance items. The patch can be copied or, when publishing is configured, sent as a draft pull request on its own tap. The workspace is never written.
export function RecordEdit({ styles, data }: { styles: Styles; data: RecordEditData }) {
  const prepare = useRpc(recordPrepareChange);
  const create = useRpc(recordCreateDraft);
  // Holds from the tap itself, so a second tap before the screen redraws sends nothing.
  const publishing = useRef(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Array<string | { id: string; text: string }> | null>(null);
  const [deps, setDeps] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const [dep, setDep] = useState("");
  // The input goes with its patch, so publishing sends the edit that was previewed.
  const [patch, setPatch] = useState<{ text: string; input: RecordChangeInput; draft?: { repository: string; digest: string } | undefined } | null>(null);
  const [pull, setPull] = useState<{ repository: string; number: number; remembered: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const project = data.id.slice(0, data.id.indexOf("/"));
  const list = items ?? [...data.acceptance];
  const dependencies = deps ?? (data.kind === "task" ? [...data.dependsOn] : []);
  const label = (item: string | { id: string; text: string }) => (typeof item === "string" ? item : item.text);
  const edited = items !== null || deps !== null;

  function dropPreview() {
    setPatch(null);
    setPull(null);
    setCopied(false);
    setNotice(null);
  }
  const changeItems = (next: Array<string | { id: string; text: string }>) => { dropPreview(); setItems(next); };
  const changeDeps = (next: string[]) => { dropPreview(); setDeps(next); };

  function addItem() {
    const value = text.trim();
    if (!value || list.length >= MAX) return;
    if (data.kind === "task") changeItems([...list, value]);
    else {
      let n = list.length + 1;
      while (list.some((item) => typeof item !== "string" && item.id === `a${n}`)) n++;
      changeItems([...list, { id: `a${n}`, text: value }]);
    }
    setText("");
  }

  function addDependency() {
    const value = dep.trim();
    if (!/^[0-9]+$/.test(value) || dependencies.length >= MAX) return;
    const scoped = `${project}/${value}`;
    if (!dependencies.includes(scoped)) changeDeps([...dependencies, scoped]);
    setDep("");
  }

  async function preview() {
    if (busy || !edited) return;
    setBusy(true);
    dropPreview();
    const input = (data.kind === "task"
      ? { kind: "task", record: data.id, ...(items ? { acceptance: items as string[] } : {}), ...(deps ? { depends_on: deps } : {}) }
      : { kind: "feature", record: data.id, acceptance: items as { id: string; text: string }[] }) as RecordChangeInput;
    try {
      const result = await prepare(input);
      if (result.ok) setPatch({ text: result.patch, input, draft: result.draft });
      else setNotice({ text: errors[result.code], error: true });
    } catch {
      setNotice({ text: errors.unavailable, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function publish(current: NonNullable<typeof patch>) {
    if (publishing.current || busy || !current.draft) return;
    publishing.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const reply = await create({ change: current.input, digest: current.draft.digest });
      if (reply.ok) setPull({ repository: current.draft.repository, number: reply.number, remembered: reply.remembered });
      else setNotice({ text: draftErrors[reply.code], error: true });
    } catch {
      setNotice({ text: draftErrors["github-failed"], error: true });
    } finally {
      publishing.current = false;
      setBusy(false);
    }
  }

  async function openPull(url: string) {
    try {
      await openExternalUrl(url);
    } catch {
      setNotice({ text: "Could not open GitHub. Use the pull request URL shown above.", error: true });
    }
  }

  async function copy(value: string) {
    try {
      await copyText(value);
      setCopied(true);
      setNotice({ text: "Git patch copied.", error: false });
    } catch {
      setNotice({ text: "Copying is unavailable here. Select the patch text instead.", error: true });
    }
  }

  const preview_ = patch?.text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => "\r\n\t".includes(char) ? char : "�");
  const pullUrl = pull ? `https://github.com/${pull.repository}/pull/${pull.number}` : "";
  const noun = data.kind === "task" ? "task" : "feature";
  return (
    <View style={styles.stack}>
      <Button styles={styles} label={open ? `Hide ${noun} edit` : `Edit ${noun} acceptance${data.kind === "task" ? " and dependencies" : ""}`} onPress={() => setOpen(!open)} />
      {open ? (
        <View style={styles.card}>
          <Text style={styles.text.muted}>This prepares a Git patch for review. It does not change the workspace, and it cannot mark work done or record acceptance.</Text>
          <Text style={styles.text.strong}>Acceptance items</Text>
          {/* Text above its button, not beside it: in a row a long item or large text runs past a 360 wide screen. */}
          {list.map((item, index) => (
            <View key={index} style={styles.tight}>
              <Text style={styles.text.body}>{label(item)}</Text>
              <Button styles={styles} label={`Remove acceptance item ${index + 1}`} disabled={busy} onPress={() => changeItems(list.filter((_, at) => at !== index))} />
            </View>
          ))}
          <TextInput accessibilityLabel="New acceptance item" placeholder="New acceptance item" placeholderTextColor={styles.text.muted.color}
            maxLength={1000} value={text} editable={!busy} onChangeText={setText} style={[styles.reviewInput, styles.text.body]} />
          <Button styles={styles} label="Add acceptance item" disabled={busy || !text.trim() || list.length >= MAX} onPress={addItem} />
          {data.kind === "task" ? (
            <>
              <Text style={styles.text.strong}>Dependencies</Text>
              <Text style={styles.text.muted}>A task is blocked while a dependency is not done.</Text>
              {dependencies.map((id) => (
                <View key={id} style={styles.tight}>
                  <Text style={styles.text.body}>{id}</Text>
                  <Button styles={styles} label={`Remove dependency ${id}`} disabled={busy} onPress={() => changeDeps(dependencies.filter((other) => other !== id))} />
                </View>
              ))}
              <TextInput accessibilityLabel="New dependency task number" placeholder="Task number, for example 0042" placeholderTextColor={styles.text.muted.color}
                maxLength={32} value={dep} editable={!busy} onChangeText={setDep} style={[styles.reviewInput, styles.text.body]} />
              <Button styles={styles} label="Add dependency" disabled={busy || !/^[0-9]+$/.test(dep.trim())} onPress={addDependency} />
            </>
          ) : null}
          <Button styles={styles} label={busy && !patch ? "Preparing Git patch" : "Preview changes"} disabled={busy || !edited} onPress={() => void preview()} />
          {patch && preview_ !== undefined ? (
            <>
              <Text style={styles.text.body}>{`Apply this patch on a branch and open a pull request for review${patch.draft ? ", or create a draft PR" : ""}.`}</Text>
              {preview_ !== patch.text ? <Text style={styles.text.warning}>{`This patch has hidden characters, shown below as �. Copying${patch.draft ? " and publishing keep" : " keeps"} the original characters.`}</Text> : null}
              {pull ? (
                <>
                  <Text accessibilityRole="alert" style={styles.text.success}>{`Draft PR #${pull.number} in ${pull.repository}.`}</Text>
                  <Text selectable style={styles.text.muted}>{pullUrl}</Text>
                  <Button styles={styles} label="Open pull request" onPress={() => void openPull(pullUrl)} />
                  <NextSteps styles={styles} kind="pr" />
                  <FollowNote styles={styles} remembered={pull.remembered} />
                </>
              ) : patch.draft ? (
                <>
                  <Text style={styles.text.body}>{`Publishing sends this ${noun} file, with exactly the change shown below, to ${patch.draft.repository} as a draft pull request. It never merges.`}</Text>
                  <Button styles={styles} label={busy ? "Publishing draft PR" : "Create draft PR"} disabled={busy} onPress={() => void publish(patch)} />
                </>
              ) : <PatchOnlyNote styles={styles} />}
              {typeof copyText === "function" ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(patch.text)} /> : null}
              {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
              {copied && !pull ? <NextSteps styles={styles} kind="copy" /> : null}
              <Text selectable={preview_ === patch.text} style={styles.text.patch}>{preview_}</Text>
            </>
          ) : notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}
