import { useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { recordPrepareChange, type RecordChangeInput, type RecordChangeResult } from "../shared/record-contract.ts";
import { Button } from "./controls.tsx";
import type { Styles } from "./styles.ts";

const errors = {
  unavailable: "The change could not be prepared. Check the connection and try again.",
  stale: "État-major has newer records than this export. Refresh Planning, check the current record, then preview again.",
  rejected: "État-major did not accept this change. Keep each entry to one line, use dependency IDs from this project, and avoid dependency loops.",
  "no-change": "Nothing differs from the current record.",
  unsupported: "This exporter cannot propose task or feature changes. Use État-major v0.6.0 or newer.",
} satisfies Record<Extract<RecordChangeResult, { ok: false }>["code"], string>;

const MAX = 20;

export type RecordEditData =
  | { readonly kind: "task"; readonly id: string; readonly acceptance: readonly string[]; readonly dependsOn: readonly string[] }
  | { readonly kind: "feature"; readonly id: string; readonly acceptance: readonly { readonly id: string; readonly text: string }[] };

// Proposes a change to a task's acceptance items and dependencies (its blockers), or a feature's acceptance items. The patch is shown and copied only; the plugin never writes it.
export function RecordEdit({ styles, data }: { styles: Styles; data: RecordEditData }) {
  const prepare = useRpc(recordPrepareChange);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Array<string | { id: string; text: string }> | null>(null);
  const [deps, setDeps] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const [dep, setDep] = useState("");
  const [patch, setPatch] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const project = data.id.slice(0, data.id.indexOf("/"));
  const list = items ?? [...data.acceptance];
  const dependencies = deps ?? (data.kind === "task" ? [...data.dependsOn] : []);
  const label = (item: string | { id: string; text: string }) => (typeof item === "string" ? item : item.text);
  const edited = items !== null || deps !== null;

  function addItem() {
    const value = text.trim();
    if (!value || list.length >= MAX) return;
    if (data.kind === "task") setItems([...list, value]);
    else {
      let n = list.length + 1;
      while (list.some((item) => typeof item !== "string" && item.id === `a${n}`)) n++;
      setItems([...list, { id: `a${n}`, text: value }]);
    }
    setText("");
  }

  function addDependency() {
    const value = dep.trim();
    if (!/^[0-9]+$/.test(value) || dependencies.length >= MAX) return;
    const scoped = `${project}/${value}`;
    if (!dependencies.includes(scoped)) setDeps([...dependencies, scoped]);
    setDep("");
  }

  async function preview() {
    if (busy || !edited) return;
    setBusy(true);
    setNotice(null);
    setPatch(null);
    const input = data.kind === "task"
      ? { kind: "task", record: data.id, ...(items ? { acceptance: items as string[] } : {}), ...(deps ? { depends_on: deps } : {}) }
      : { kind: "feature", record: data.id, acceptance: items as { id: string; text: string }[] };
    try {
      const result = await prepare(input as RecordChangeInput);
      if (result.ok) setPatch(result.patch);
      else setNotice({ text: errors[result.code], error: true });
    } catch {
      setNotice({ text: errors.unavailable, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    try {
      await copyText(value);
      setNotice({ text: "Git patch copied.", error: false });
    } catch {
      setNotice({ text: "Copying is unavailable here. Select the patch text instead.", error: true });
    }
  }

  const preview_ = patch?.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => "\r\n\t".includes(char) ? char : "�");
  const noun = data.kind === "task" ? "task" : "feature";
  return (
    <View style={styles.stack}>
      <Button styles={styles} label={open ? `Hide ${noun} edit` : `Edit ${noun} acceptance${data.kind === "task" ? " and dependencies" : ""}`} onPress={() => setOpen(!open)} />
      {open ? (
        <View style={styles.card}>
          <Text style={styles.text.muted}>This prepares a Git patch for review. It does not change the workspace, and it cannot mark work done or record acceptance.</Text>
          <Text style={styles.text.strong}>Acceptance items</Text>
          {list.map((item, index) => (
            <View key={index} style={styles.row}>
              <Text style={styles.text.body}>{label(item)}</Text>
              <Button styles={styles} label={`Remove acceptance item ${index + 1}`} disabled={busy} onPress={() => setItems(list.filter((_, at) => at !== index))} />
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
                <View key={id} style={styles.row}>
                  <Text style={styles.text.body}>{id}</Text>
                  <Button styles={styles} label={`Remove dependency ${id}`} disabled={busy} onPress={() => setDeps(dependencies.filter((other) => other !== id))} />
                </View>
              ))}
              <TextInput accessibilityLabel="New dependency task number" placeholder="Task number, for example 0042" placeholderTextColor={styles.text.muted.color}
                maxLength={32} value={dep} editable={!busy} onChangeText={setDep} style={[styles.reviewInput, styles.text.body]} />
              <Button styles={styles} label="Add dependency" disabled={busy || !/^[0-9]+$/.test(dep.trim())} onPress={addDependency} />
            </>
          ) : null}
          <Button styles={styles} label={busy ? "Preparing Git patch" : "Preview changes"} disabled={busy || !edited} onPress={() => void preview()} />
          {patch && preview_ !== undefined ? (
            <>
              <Text style={styles.text.body}>Apply this patch on a branch and open a pull request for review.</Text>
              {typeof copyText === "function" ? <Button styles={styles} label="Copy Git patch" onPress={() => void copy(patch)} /> : null}
              {notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
              <Text selectable={preview_ === patch} style={styles.text.patch}>{preview_}</Text>
            </>
          ) : notice ? <Text accessibilityRole="alert" style={notice.error ? styles.text.warning : styles.text.success}>{notice.text}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}
