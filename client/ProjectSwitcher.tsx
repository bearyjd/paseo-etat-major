import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { projectsList, type ProjectChoice, type ProjectList } from "../shared/projects-contract.ts";
import { Button } from "./controls.tsx";
import { choiceForRoot, nextSettings, selectionKey } from "./project-switch.ts";
import { clientSettings } from "./settings-def.ts";
import type { Styles } from "./styles.ts";

// A "this workspace" request is acted on once; reopening the screen later must not switch back.
const handled = new Set<string>();

export interface SwitchRequest {
  readonly root: string;
  readonly at: string;
}

export function ProjectSwitcher({ styles, disabled, request }: { styles: Styles; disabled: boolean; request: SwitchRequest | null }) {
  const state = useSettings(clientSettings);
  const listRpc = useRpc(projectsList);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ProjectList | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);

  const values = state.status === "ready" ? state.values : null;
  const current = values ? selectionKey(values) : null;

  const load = async (): Promise<ProjectList> => {
    const next = await listRpc({}).catch((): ProjectList => ({ ok: false }));
    setList(next);
    return next;
  };

  const choose = async (choice: ProjectChoice) => {
    if (state.status !== "ready" || busy.current) return;
    if (selectionKey(choice) === selectionKey(state.values)) return setOpen(false);
    busy.current = true;
    const saved = await state.save(nextSettings(state.values, choice), state.revision).catch(() => false);
    busy.current = false;
    setOpen(!saved);
    setNotice(saved ? null : "Could not switch. Try again.");
  };

  // Acts on the latest settings once they have loaded.
  const ready = state.status === "ready";
  useEffect(() => {
    if (!request || !ready || disabled || handled.has(request.at)) return;
    handled.add(request.at);
    void load().then((next) => {
      if (!next.ok) return setNotice("Could not list projects.");
      const found = choiceForRoot(next.choices, request.root, current);
      if (!found) return setNotice("No État-major records were found in this workspace's project.");
      void choose(found);
    });
  }, [request?.at, ready, disabled]);

  if (!values?.executable) return null;
  return (
    <View style={styles.tight}>
      <View style={styles.row}>
        <Button styles={styles} label={open ? "Close projects" : "Switch project"} disabled={disabled}
          onPress={() => { setNotice(null); setOpen(!open); if (!open) { setList(null); void load(); } }} />
      </View>
      {notice ? <Text style={styles.text.warning}>{notice}</Text> : null}
      {!open ? null : list === null ? <Text style={styles.text.muted}>Looking through your Paseo projects.</Text>
        : !list.ok ? <Text style={styles.text.warning}>Could not list projects.</Text>
        : (
          <View style={styles.tight}>
            {list.paseoUnavailable ? <Text style={styles.text.warning}>Paseo did not list its projects, so only saved selections are shown.</Text> : null}
            {list.choices.length === 0 ? <Text style={styles.text.muted}>No Paseo project has État-major records yet.</Text> : null}
            {list.choices.map((choice) => {
              const selected = selectionKey(choice) === current;
              return (
                <View key={selectionKey(choice)!} style={styles.card}>
                  <Text style={styles.text.strong}>{choice.name === choice.project ? choice.project : `${choice.name} · ${choice.project}`}</Text>
                  <Text style={styles.text.muted}>{choice.workspace}</Text>
                  {selected ? <Text style={styles.text.muted}>Showing now</Text> : (
                    <View style={styles.row}>
                      <Button styles={styles} label={`Show ${choice.project}`} disabled={disabled} onPress={() => void choose(choice)} />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
    </View>
  );
}
