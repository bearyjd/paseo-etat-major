import { usePaseo, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Button } from "./controls.tsx";
import { findTaskSession, setSessionReturn } from "./session-handoff.ts";
import type { Styles } from "./styles.ts";

interface Props {
  readonly hostId: string;
  readonly taskId: string;
  readonly styles: Styles;
  readonly openAgent: PluginHostNavigationActions["openAgent"];
}

export function TaskSessionAction({ hostId, taskId, styles, openAgent }: Props) {
  const { agents } = usePaseo();
  const operation = useRef<symbol | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => () => { operation.current = null; }, []);

  async function open() {
    if (operation.current !== null) return;
    const id = Symbol();
    operation.current = id;
    setBusy(true);
    setMessage(null);
    try {
      const result = await findTaskSession(agents, taskId);
      if (operation.current !== id) return;
      if (result.kind === "found") {
        openAgent({ agentId: result.agentId, serverId: hostId });
        setSessionReturn(hostId, taskId);
      } else {
        setMessage(result.kind === "ambiguous"
          ? "Multiple sessions are linked to this task."
          : "No accessible session is linked to this task.");
      }
    } catch {
      if (operation.current === id) setMessage("Could not open the linked session. Try again.");
    } finally {
      if (operation.current === id) {
        operation.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <View style={styles.tight}>
      <Button styles={styles} label={busy ? "Looking for linked session" : "Open linked session"} disabled={busy} onPress={() => void open()} />
      {message ? <Text accessibilityRole="alert" style={styles.text.warning}>{message}</Text> : null}
    </View>
  );
}
