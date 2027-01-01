import { useState } from "react";
import { Text, View } from "react-native";
import { useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection } from "@getpaseo/plugin/client/ui";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { clientSettings } from "./settings-def.ts";
import { FixTemplate } from "./FixTemplate.tsx";
import { PERMISSION_FIX_TEMPLATE } from "./view-model.ts";
import { PublishingNote } from "./PublishingNote.tsx";
import type { Styles } from "./styles.ts";

type Draft = {
  executable?: string; workspace?: string; project?: string; prs?: string; releases?: string; repository?: string; understand?: string;
  editorRepository?: string; editorWorkspacePath?: string; decider?: string;
};
type Field = keyof Draft;

// Empty fields are dropped so the saved document only holds what was typed.
// Projects remembered by the switcher are not typed here and are carried over unchanged.
// A repository belongs to the project it was named for. Another project or workspace starts without one.
const moved = (draft: Draft, base: Draft): boolean =>
  (["workspace", "project"] as const).some((k) => base[k] && draft[k] !== undefined && draft[k].trim() !== base[k]);
const selectionOf = (v: Draft): string => `${v.workspace ?? ""}\0${v.project ?? ""}`;
const withoutRepository = ({ editorRepository: _r, editorWorkspacePath: _w, ...rest }: Draft): Draft => rest;
const mergedWith = (draft: Draft, base: Draft): Draft =>
  ({ ...base, ...(moved(draft, base) ? { editorRepository: undefined, editorWorkspacePath: undefined } : {}), ...draft });

export function clean(draft: Draft, base: Draft & { remembered?: unknown }): Draft {
  const merged = mergedWith(draft, base);
  const out: Draft & { remembered?: unknown } = base.remembered ? { remembered: base.remembered } : {};
  for (const k of ["executable", "workspace", "project", "prs", "releases", "repository", "understand", "editorRepository", "editorWorkspacePath", "decider"] as const) {
    const v = merged[k]?.trim();
    if (v) out[k] = v;
  }
  return out;
}

// Fixed text: shown whether or not the executable was refused, because Settings does not know the refusal reason.
const PERMISSION_NOTE = "If the executable is refused because others can write to it or to a folder above it, run these in your own terminal on the host, as the user that runs the Paseo daemon. Nothing here runs them for you.";

export function SettingsPage({ styles, onDone }: { styles: Styles; onDone: () => void }) {
  const state = useSettings(clientSettings);
  const [typed, setDraft] = useState<Draft>({});
  // The saved selection that a typed repository or folder was meant for, and how often typed ones were dropped.
  const [typedFor, setTypedFor] = useState("");
  const [dropped, setDropped] = useState(0);
  const [saved, setSaved] = useState(false);

  if (state.status === "loading") return <Text style={styles.text.muted}>Loading settings.</Text>;
  if (state.status === "error") {
    return <Text style={styles.text.danger}>{`Settings could not be read. ${sanitizeText(state.error, CAPS.title)}`}</Text>;
  }
  const base: Draft = state.status === "ready" ? state.values : {};
  // Another device can switch the project while a repository is being typed here; what was typed is then not for it.
  const own = (d: Draft): Draft => (typedFor === selectionOf(base) ? d : withoutRepository(d));
  const draft = own(typed);
  const set = (k: Field) => (text: string) => {
    setSaved(false);
    const moves = k === "workspace" || k === "project";
    if (moves) setDropped((n) => n + 1);
    if (k === "editorRepository" || k === "editorWorkspacePath") setTypedFor(selectionOf(base));
    setDraft((d) => ({ ...(moves ? withoutRepository(d) : own(d)), [k]: text }));
  };
  const save = async () => {
    const sent = draft;
    const ok = await state.save(clean(sent, base), state.revision);
    // What was saved is no longer an edit, so a later change of project cannot carry it along. Text typed meanwhile stays.
    if (ok) setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => sent[k as Field] !== v)));
    setSaved(ok);
  };

  // The fields read their value when they mount, so they mount again when it changes from outside: after a save, and for the
  // repository also when another project is typed. What is on screen is then always what Save writes.
  const shown = mergedWith(draft, base);
  const revision = String(state.revision ?? "");
  return (
    <View style={styles.loose}>
      <SettingsSection title="État-major settings">
        <SettingsCard key={`records-${revision}`}>
          <SettingsInput label="Executable" hint="Absolute path to the etat-major command." initialValue={shown.executable ?? ""} onChangeText={set("executable")} />
          <FixTemplate styles={styles} lines={PERMISSION_FIX_TEMPLATE} note={PERMISSION_NOTE} />
          <SettingsInput label="Workspace" hint="Absolute path to the workspace directory." initialValue={shown.workspace ?? ""} onChangeText={set("workspace")} />
          <SettingsInput label="Project" hint="Project id: lowercase letters, digits and dashes." initialValue={shown.project ?? ""} onChangeText={set("project")} />
          <SettingsInput label="Pull requests file" hint="Optional. Absolute path to a recorded pull request JSON file." initialValue={shown.prs ?? ""} onChangeText={set("prs")} />
          <SettingsInput label="Releases file" hint="Optional. Absolute path to a recorded releases JSON file." initialValue={shown.releases ?? ""} onChangeText={set("releases")} />
          <SettingsInput label="Repository folder" hint="Optional. Absolute path to a local clone of the project's repository. État-major reads its Git history and tags to show what was committed and shipped." initialValue={shown.repository ?? ""} onChangeText={set("repository")} />
          <SettingsInput label="Understand recording" hint="Optional. Absolute path to a saved État-major Understand JSON export." initialValue={shown.understand ?? ""} onChangeText={set("understand")} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Decisions">
        <SettingsCard key={`name-${revision}`}>
          <SettingsInput label="Your name" hint="Optional. Recorded on the decisions you make here. In a public repository, everyone can read it." initialValue={shown.decider ?? ""} onChangeText={set("decider")} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="GitHub repository of this project">
        <SettingsCard key={`repository-${revision}-${dropped}`}>
          <SettingsInput label="Repository" hint="Optional. GitHub owner/repository, such as owner/repo. Draft pull requests and browser edits for this project go here. Browser edits need a public repository." initialValue={shown.editorRepository ?? ""} onChangeText={set("editorRepository")} />
          <SettingsInput label="Workspace folder" hint="Path inside the GitHub repository. Leave empty for its root." initialValue={shown.editorWorkspacePath ?? ""} onChangeText={set("editorWorkspacePath")} />
        </SettingsCard>
        <PublishingNote styles={styles} revision={state.revision ?? null} />
      </SettingsSection>
      {state.status === "invalid" ? <Text style={styles.text.warning}>Stored settings were not valid. Saving replaces them.</Text> : null}
      {state.saveError ? <Text style={styles.text.danger}>{sanitizeText(state.saveError, CAPS.title)}</Text> : null}
      {saved ? <Text style={styles.text.success}>Saved.</Text> : null}
      <SettingsAction label="Save" actionLabel={state.saving ? "Saving" : "Save"} disabled={state.saving} onPress={() => void save()} />
      <SettingsAction label="Back to planning" actionLabel="Back" onPress={onDone} />
    </View>
  );
}
