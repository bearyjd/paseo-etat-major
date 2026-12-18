import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useRpc, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { projectBriefGenerate } from "../shared/contracts.ts";
import type { ErrorCode } from "../shared/errors.ts";
import { errorView } from "./view-model.ts";
import { Button } from "./controls.tsx";
import { BriefSend } from "./BriefSend.tsx";
import type { Styles } from "./styles.ts";

type BriefState = { kind: "idle" | "loading" } | { kind: "ready"; text: string } | { kind: "error"; code: ErrorCode; reason?: string };

const errors: Partial<Record<ErrorCode, string>> = {
  VERSION_UNSUPPORTED: "Project research briefs require État-major v0.5.1 or newer. This is fixed on the host: check etat-major --version.",
  BUSY: "The exporter is busy or the project settings changed. Try again.",
  OUTPUT_TOO_LARGE: "The brief is too large to show here. This is fixed on the host: generate it in the terminal there.",
};
// A refused executable says which rule failed, with the same fixed text as the other screens.
function message(brief: { code: ErrorCode; reason?: string }): string {
  if (brief.code === "EXE_INVALID") {
    const v = errorView(brief.code, brief.reason);
    return `${v.sentence} ${v.hint}`;
  }
  return errors[brief.code] ?? FAILED;
}
const FAILED = "Could not generate the brief. Check the project's vision and run the CLI for details.";

// Send to session needs all three of these; without them the brief is copy-only.
export interface SendTarget {
  readonly hostId: string;
  readonly project: string;
  readonly openAgent: PluginHostNavigationActions["openAgent"];
}

export function ProjectResearchBrief({ styles, revision, send }: { styles: Styles; revision: string; send?: SendTarget | null }) {
  const generate = useRpc(projectBriefGenerate);
  const pending = useRef(false);
  const preview = useRef(0);
  const [brief, setBrief] = useState<BriefState>({ kind: "idle" });
  const [notice, setNotice] = useState("");

  async function run() {
    if (pending.current) return;
    pending.current = true;
    setBrief({ kind: "loading" });
    setNotice("");
    try {
      const result = await generate({ revision });
      setBrief(result.ok ? { kind: "ready", text: result.data } : { kind: "error", code: result.code, reason: result.reason });
    } catch {
      setBrief({ kind: "error", code: "EXPORT_FAILED" });
    } finally {
      pending.current = false;
    }
  }

  async function copy(text: string) {
    const current = preview.current;
    let message = "Research brief copied.";
    try {
      await copyText(text);
    } catch {
      message = "Clipboard unavailable. Select and copy the brief text.";
    }
    if (preview.current === current) setNotice(message);
  }

  function close() {
    preview.current += 1;
    setBrief({ kind: "idle" });
    setNotice("");
  }

  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Project research brief</Text>
      {brief.kind === "ready" ? (
        <>
          <Text style={styles.text.muted}>Review the brief before pasting it into your research tool.</Text>
          <TextInput accessibilityLabel="Project research brief" editable={false} multiline
            value={brief.text} placeholderTextColor={styles.text.muted.color} style={styles.text.brief} />
          <View style={styles.row}>
            {typeof copyText === "function" ? <Button styles={styles} label="Copy brief" onPress={() => void copy(brief.text)} /> : null}
            <Button styles={styles} label="Close brief" onPress={close} />
          </View>
          {notice ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{notice}</Text> : null}
          {send && send.project ? (
            <BriefSend key={`${send.hostId}/${send.project}`} styles={styles} hostId={send.hostId} project={send.project}
              text={brief.text} copy={copyText} openAgent={send.openAgent} />
          ) : null}
        </>
      ) : (
        <>
          <Button styles={styles} label={brief.kind === "loading" ? "Generating brief" : "Generate project brief"}
            disabled={brief.kind === "loading"} onPress={() => void run()} />
          {brief.kind === "error" ? <Text accessibilityRole="alert" style={styles.text.danger}>{message(brief)}</Text> : null}
        </>
      )}
    </View>
  );
}
