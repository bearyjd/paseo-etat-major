import { test } from "node:test";
import assert from "node:assert/strict";
import { basename, dirname } from "node:path";
import { EXE_REASONS, ExeReason } from "../shared/errors.ts";
import { PlanningResult, DiscoverResult, status } from "../shared/contracts.ts";
import { diagnoseExecutable, isCleanAbsolute, validateExecutable } from "../server/validate-exe.ts";
import { createRunner } from "../server/runner.ts";
import { createPlugin } from "../server/plugin.ts";
import { errorView } from "../client/view-model.ts";
import { discoverErrorView } from "../client/discover-view-model.ts";
import { fakeFs, type Entry } from "./fake-fs.ts";
import { EXE, SETTINGS, WS, goodEntries, harness, okScript } from "./runner-harness.ts";
import { fakeServer } from "./fake-server.ts";

const UID = 1000;
const good = (): Record<string, Entry> => ({
  "/opt/venv": { kind: "dir" },
  "/opt/venv/bin": { kind: "dir" },
  "/opt/venv/bin/etat-major": { kind: "file", mode: 0o755, mtimeMs: 42 },
});
const diag = (entries: Record<string, Entry>, path: unknown, uid: number | undefined = UID) => diagnoseExecutable(path, { fs: fakeFs(entries), uid });
const reasonOf = async (entries: Record<string, Entry>, path: unknown, uid: number | undefined = UID) => {
  const r = await diag(entries, path, uid);
  assert.equal(r.ok, false);
  return r.ok ? null : r.reason;
};

test("the reason set is closed and ordered", () => {
  assert.deepEqual([...EXE_REASONS], ["BAD_PATH", "WRONG_NAME", "NOT_FILE_OR_MISSING", "WRONG_OWNER", "OWNER_UNKNOWN", "FILE_WRITABLE", "UNTRUSTED_DIRECTORY", "INSIDE_WORKSPACE", "WILL_NOT_START"]);
  assert.equal(ExeReason.safeParse("/home/me/etat-major").success, false);
});

test("each reason maps to its failing condition", async () => {
  for (const p of ["etat-major", "./bin/etat-major", "", "/opt/venv/../venv/bin/etat-major", "/opt/a\0/etat-major", `/${"a".repeat(4100)}/etat-major`, undefined, 7, null]) {
    assert.equal(await reasonOf(good(), p), "BAD_PATH", String(p));
  }
  assert.equal(await reasonOf({ ...good(), "/opt/venv/bin/other": { kind: "file" } }, "/opt/venv/bin/other"), "WRONG_NAME");
  const noUid = await diagnoseExecutable("/opt/venv/bin/etat-major", { fs: fakeFs(good()), uid: undefined });
  assert.deepEqual(noUid, { ok: false, code: "EXE_INVALID", reason: "OWNER_UNKNOWN" }, "no daemon uid");
  assert.notEqual(noUid.ok ? "" : noUid.reason, "WRONG_OWNER", "an unknown daemon user is not reported as another owner");
  assert.equal(await reasonOf(good(), "/nope/etat-major"), "NOT_FILE_OR_MISSING", "missing");
  assert.equal(await reasonOf({ ...good(), "/opt/venv/bin/etat-major": { kind: "dir" } }, "/opt/venv/bin/etat-major"), "NOT_FILE_OR_MISSING", "directory");
  const dangling = { ...good(), "/h": { kind: "dir" }, "/h/etat-major": { kind: "link", target: "/gone" } } as Record<string, Entry>;
  assert.equal(await reasonOf(dangling, "/h/etat-major"), "NOT_FILE_OR_MISSING", "dangling link");
  for (const mode of [0o775, 0o757, 0o777, 0o722]) {
    assert.equal(await reasonOf({ ...good(), "/opt/venv/bin/etat-major": { kind: "file", mode } }, "/opt/venv/bin/etat-major"), "FILE_WRITABLE", mode.toString(8));
  }
  assert.equal(await reasonOf({ ...good(), "/opt/venv/bin/etat-major": { kind: "file", mode: 0o755, uid: 2000 } }, "/opt/venv/bin/etat-major"), "WRONG_OWNER");
  // A writable and foreign-owned file: the writable rule is checked first, as before.
  assert.equal(await reasonOf({ ...good(), "/opt/venv/bin/etat-major": { kind: "file", mode: 0o777, uid: 2000 } }, "/opt/venv/bin/etat-major"), "FILE_WRITABLE");
  assert.equal(await reasonOf({ ...good(), "/opt/venv/bin": { kind: "dir", mode: 0o777 } }, "/opt/venv/bin/etat-major"), "UNTRUSTED_DIRECTORY", "writable parent");
  assert.equal(await reasonOf({ ...good(), "/opt": { kind: "dir", uid: 2000 } }, "/opt/venv/bin/etat-major"), "UNTRUSTED_DIRECTORY", "foreign-owned grandparent");
  assert.equal(await reasonOf({ ...good(), "/": { kind: "dir", mode: 0o777 } }, "/opt/venv/bin/etat-major"), "UNTRUSTED_DIRECTORY", "writable root");
  const viaLink = { ...good(), "/shared": { kind: "dir", mode: 0o777 }, "/shared/etat-major": { kind: "link", target: "/opt/venv/bin/etat-major" } } as Record<string, Entry>;
  assert.equal(await reasonOf(viaLink, "/shared/etat-major"), "UNTRUSTED_DIRECTORY", "link in a writable directory");
});

