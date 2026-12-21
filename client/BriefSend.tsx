import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { usePaseo, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { Button } from "./controls.tsx";
import { findResearchSession, RESEARCH_LABEL, sendBrief } from "./research-send.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import type { Styles } from "./styles.ts";

interface Props {
  readonly decision?: boolean;
  readonly styles: Styles;
  readonly hostId: string;
  readonly project: string;
  // The brief on screen. A confirmation freezes it, so what is shown is what is sent.
  readonly text: string;
  readonly copy: (text: string) => Promise<void>;
  readonly openAgent: PluginHostNavigationActions["openAgent"];
}

interface Target { readonly agentId: string; readonly title: string; readonly text: string }
type Step =
  | { readonly kind: "idle" }
  | { readonly kind: "looking" }
  | { readonly kind: "missing" }
  | { readonly kind: "ambiguous" }
  | { readonly kind: "invalid" }
  | ({ readonly kind: "confirm" | "sending" | "sent" | "failed" } & Target);

// One explicit send of the shown brief to the one session labelled for this project. Nothing is
// looked up in the background and nothing is sent without the Send brief tap.
export function BriefSend({ decision = false, styles, hostId, project, text, copy, openAgent }: Props) {
  const noun = decision ? "prompt" : "brief";
  const { agents } = usePaseo();
  const operation = useRef<symbol | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [notice, setNotice] = useState("");
  useEffect(() => () => { operation.current = null; }, []);

  async function lookup() {
    if (operation.current !== null) return;
    const id = Symbol();
    operation.current = id;
    setStep({ kind: "looking" });
    setNotice("");
    try {
      const found = await findResearchSession(agents, project);
      if (operation.current !== id) return;
      setStep(found.kind === "found" ? { kind: "confirm", agentId: found.agentId, title: sanitizeText(found.title, CAPS.title), text } : { kind: found.kind });
    } catch {
      if (operation.current === id) { setStep({ kind: "idle" }); setNotice("Could not look for the research session. Try again."); }
    } finally {
      if (operation.current === id) operation.current = null;
    }
  }

  async function confirm(target: Target) {
    if (operation.current !== null) return;
    const id = Symbol();
    operation.current = id;
    setStep({ ...target, kind: "sending" });
    let next: "sent" | "failed" = "sent";
    try {
      const current = await findResearchSession(agents, project);
      if (operation.current !== id) return;
      if (current.kind !== "found" || current.agentId !== target.agentId) {
        operation.current = null;
        setStep({ kind: "idle" });
        setNotice("The labelled session changed. Nothing was sent. Check the target again.");
        return;
      }
      await sendBrief(agents, target.agentId, target.text);
    } catch {
      next = "failed";
    }
    if (operation.current !== id) return;
    operation.current = null;
    setStep({ ...target, kind: next });
  }

  async function copyBrief(value: string) {
    try {
      await copy(value);
      setNotice(decision ? "Prompt copied." : "Research brief copied.");
    } catch {
      setNotice(`Clipboard unavailable. Select and copy the ${noun} text.`);
    }
  }

  const open = (agentId: string) => openAgent({ agentId, serverId: hostId });
  const label = `${RESEARCH_LABEL}=${project}`;

  if (step.kind === "idle" || step.kind === "looking") {
    return (
      <View style={styles.tight}>
        <Button styles={styles} label={step.kind === "looking" ? "Looking for session" : "Send to session"} disabled={step.kind === "looking"} onPress={() => void lookup()} />
        {notice ? <Text accessibilityRole="alert" style={styles.text.warning}>{notice}</Text> : null}
      </View>
    );
  }
  if (step.kind === "invalid") {
    return (
      <View style={styles.tight}>
        <Text accessibilityRole="alert" style={styles.text.warning}>
          {`The project id in settings is not a valid id (lowercase letters, digits and hyphens). Nothing was sent.`}
        </Text>
        <Button styles={styles} label="Close" onPress={() => setStep({ kind: "idle" })} />
      </View>
    );
  }
  if (step.kind === "missing" || step.kind === "ambiguous") {
    return (
      <View style={styles.tight}>
        <Text accessibilityRole="alert" style={styles.text.warning}>
          {step.kind === "missing" ? `No session is labelled for ${project}. Nothing was sent.` : `More than one session is labelled for ${project}. Nothing was sent.`}
        </Text>
        <Text style={styles.text.muted}>{`To choose a session, run: paseo agent update <id> --label ${label}`}</Text>
        <Button styles={styles} label="Close" onPress={() => setStep({ kind: "idle" })} />
      </View>
    );
  }

  const target = step;
  const name = target.title ? `${target.title} (${target.agentId})` : target.agentId;
  return (
    <View style={styles.tight}>
      {target.kind === "sent" ? (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.text.body}>{`${decision ? "Prompt" : "Brief"} sent to ${name}. It waits for any running turn to end.`}</Text>
          <Text style={styles.text.muted}>État-major does not read the reply. {decision ? "Paste the answer below." : "Save the answer yourself, then bring it back with research import."}</Text>
          <View style={styles.row}>
            <Button styles={styles} label="Open session" onPress={() => open(target.agentId)} />
            <Button styles={styles} label="Close" onPress={() => setStep({ kind: "idle" })} />
          </View>
        </>
      ) : target.kind === "failed" ? (
        <>
          <Text accessibilityRole="alert" style={styles.text.warning}>
            {`Paseo could not confirm the ${noun} reached ${name}. It may not be queued on a host before Paseo 0.18.2, and a timeout may still have delivered it. Open the session and check the session before pasting the ${noun} again.`}
          </Text>
          <View style={styles.row}>
            <Button styles={styles} label={`Copy ${noun}`} onPress={() => void copyBrief(target.text)} />
            <Button styles={styles} label="Open session" onPress={() => open(target.agentId)} />
            <Button styles={styles} label="Close" onPress={() => setStep({ kind: "idle" })} />
          </View>
          {notice ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{notice}</Text> : null}
        </>
      ) : (
        <>
          <Text style={styles.text.heading}>{`Send this ${noun} to a session`}</Text>
          <Text style={styles.text.body}>{`Target: ${name}. Your own login in that session runs it. The message waits for any running turn to end.`}</Text>
          <TextInput accessibilityLabel={decision ? "Prompt to send" : "Brief to send"} editable={false} multiline value={target.text}
            placeholderTextColor={styles.text.muted.color} style={styles.text.brief} />
          <View style={styles.row}>
            <Button styles={styles} label={target.kind === "sending" ? `Sending ${noun}` : `Send ${noun}`} disabled={target.kind === "sending"} onPress={() => void confirm(target)} />
            <Button styles={styles} label="Cancel" disabled={target.kind === "sending"} onPress={() => setStep({ kind: "idle" })} />
          </View>
        </>
      )}
    </View>
  );
}
