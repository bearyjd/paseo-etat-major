import type { ProjectChoice } from "../shared/projects-contract.ts";

// Settings changes made by switching project. The executable stays; everything else belongs to a project.
const FIELDS = ["workspace", "project", "prs", "releases", "understand", "editorRepository", "editorWorkspacePath"] as const;
export const MAX_REMEMBERED = 32;

export type Selection = Partial<Record<(typeof FIELDS)[number], string>>;
export type Remembered = Selection & { workspace: string; project: string };
export type SwitchSettings = Selection & { executable?: string; remembered?: Remembered[] };

export const selectionKey = (v: Selection | undefined): string | null =>
  v?.workspace && v.project ? `${v.workspace}\0${v.project}` : null;

const pick = (from: Selection): Selection => Object.fromEntries(FIELDS.flatMap((k) => (from[k] ? [[k, from[k]]] : [])));

export function nextSettings(current: SwitchSettings, choice: ProjectChoice): SwitchSettings {
  const chosen = selectionKey(choice);
  const leaving = selectionKey(current);
  const others = (current.remembered ?? []).filter((s) => selectionKey(s) !== chosen && selectionKey(s) !== leaving);
  const remembered = [...(leaving && leaving !== chosen ? [pick(current) as Remembered] : []), ...others].slice(0, MAX_REMEMBERED);
  return { ...(current.executable ? { executable: current.executable } : {}), ...pick(choice), ...(remembered.length ? { remembered } : {}) };
}

// The records for a Paseo project's folder: the current ones if they are already there, else the first found.
export function choiceForRoot(choices: readonly ProjectChoice[], root: string, current: string | null): ProjectChoice | undefined {
  const here = choices.filter((c) => c.root === root && c.records !== false);
  return here.find((c) => selectionKey(c) === current) ?? here[0];
}
