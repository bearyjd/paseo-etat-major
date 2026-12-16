import { basename, dirname, isAbsolute } from "node:path";
import type { ExeReason } from "../shared/errors.ts";
import type { FsLike } from "./fs-like.ts";

export const EXE_BASENAME = "etat-major";
export const MAX_PATH = 4096;
const GROUP_OR_WORLD_WRITABLE = 0o022;

export type ExeCheck =
  | { readonly ok: true; readonly realpath: string; readonly mtimeMs: number; readonly size: number; readonly ino: number }
  | { readonly ok: false; readonly code: "EXE_INVALID" };

const BAD: ExeCheck = { ok: false, code: "EXE_INVALID" };

export function isCleanAbsolute(p: unknown): p is string {
  return typeof p === "string" && p.length > 0 && p.length <= MAX_PATH && !p.includes("\0") && isAbsolute(p) && !p.split("/").includes("..");
}

const STICKY = 0o1000;

// True when `child` equals `parent` or lies under it (any depth). Both must be resolved paths.
export function isInside(child: string, parent: string): boolean {
  const base = parent.endsWith("/") ? parent : `${parent}/`;
  return child === parent || child.startsWith(base);
}

// A directory is trusted when the daemon user or root owns it and others cannot write into it.
// Sticky, root-owned directories (like /tmp) are the one writable exception.
async function dirIsTrusted(fs: FsLike, dir: string, uid: number): Promise<boolean> {
  const st = await fs.stat(dir);
  if (!st.isDirectory() || (st.uid !== uid && st.uid !== 0)) return false;
  if ((st.mode & GROUP_OR_WORLD_WRITABLE) === 0) return true;
  return (st.mode & STICKY) !== 0 && st.uid === 0;
}

function ancestors(path: string): string[] {
  const out: string[] = [];
  for (let d = dirname(path); ; d = dirname(d)) {
    out.push(d);
    if (d === "/") return out;
  }
}

export type ExeDiagnosis =
  | Extract<ExeCheck, { readonly ok: true }>
  | { readonly ok: false; readonly code: "EXE_INVALID"; readonly reason: ExeReason };

const refuse = (reason: ExeReason): ExeDiagnosis => ({ ok: false, code: "EXE_INVALID", reason });

// Validates the configured executable and says which rule refused it. Never throws: any fs failure is a refusal.
// The reason is one of a closed set and carries no path, id or error text.
export async function diagnoseExecutable(path: unknown, deps: { fs: FsLike; uid: number | undefined }): Promise<ExeDiagnosis> {
  if (!isCleanAbsolute(path)) return refuse("BAD_PATH");
  if (basename(path) !== EXE_BASENAME) return refuse("WRONG_NAME");
  // Without the daemon's uid the owner cannot be checked, so nothing can be trusted. Refused, with its own reason.
  if (deps.uid === undefined) return refuse("OWNER_UNKNOWN");
  const { fs } = deps;
  let failure: ExeReason = "NOT_FILE_OR_MISSING";
  try {
    const real = await fs.realpath(path);
    const st = await fs.stat(real);
    if (!st.isFile()) return refuse("NOT_FILE_OR_MISSING");
    if ((st.mode & GROUP_OR_WORLD_WRITABLE) !== 0) return refuse("FILE_WRITABLE");
    if (st.uid !== deps.uid) return refuse("WRONG_OWNER");
    // Every ancestor of both the configured location and the resolved target, up to "/", must be trusted:
    // a writable grandparent lets someone swap the directory below it.
    failure = "UNTRUSTED_DIRECTORY";
    for (const dir of new Set([...ancestors(path), ...ancestors(real)])) {
      if (!(await dirIsTrusted(fs, dir, deps.uid))) return refuse("UNTRUSTED_DIRECTORY");
    }
    return { ok: true, realpath: real, mtimeMs: st.mtimeMs, size: st.size, ino: st.ino };
  } catch {
    return refuse(failure);
  }
}

// The accept/refuse answer alone, without the reason.
export async function validateExecutable(path: unknown, deps: { fs: FsLike; uid: number | undefined }): Promise<ExeCheck> {
  const d = await diagnoseExecutable(path, deps);
  return d.ok ? d : BAD;
}
