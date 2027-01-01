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
// A repository belongs to the project it was named for, so typing another project or workspace drops it unless it is typed too.
export function clean(draft: Draft, base: Draft & { remembered?: unknown }): Draft {
  const moved = (["workspace", "project"] as const).some((k) => base[k] && draft[k] !== undefined && draft[k].trim() !== base[k]);
  const merged = { ...base, ...(moved ? { editorRepository: undefined, editorWorkspacePath: undefined } : {}), ...draft };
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
  const [draft, setDraft] = useState<Draft>({});
  const [saved, setSaved] = useState(false);

  if (state.status === "loading") return <Text style={styles.text.muted}>Loading settings.</Text>;
  if (state.status === "error") {
    return <Text style={styles.text.danger}>{`Settings could not be read. ${sanitizeText(state.error, CAPS.title)}`}</Text>;
  }
  const base: Draft = state.status === "ready" ? state.values : {};
  const set = (k: Field) => (text: string) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [k]: text }));
  };
  const save = async () => {
    setSaved(await state.save(clean(draft, base), state.revision));
  };

  return (
    <View style={styles.loose}>
      <SettingsSection title="État-major settings">
        <SettingsCard>
          <SettingsInput label="Executable" hint="Absolute path to the etat-major command." initialValue={base.executable ?? ""} onChangeText={set("executable")} />
          <FixTemplate styles={styles} lines={PERMISSION_FIX_TEMPLATE} note={PERMISSION_NOTE} />
          <SettingsInput label="Workspace" hint="Absolute path to the workspace directory." initialValue={base.workspace ?? ""} onChangeText={set("workspace")} />
          <SettingsInput label="Project" hint="Project id: lowercase letters, digits and dashes." initialValue={base.project ?? ""} onChangeText={set("project")} />
          <SettingsInput label="Pull requests file" hint="Optional. Absolute path to a recorded pull request JSON file." initialValue={base.prs ?? ""} onChangeText={set("prs")} />
          <SettingsInput label="Releases file" hint="Optional. Absolute path to a recorded releases JSON file." initialValue={base.releases ?? ""} onChangeText={set("releases")} />
          <SettingsInput label="Repository folder" hint="Optional. Absolute path to a local clone of the project's repository. État-major reads its Git history and tags to show what was committed and shipped." initialValue={base.repository ?? ""} onChangeText={set("repository")} />
          <SettingsInput label="Understand recording" hint="Optional. Absolute path to a saved État-major Understand JSON export." initialValue={base.understand ?? ""} onChangeText={set("understand")} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Decisions">
        <SettingsCard>
          <SettingsInput label="Your name" hint="Optional. Recorded on the decisions you make here. In a public repository, everyone can read it." initialValue={base.decider ?? ""} onChangeText={set("decider")} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="GitHub repository of this project">
        <SettingsCard>
          <SettingsInput label="Repository" hint="Optional. GitHub owner/repository, such as owner/repo. Draft pull requests and browser edits for this project go here. Browser edits need a public repository." initialValue={base.editorRepository ?? ""} onChangeText={set("editorRepository")} />
          <SettingsInput label="Workspace folder" hint="Path inside the GitHub repository. Leave empty for its root." initialValue={base.editorWorkspacePath ?? ""} onChangeText={set("editorWorkspacePath")} />
          <PublishingNote styles={styles} revision={state.revision ?? null} />
        </SettingsCard>
      </SettingsSection>
      {state.status === "invalid" ? <Text style={styles.text.warning}>Stored settings were not valid. Saving replaces them.</Text> : null}
      {state.saveError ? <Text style={styles.text.danger}>{sanitizeText(state.saveError, CAPS.title)}</Text> : null}
      {saved ? <Text style={styles.text.success}>Saved.</Text> : null}
      <SettingsAction label="Save" actionLabel={state.saving ? "Saving" : "Save"} disabled={state.saving} onPress={() => void save()} />
      <SettingsAction label="Back to planning" actionLabel="Back" onPress={onDone} />
    </View>
  );
}
