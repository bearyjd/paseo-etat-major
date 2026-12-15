// Which records can be switched to: the selections already in settings, then the Paseo projects
// whose folders hold État-major records. Reads directory names only; never follows a folder out
// of its project, and runs nothing.
import * as fs from "node:fs/promises";
import { join } from "node:path";
import type { ProjectChoice } from "../shared/projects-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import type { Settings } from "./settings.ts";
import { isInside } from "./validate-exe.ts";
import { isValidProject } from "./validate-input.ts";

export const RECORD_FOLDERS = ["docs/etat-major", "etat-major", "pilot", ""] as const;
export const MAX_CHOICES = 64;
const MAX_ROOTS = 200;
const INPUT_FILES = { prs: "prs.json", releases: "releases.json", understand: "understand.json" } as const;

export interface PaseoProjectFolder {
  readonly rootPath: string;
  readonly name: string;
}

const names = (dir: string) => fs.readdir(dir, { withFileTypes: true }).catch(() => []);

// A project has records when it has a vision, milestones or tasks of its own.
async function projectsIn(dir: string): Promise<string[]> {
  const ids = new Set<string>();
  for (const e of await names(join(dir, "visions"))) {
    if (e.isFile() && e.name.endsWith(".md")) ids.add(e.name.slice(0, -3));
  }
  for (const kind of ["milestones", "tasks"]) {
    for (const e of await names(join(dir, kind))) if (e.isDirectory()) ids.add(e.name);
  }
  return [...ids].filter(isValidProject).sort();
}

async function discover(folder: PaseoProjectFolder): Promise<ProjectChoice[]> {
  const root = await fs.realpath(folder.rootPath).catch(() => null);
  if (root === null) return [];
  for (const sub of RECORD_FOLDERS) {
    const dir = await fs.realpath(join(root, sub)).catch(() => null);
    if (dir === null || !isInside(dir, root)) continue;
    const ids = await projectsIn(dir);
    if (ids.length === 0) continue;
    const inputs: Partial<Record<keyof typeof INPUT_FILES, string>> = {};
    for (const [key, file] of Object.entries(INPUT_FILES) as [keyof typeof INPUT_FILES, string][]) {
      const stat = await fs.lstat(join(dir, file)).catch(() => null);
      if (stat?.isFile()) inputs[key] = join(dir, file);
    }
    const name = sanitizeText(folder.name, CAPS.title);
    return ids.map((project) => ({ project, name, workspace: dir, root: folder.rootPath, ...inputs }));
  }
  return [];
}

export async function listProjects(folders: readonly PaseoProjectFolder[], settings: Settings): Promise<ProjectChoice[]> {
  const found: ProjectChoice[] = [];
  for (const folder of folders.slice(0, MAX_ROOTS)) found.push(...(await discover(folder)));

  const choices = new Map<string, ProjectChoice>();
  const current = settings.workspace && settings.project ? [{ ...settings, workspace: settings.workspace, project: settings.project }] : [];
  for (const saved of [...current, ...(settings.remembered ?? [])]) {
    const real = await fs.realpath(saved.workspace).catch(() => saved.workspace);
    const key = `${real}\0${saved.project}`;
    if (choices.has(key)) continue;
    const match = found.find((c) => c.workspace === real && c.project === saved.project);
    const { workspace, project, prs, releases, understand, editorRepository, editorWorkspacePath } = saved;
    const extras = Object.fromEntries(Object.entries({ prs, releases, understand, editorRepository, editorWorkspacePath }).filter(([, v]) => v));
    choices.set(key, { project, workspace, name: match?.name ?? project, root: match?.root ?? null, ...extras });
  }
  for (const c of found) {
    const key = `${c.workspace}\0${c.project}`;
    if (!choices.has(key)) choices.set(key, c);
  }
  return [...choices.values()].slice(0, MAX_CHOICES);
}