test("a throwing filesystem gives a reason from the stage it failed in, without its message", async () => {
  const secret = "/home/alice/.secret EACCES uid=1234";
  const base = fakeFs(good());
  const throwing = (on: "realpath" | "stat", afterFile: boolean): typeof base => {
    let statCalls = 0;
    return {
      ...base,
      realpath: (p: string) => (on === "realpath" ? Promise.reject(new Error(secret)) : base.realpath(p)),
      stat: (p: string) => (on === "stat" && (!afterFile || ++statCalls > 1) ? Promise.reject(new Error(secret)) : base.stat(p)),
    } as typeof base;
  };
  const run = (fs: typeof base) => diagnoseExecutable("/opt/venv/bin/etat-major", { fs, uid: UID });
  assert.deepEqual(await run(throwing("realpath", false)), { ok: false, code: "EXE_INVALID", reason: "NOT_FILE_OR_MISSING" });
  assert.deepEqual(await run(throwing("stat", false)), { ok: false, code: "EXE_INVALID", reason: "NOT_FILE_OR_MISSING" });
  const dirFail = await run(throwing("stat", true));
  assert.deepEqual(dirFail, { ok: false, code: "EXE_INVALID", reason: "UNTRUSTED_DIRECTORY" });
  for (const r of [await run(throwing("realpath", false)), dirFail]) assert.equal(JSON.stringify(r).includes("alice"), false);
});

test("a refusal carries exactly code and a reason from the closed set, whatever the path says", async () => {
  const hostile = ["/home/alice/etat-major", "/srv/bob‮/etat-major", "/x/../etat-major", "/opt/venv/bin/etat-major-secret-uid-0"];
  for (const p of hostile) {
    const r = await diag(good(), p);
    assert.equal(r.ok, false);
    assert.deepEqual(Object.keys(r).sort(), ["code", "ok", "reason"]);
    assert.ok((EXE_REASONS as readonly string[]).includes((r as { reason: string }).reason));
  }
});

// The original validateExecutable, copied verbatim, as the reference for accept/refuse.
const GOW = 0o022;
const legacyTrusted = async (fs: ReturnType<typeof fakeFs>, dir: string, uid: number): Promise<boolean> => {
  const st = await fs.stat(dir);
  if (!st.isDirectory() || (st.uid !== uid && st.uid !== 0)) return false;
  if ((st.mode & GOW) === 0) return true;
  return (st.mode & 0o1000) !== 0 && st.uid === 0;
};
const legacyAncestors = (path: string): string[] => {
  const out: string[] = [];
  for (let d = dirname(path); ; d = dirname(d)) {
    out.push(d);
    if (d === "/") return out;
  }
};
async function legacyOk(path: unknown, fs: ReturnType<typeof fakeFs>, uid: number | undefined): Promise<boolean> {
  if (!isCleanAbsolute(path) || basename(path) !== "etat-major" || uid === undefined) return false;
  try {
    const real = await fs.realpath(path);
    const st = await fs.stat(real);
    if (!st.isFile() || (st.mode & GOW) !== 0 || st.uid !== uid) return false;
    for (const dir of new Set([...legacyAncestors(path), ...legacyAncestors(real)])) if (!(await legacyTrusted(fs, dir, uid))) return false;
    return true;
  } catch {
    return false;
  }
}

