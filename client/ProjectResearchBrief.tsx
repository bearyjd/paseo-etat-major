import { useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useRpc, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { projectBriefGenerate } from "../shared/contracts.ts";
import type { ErrorCode } from "../shared/errors.ts";
import { DEFAULT_BRIEF_KIND, PROJECT_BRIEF_KINDS, supportsBriefKinds, supportsProjectBrief, type ProjectBriefKind } from "../shared/project-brief.ts";
import { codesNote } from "../shared/unseen.ts";
import { errorView, HOST_FIX, type Fix } from "./view-model.ts";
import { Button } from "./controls.tsx";
import { FixTemplate } from "./FixTemplate.tsx";
import { BriefSend } from "./BriefSend.tsx";
import type { Styles } from "./styles.ts";

type BriefState = { kind: "idle" | "loading" } | { kind: "ready"; text: string; of: ProjectBriefKind } | { kind: "error"; code: ErrorCode; reason?: string; of: ProjectBriefKind };

const KIND_LABELS: Record<ProjectBriefKind, string> = { competitor: "Competitors and roadmap", comparison: "Feature comparison", market: "Market" };

const errors: Partial<Record<ErrorCode, string>> = {
  VERSION_UNSUPPORTED: `Project research briefs require État-major v0.5.1 or newer. ${HOST_FIX} Check etat-major --version.`,
  BUSY: "The exporter is busy or the project settings changed. Try again.",
  OUTPUT_TOO_LARGE: `The brief is too large to show here. ${HOST_FIX} Generate it in the terminal there.`,
};
// Who fixes it comes from the shared views. The card has no Try again button: its Generate button is the retry.
function view(brief: { code: ErrorCode; reason?: string; of: ProjectBriefKind }): { text: string; fix: Fix; template: readonly string[] | undefined } {
  const own = brief.code === "VERSION_UNSUPPORTED" && brief.of !== DEFAULT_BRIEF_KIND
    ? `This brief needs État-major 0.9.0 or newer, in the range this plugin supports. ${HOST_FIX} Check etat-major --version.`
    : errors[brief.code];
  if (own) return { text: own, fix: brief.code === "BUSY" ? "none" : "host", template: undefined };
  const v = errorView(brief.code, brief.reason);
  return { text: `${v.sentence} ${v.hint.replace(/tap Try again/g, "tap Generate project brief again")}`, fix: v.fix, template: v.template };
}

// Send to session needs all three of these; without them the brief is copy-only.
export interface SendTarget {
  readonly hostId: string;
  readonly project: string;
  readonly openAgent: PluginHostNavigationActions["openAgent"];
}

// version: the exporter version of the export on screen. It decides which brief kinds are offered; without it there is no choice.
export function ProjectResearchBrief({ styles, revision, version, send, onOpenSettings }: { styles: Styles; revision: string; version?: string; send?: SendTarget | null; onOpenSettings?: () => void }) {
  const generate = useRpc(projectBriefGenerate);
  const pending = useRef(false);
  const preview = useRef(0);
  const [brief, setBrief] = useState<BriefState>({ kind: "idle" });
  const [notice, setNotice] = useState("");
  const [chosen, setChosen] = useState<ProjectBriefKind>(DEFAULT_BRIEF_KIND);
  const offersKinds = version !== undefined && supportsBriefKinds(version);
  const kind = offersKinds ? chosen : DEFAULT_BRIEF_KIND;

  async function run() {
    if (pending.current) return;
    pending.current = true;
    setBrief({ kind: "loading" });
    setNotice("");
    try {
      const result = await generate(kind === DEFAULT_BRIEF_KIND ? { revision } : { revision, kind });
      setBrief(result.ok ? { kind: "ready", text: result.data, of: kind } : { kind: "error", code: result.code, reason: result.reason, of: kind });
    } catch {
      setBrief({ kind: "error", code: "EXPORT_FAILED", of: kind });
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

  function choose(next: ProjectBriefKind) {
    if (pending.current) return;
    setChosen(next);
    setBrief({ kind: "idle" });
  }

  const codes = brief.kind === "ready" ? codesNote("This brief", brief.text) : null;
  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>{brief.kind === "ready" && brief.of !== DEFAULT_BRIEF_KIND ? `Project research brief: ${KIND_LABELS[brief.of]}` : "Project research brief"}</Text>
      {brief.kind === "ready" ? (
        <>
          <Text style={styles.text.muted}>Review the brief before pasting it into your research tool.</Text>
          {codes ? <Text accessibilityRole="alert" style={styles.text.warningStrong}>{codes}</Text> : null}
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
          {offersKinds ? (
            <View accessibilityRole="tablist" accessibilityLabel="Brief kind" style={styles.row}>
              {PROJECT_BRIEF_KINDS.map((item) => (
                <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: item === kind, disabled: brief.kind === "loading" }}
                  disabled={brief.kind === "loading"} onPress={() => choose(item)} style={item === kind ? styles.tabSelected : styles.tab}>
                  <Text style={item === kind ? styles.text.tabSelected : styles.text.tab}>{KIND_LABELS[item]}</Text>
                </Pressable>
              ))}
            </View>
          ) : version !== undefined ? (
            <Text style={styles.text.muted}>{supportsProjectBrief(version)
              ? "Feature comparison and market briefs need État-major 0.9.0 or newer. Update État-major on the host, then refresh Discover. The project brief works as it is."
              : "Project research briefs need État-major 0.5.1 or newer, and feature comparison and market briefs need 0.9.0 or newer. Update État-major on the host, then refresh Discover."}</Text>
          ) : null}
          <Button styles={styles} label={brief.kind === "loading" ? "Generating brief" : "Generate project brief"}
            disabled={brief.kind === "loading"} onPress={() => void run()} />
          {brief.kind === "error" ? <BriefError styles={styles} brief={brief} onOpenSettings={onOpenSettings} /> : null}
        </>
      )}
    </View>
  );
}

// Open Settings only where the screen has a way there and Settings can fix the problem; the brainstorm has none, so it says to close it.
function BriefError({ styles, brief, onOpenSettings }: { styles: Styles; brief: { code: ErrorCode; reason?: string; of: ProjectBriefKind }; onOpenSettings?: () => void }) {
  const v = view(brief);
  const text = v.fix === "settings" && !onOpenSettings ? `${v.text} Close the brainstorm to open Settings.` : v.text;
  return (
    <>
      <Text accessibilityRole="alert" style={styles.text.danger}>{text}</Text>
      <FixTemplate styles={styles} lines={v.template} />
      {v.fix === "settings" && onOpenSettings ? <Button styles={styles} label="Open Settings" onPress={onOpenSettings} /> : null}
    </>
  );
}
