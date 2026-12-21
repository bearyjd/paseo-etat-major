import { createContext, useContext } from "react";
import type { PlanningVm } from "./view-model.ts";

// Discover can use the Planning snapshot already loaded by its parent screen.
type Snapshot = Pick<PlanningVm, "project" | "features">;
type ExportLane = <T>(job: () => Promise<T>) => Promise<T>;
const Context = createContext<{ planning: Snapshot | null; runExport: ExportLane } | null>(null);

export function useExportLane(): ExportLane {
  return useContext(Context)?.runExport ?? (job => job());
}

export const PlanningFeatures = Context.Provider;

export function usePlanningFeatures(project: string) {
  const planning = useContext(Context)?.planning;
  return planning?.project === project ? planning.features : [];
}
