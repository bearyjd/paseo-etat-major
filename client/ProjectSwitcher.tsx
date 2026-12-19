import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { projectsList, type ProjectChoice, type ProjectList } from "../shared/projects-contract.ts";
import { Button } from "./controls.tsx";
import { FILTER_FROM, SORTS, arrange, choiceForRoot, nextSettings, selectionKey, type SortMode } from "./project-switch.ts";
import { clientSettings } from "./settings-def.ts";
import type { Styles } from "./styles.ts";

// A "this workspace" request is acted on once, and only while fresh: a reload that restores the
// screen's address must not switch back.
export const REQUEST_MS = 30_000;
const handled = new Set<string>();
// Requests that were fresh when first seen. A slow first load must not expire them.
const fresh = new Set<string>();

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
  const [text, setText] = useState("");
  const [hideEmpty, setHideEmpty] = useState(false);
  const [sort, setSort] = useState<SortMode>("Records first");
  const busy = useRef(false);

  // Read after waiting for the list, when the settings may have moved on.
  const latest = useRef(state);
  latest.current = state;

  const values = state.status === "ready" ? state.values : null;
  const current = values ? selectionKey(values) : null;

  const load = async (): Promise<ProjectList> => {
    const next = await listRpc({}).catch((): ProjectList => ({ ok: false }));
    setList(next);
    return next;
  };

  const choose = async (choice: ProjectChoice) => {
    const now = latest.current;
    if (now.status !== "ready" || busy.current) return;
    if (selectionKey(choice) === selectionKey(now.values)) return setOpen(false);
    busy.current = true;
    const saved = await now.save(nextSettings(now.values, choice), now.revision).catch(() => false);
    busy.current = false;
    setOpen(!saved);
    setNotice(saved ? null : "Could not switch. Try again.");
  };

  // Acts on the latest settings once they have loaded.
  const ready = state.status === "ready";
  useEffect(() => {
    if (!request || handled.has(request.at)) return;
    if (Date.now() - Number(request.at) < REQUEST_MS) fresh.add(request.at);
    if (!ready || disabled || !fresh.has(request.at)) return;
    handled.add(request.at);
    void load().then((next) => {
      if (!next.ok) return setNotice("Could not list projects.");
      const now = latest.current;
      const found = choiceForRoot(next.choices, request.root, now.status === "ready" ? selectionKey(now.values) : null);
      if (!found) return setNotice("No État-major records were found in this workspace's project.");
      void choose(found);
    });
  }, [request?.at, ready, disabled]);

  if (!values?.executable) return null;
  // Without the filter controls there is nothing to clear a leftover filter with.
  const shown = !list?.ok ? [] : list.choices.length >= FILTER_FROM ? arrange(list.choices, { text, hideEmpty, sort }) : list.choices;
  return (
    <View style={styles.tight}>
      <View style={styles.row}>
        <Button styles={styles} label={open ? "Close projects" : "Switch project"} disabled={disabled}
          onPress={() => { setNotice(null); setOpen(!open); if (!open) { setList(null); void load(); } }} />
      </View>
      {disabled ? <Text style={styles.text.muted}>Waiting for the export to finish.</Text> : null}
      {notice ? <Text style={styles.text.warning}>{notice}</Text> : null}
      {!open ? null : list === null ? <Text style={styles.text.muted}>Looking through your Paseo projects.</Text>
        : !list.ok ? <Text style={styles.text.warning}>Could not list projects.</Text>
        : (
          <View style={styles.tight}>
            {list.paseoUnavailable ? <Text style={styles.text.warning}>Paseo did not list its projects, so only saved selections are shown.</Text> : null}
            {list.choices.length === 0 ? <Text style={styles.text.muted}>No Paseo projects found.</Text> : null}
            {list.choices.length >= FILTER_FROM ? (
              <View style={styles.tight}>
                <TextInput accessibilityLabel="Filter projects" placeholder="Filter by name or folder" placeholderTextColor={styles.text.muted.color}
                  maxLength={100} value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} style={[styles.reviewInput, styles.text.body]} />
                <View style={styles.row}>
                  {SORTS.map((mode) => <Button key={mode} styles={styles} label={mode === sort ? `Sorted: ${mode}` : `Sort: ${mode}`} disabled={mode === sort} onPress={() => setSort(mode)} />)}
                  <Button styles={styles} label={hideEmpty ? "Show projects without records" : "Hide projects without records"} onPress={() => setHideEmpty(!hideEmpty)} />
                </View>
                <Text style={styles.text.muted}>{`Listing ${shown.length} of ${list.choices.length} projects`}</Text>
              </View>
            ) : null}
            {shown.length === 0 && list.choices.length > 0 ? <Text style={styles.text.muted}>No project matches. Clear the filter to see them all.</Text> : null}
            {shown.map((choice) => {
              const selected = selectionKey(choice) === current;
              return (
                <View key={selectionKey(choice)!} style={styles.card}>
                  <Text style={styles.text.strong}>{choice.name === choice.project ? choice.project : `${choice.name} · ${choice.project}`}</Text>
                  <Text style={styles.text.muted}>{choice.workspace}</Text>
                  {choice.records === false ? <Text style={styles.text.muted}>No État-major records yet. The board stays empty until this folder has some.</Text> : null}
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