test("accept/refuse is identical to the original check over a matrix of inputs", async () => {
  const fileModes = [0o755, 0o700, 0o775, 0o757, 0o666];
  const fileUids = [1000, 0, 2000];
  const dirSpecs: Array<Entry | undefined> = [undefined, { kind: "dir", mode: 0o777 }, { kind: "dir", mode: 0o1777, uid: 0 }, { kind: "dir", mode: 0o1777 }, { kind: "dir", uid: 2000 }, { kind: "dir", uid: 0 }, { kind: "dir", mode: 0o775 }];
  const paths = ["/p/q/etat-major", "/p/q/other", "p/q/etat-major", "/p/q/../q/etat-major", "/l/etat-major", "/missing/etat-major"];
  let accepted = 0;
  let refused = 0;
  for (const mode of fileModes) for (const uid of fileUids) for (const gp of dirSpecs) for (const par of dirSpecs) for (const root of [undefined, { kind: "dir", mode: 0o777 } as Entry]) for (const daemon of [1000, 0, undefined]) for (const path of paths) {
    const entries: Record<string, Entry> = {
      ...(root ? { "/": root } : {}),
      ...(gp ? { "/p": gp } : {}),
      ...(par ? { "/p/q": par } : {}),
      "/p/q/etat-major": { kind: "file", mode, uid },
      "/p/q/other": { kind: "file" },
      "/l": { kind: "dir" },
      "/l/etat-major": { kind: "link", target: "/p/q/etat-major" },
    };
    const want = await legacyOk(path, fakeFs(entries), daemon);
    const got = await validateExecutable(path, { fs: fakeFs(entries), uid: daemon });
    const dg = await diagnoseExecutable(path, { fs: fakeFs(entries), uid: daemon });
    assert.equal(got.ok, want, `validate ${path} ${mode.toString(8)} ${uid} ${JSON.stringify([gp, par, root, daemon])}`);
    assert.equal(dg.ok, want, `diagnose ${path}`);
    assert.deepEqual(got.ok ? got : { ok: false, code: "EXE_INVALID" }, got, "validateExecutable keeps its old shape");
    if (want) accepted++; else refused++;
  }
  assert.ok(accepted > 20 && refused > 1000, `${accepted} accepted, ${refused} refused`);
});

test("the runner reports a reason for each refusal and nothing else", async () => {
  const withExe = (patch: Record<string, Entry>) => ({ ...goodEntries(), ...patch });
  const cases: Array<[string, Record<string, Entry>, string, (typeof EXE_REASONS)[number]]> = [
    ["relative", goodEntries(), "rel/etat-major", "BAD_PATH"],
    ["name", withExe({ "/opt/venv/bin/other": { kind: "file", mode: 0o755 } }), "/opt/venv/bin/other", "WRONG_NAME"],
    ["missing", goodEntries(), "/opt/venv/bin/nope/etat-major", "NOT_FILE_OR_MISSING"],
    ["writable", withExe({ [EXE]: { kind: "file", mode: 0o777 } }), EXE, "FILE_WRITABLE"],
    ["owner", withExe({ [EXE]: { kind: "file", mode: 0o755, uid: 2000 } }), EXE, "WRONG_OWNER"],
    ["dir", withExe({ "/opt/venv/bin": { kind: "dir", mode: 0o777 } }), EXE, "UNTRUSTED_DIRECTORY"],
    ["workspace", withExe({ "/srv/ws/tools": { kind: "dir" }, "/srv/ws/tools/etat-major": { kind: "file", mode: 0o755 } }), "/srv/ws/tools/etat-major", "INSIDE_WORKSPACE"],
  ];
  for (const [name, entries, executable, reason] of cases) {
    const h = harness(okScript, entries);
    const expected = { ok: false, code: "EXE_INVALID", reason };
    assert.deepEqual(await createRunner(h.deps).exportPlanning({ ...SETTINGS, executable }), expected, name);
    assert.deepEqual(await createRunner(harness(okScript, entries).deps).exportDiscover({ ...SETTINGS, executable }), expected, `${name} discover`);
    assert.equal(h.calls.length, 0, `${name}: nothing spawned`);
    assert.equal(PlanningResult.safeParse(expected).success, true);
    assert.equal(DiscoverResult.safeParse(expected).success, true);
  }
});

