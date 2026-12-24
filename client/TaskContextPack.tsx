import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { taskContextPack, type ContextPackResult, type PackFailure } from "../shared/context-pack-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { Button } from "./controls.tsx";
import { clientSettings } from "./settings-def.ts";
import type { Styles } from "./styles.ts";
import { HOST_FIX, freshness } from "./view-model.ts";

// The task's context pack: asked for by a tap, shown in full, then copied by a second tap. There is no send action.

const FAILURES: Record<PackFailure, string> = {
  unsupported: "The context pack needs État-major 0.9.0 or newer. Update it on the host. Everything else on this screen works as it is.",
  refused: "État-major did not make a context pack for this task.",
  busy: "Another context pack is being prepared. Wait a moment, then try again.",
  timeout: `The context pack took too long and was stopped. ${HOST_FIX} Check the workspace size there, then try again.`,
  "too-large": "The context pack is larger than this plugin accepts.",
  "input-invalid": "A recorded input cannot be used. Check Pull requests file, Releases file and Repository folder in Settings.",
  "settings-changed": "The settings changed, so no context pack was made. Try again.",
  unavailable: "The context pack could not be prepared. Tap Refresh and see whether the export still loads, then try again.",
};

type Shown = { readonly kind: "loading"; readonly of: string } | { readonly kind: "done"; readonly of: string; readonly result: ContextPackResult; readonly exportedAt: string };

export function TaskContextPack({ styles, taskId, exportedAt, nowMs }: { styles: Styles; taskId: string; exportedAt: string; nowMs: number }) {
  const prepare = useRpc(taskContextPack);
  const settings = useSettings(clientSettings);
  const revision = settings.status === "ready" ? settings.revision : null;
  // The latest request; an answer to an earlier one, or after the screen went away, is dropped.
  const request = useRef(0);
  const [held, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState<{ readonly text: string; readonly ok: boolean } | null>(null);
  useEffect(() => () => { request.current += 1; }, []);

  // A pack belongs to the settings it was made with.
  const shown = held !== null && held.of === revision ? held : null;

  async function run() {
    if (revision === null || shown?.kind === "loading") return;
    const id = ++request.current;
    setShown({ kind: "loading", of: revision });
    setNotice(null);
    let result: ContextPackResult;
    try {
      result = await prepare({ task: taskId, revision });
    } catch {
      result = { ok: false, code: "unavailable" };
    }
    if (request.current === id) setShown({ kind: "done", of: revision, result, exportedAt });
  }

  async function copy(text: string) {
    const id = request.current;
    let next = { text: "Context pack copied.", ok: true };
    try {
      await copyText(text);
    } catch {
      next = { text: "Clipboard unavailable. Select and copy the text below.", ok: false };
    }
    if (request.current === id) setNotice(next);
  }

  function close() {
    request.current += 1;
    setShown(null);
    setNotice(null);
  }

  if (revision === null) return null;
  const result = shown?.kind === "done" ? shown.result : null;
  if (shown?.kind === "done" && result?.ok) {
    const age = freshness(result.preparedAt, nowMs);
    const outdated = shown.exportedAt !== exportedAt || age.stale !== null;
    return (
      <View style={styles.card}>
        <Text style={styles.text.heading}>Task context pack</Text>
        <Text style={styles.text.muted}>{`Prepared ${age.exportedAtText}. Read all of it before you copy it: secrets are hidden only where État-major recognised them. Nothing is sent. You paste it yourself.`}</Text>
        {result.escaped > 0 ? (
          <Text accessibilityRole="alert" style={styles.text.warningStrong}>{`The records hold ${result.escaped} ${result.escaped === 1 ? "character" : "characters"} that cannot be seen. Each is written as a code such as \\ufe0f, here and in the copy. Emoji use some of them, but they can also hide text.`}</Text>
        ) : null}
        {outdated ? (
          <>
            <Text accessibilityRole="alert" style={styles.text.warningStrong}>May be out of date: the records can have changed since this pack was prepared.</Text>
            <Button styles={styles} tall label="Prepare again" onPress={() => void run()} />
          </>
        ) : null}
        {typeof copyText === "function" ? <Button styles={styles} tall label="Copy context pack" onPress={() => void copy(result.text)} /> : null}
        <Button styles={styles} tall label="Close context pack" onPress={close} />
        {notice ? <Text accessibilityLiveRegion="polite" style={notice.ok ? styles.text.success : styles.text.warning}>{notice.text}</Text> : null}
        <Text selectable style={styles.text.patch}>{result.text}</Text>
      </View>
    );
  }
  const loading = shown?.kind === "loading";
  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Task context pack</Text>
      <Text style={styles.text.muted}>One text with this task's goal, acceptance items, decisions, constraints, evidence and open questions, to paste into a session yourself. It is shown here first.</Text>
      <Button styles={styles} tall label={loading ? "Preparing context pack" : "Prepare context pack"} disabled={loading} onPress={() => void run()} />
      {result && !result.ok ? (
        <>
          <Text accessibilityRole="alert" style={styles.text.warning}>{FAILURES[result.code]}</Text>
          {result.message ? <Text style={styles.text.body}>{sanitizeText(result.message, CAPS.prose)}</Text> : null}
        </>
      ) : null}
    </View>
  );
}
