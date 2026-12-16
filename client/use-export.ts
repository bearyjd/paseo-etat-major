import { useCallback, useEffect, useRef, useState } from "react";
import type { ErrorCode, ExeReason } from "../shared/errors.ts";
import type { ArchitectureEvidence } from "../shared/understand-schema.ts";
import { LOAD_ERROR_VIEW, settleLoad, type ErrorView, type Loaded } from "./view-model.ts";

type Snapshot<D> = { data: D; exportedAt: string; version: string; architectureEvidence?: ArchitectureEvidence | undefined };
type Reply<D> = ({ ok: true } & Snapshot<D>) | { ok: false; code: ErrorCode; reason?: ExeReason | undefined };

export interface ExportSource<D, T> {
  readonly get: () => Promise<Reply<D>>;
  readonly refresh: () => Promise<Reply<D>>;
  readonly build: (input: Snapshot<D>) => T;
  readonly errorFor: (code: ErrorCode, reason?: string) => ErrorView;
  readonly onRunningChange?: (running: boolean) => void;
  // Called with the new state before it is drawn.
  readonly onSettled?: (next: Loaded<T>, prev: Loaded<T>) => void;
}

// Loads one export when mounted; run(true) is the only forced refresh.
export function useExport<D, T>(source: ExportSource<D, T>, paused = false) {
  const latest = useRef(source);
  latest.current = source;
  const alive = useRef(true);
  const inFlight = useRef(false);
  const [loaded, setLoaded] = useState<Loaded<T>>({ kind: "loading" });
  const loadedRef = useRef<Loaded<T>>(loaded);
  const [running, setRunning] = useState(false);

  const run = useCallback(async (force: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning(true);
    latest.current.onRunningChange?.(true);
    let next: Loaded<T>;
    try {
      const r = await (force ? latest.current.refresh() : latest.current.get());
      next = r.ok
        ? { kind: "vm", vm: latest.current.build(r) }
        : { kind: "error", view: latest.current.errorFor(r.code, r.reason), code: r.code };
    } catch {
      next = { kind: "error", view: LOAD_ERROR_VIEW, code: null };
    }
    inFlight.current = false;
    if (!alive.current) return;
    const settled = settleLoad(loadedRef.current, next, force);
    latest.current.onSettled?.(settled, loadedRef.current);
    loadedRef.current = settled;
    setLoaded(settled);
    setRunning(false);
    latest.current.onRunningChange?.(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    if (inFlight.current) latest.current.onRunningChange?.(true);
    return () => {
      alive.current = false;
      latest.current.onRunningChange?.(false);
    };
  }, []);

  useEffect(() => {
    if (!paused && loadedRef.current.kind === "loading") void run(false);
  }, [paused, run]);

  return { loaded, running, run };
}
