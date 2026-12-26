import type { ProjectChoice } from "../shared/projects-contract.ts";

// Settings changes made by switching project. The executable and the person's name stay; everything else belongs to a project.
const FIELDS = ["workspace", "project", "prs", "releases", "repository", "understand", "editorRepository", "editorWorkspacePath"] as const;
export const MAX_REMEMBERED = 32;

export type Selection = Partial<Record<(typeof FIELDS)[number], string>>;
export type Remembered = Selection & { workspace: string; project: string };
export type SwitchSettings = Selection & { executable?: string; decider?: string; remembered?: Remembered[] };

export const selectionKey = (v: Selection | undefined): string | null =>
  v?.workspace && v.project ? `${v.workspace}\0${v.project}` : null;

const pick = (from: Selection): Selection => Object.fromEntries(FIELDS.flatMap((k) => (from[k] ? [[k, from[k]]] : [])));

export function nextSettings(current: SwitchSettings, choice: ProjectChoice): SwitchSettings {
  const chosen = selectionKey(choice);
  const leaving = selectionKey(current);
  const others = (current.remembered ?? []).filter((s) => selectionKey(s) !== chosen && selectionKey(s) !== leaving);
  const remembered = [...(leaving && leaving !== chosen ? [pick(current) as Remembered] : []), ...others].slice(0, MAX_REMEMBERED);
  return { ...(current.executable ? { executable: current.executable } : {}), ...(current.decider ? { decider: current.decider } : {}), ...pick(choice), ...(remembered.length ? { remembered } : {}) };
}

// The records for a Paseo project's folder: the current ones if they are already there, else the first found.
export function choiceForRoot(choices: readonly ProjectChoice[], root: string, current: string | null): ProjectChoice | undefined {
  const here = choices.filter((c) => c.root === root && c.records !== false);
  return here.find((c) => selectionKey(c) === current) ?? here[0];
}

export const SORTS = ["Records first", "Name"] as const;
export type SortMode = (typeof SORTS)[number];
export interface ProjectView { readonly text: string; readonly hideEmpty: boolean; readonly sort: SortMode }
// The switcher is shown with a filter once there are more than this many projects.
export const FILTER_FROM = 4;

const label = (c: ProjectChoice) => (c.name === c.project ? c.project : `${c.name} ${c.project}`);

// Narrows the list by words (every word must appear in the name, id or folder) and puts it in order.
// "Records first" keeps the order the host gave, which already has projects with records first.
export function arrange(choices: readonly ProjectChoice[], view: ProjectView): ProjectChoice[] {
  const words = view.text.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = choices.filter((c) => (!view.hideEmpty || c.records !== false)
    && words.every((w) => `${label(c)} ${c.workspace}`.toLowerCase().includes(w)));
  return view.sort === "Name" ? [...kept].sort((a, b) => label(a).localeCompare(label(b)) || a.workspace.localeCompare(b.workspace)) : kept;
}