test("an executable that passes the checks but cannot start is WILL_NOT_START", async () => {
  const h = harness(() => ({ code: "ENOENT" }));
  assert.deepEqual(await createRunner(h.deps).exportPlanning(SETTINGS), { ok: false, code: "EXE_INVALID", reason: "WILL_NOT_START" });
  // Other failures keep their codes and carry no reason.
  const exit1 = harness(() => ({ code: 1, stderr: "/home/alice/boom" }));
  assert.deepEqual(await createRunner(exit1.deps).exportPlanning(SETTINGS), { ok: false, code: "VERSION_UNSUPPORTED" });
  const ws = harness(okScript, { ...goodEntries(), [WS]: { kind: "file" } });
  assert.deepEqual(await createRunner(ws.deps).exportPlanning(SETTINGS), { ok: false, code: "WORKSPACE_INVALID" });
});

test("status carries lastErrorReason only for an EXE_INVALID failure, and the RPC contract rejects anything else", async () => {
  const mk = (entries: Record<string, Entry>) => {
    const h = harness(okScript, entries);
    const s = fakeServer({ executable: EXE, workspace: WS, project: "harbor" });
    createPlugin(s.ctx as never, createRunner(h.deps));
    return s;
  };
  const s = mk({ ...goodEntries(), [EXE]: { kind: "file", mode: 0o777 } });
  assert.deepEqual(await s.call("etat-major.planning.get"), { ok: false, code: "EXE_INVALID", reason: "FILE_WRITABLE" });
  const st = await s.call("etat-major.status.get");
  assert.deepEqual({ lastError: st.lastError, lastErrorReason: st.lastErrorReason }, { lastError: "EXE_INVALID", lastErrorReason: "FILE_WRITABLE" });
  const okServer = mk(goodEntries());
  await okServer.call("etat-major.planning.get");
  assert.equal("lastErrorReason" in (await okServer.call("etat-major.status.get")), false);
  const bad = { ok: false, code: "EXE_INVALID", reason: "/home/alice/etat-major" };
  assert.equal(PlanningResult.safeParse(bad).success, false);
  assert.equal(DiscoverResult.safeParse(bad).success, false);
  assert.equal(status.output.safeParse({ version: "1", configured: true, lastError: "EXE_INVALID", lastErrorReason: "uid 0" }).success, false);
  // An older host's reply without a reason is still valid.
  assert.equal(PlanningResult.safeParse({ ok: false, code: "EXE_INVALID" }).success, true);
});

test("the client shows a distinct, fixed sentence and hint per reason", () => {
  const seen = new Set<string>();
  const general = errorView("EXE_INVALID");
  for (const reason of EXE_REASONS) {
    const v = errorView("EXE_INVALID", reason);
    assert.notDeepEqual(v, general, reason);
    assert.equal(seen.has(v.sentence), false, `${reason} sentence is unique`);
    seen.add(v.sentence);
    assert.deepEqual(discoverErrorView("EXE_INVALID", reason), v, `${reason} in Discover`);
    assert.equal(/[A-Za-z]:\\|\/home\/|\/usr\/|\/opt\/|uid|EACCES|ENOENT/.test(v.sentence + v.hint), false, reason);
  }
  assert.match(errorView("EXE_INVALID", "UNTRUSTED_DIRECTORY").sentence, /parent directory of the executable is writable by others or owned by another user/);
  // Unknown, absent or hostile reasons, and reasons on other codes, show the general text.
  for (const r of [undefined, "", "NOPE", "constructor", "__proto__", "/home/alice/x"]) assert.deepEqual(errorView("EXE_INVALID", r), general, String(r));
  assert.deepEqual(errorView("BUSY", "WRONG_OWNER"), errorView("BUSY"));
});

test("the general EXE_INVALID hint no longer says the executable must be inside a venv", () => {
  const hint = errorView("EXE_INVALID").hint;
  assert.equal(/inside a venv/.test(hint), false);
  assert.match(hint, /user-site packages are not loaded/);
});
