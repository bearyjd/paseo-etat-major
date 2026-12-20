import { createContext, useContext } from "react";
import type { PlanningVm } from "./view-model.ts";

// Discover can use the Planning snapshot already loaded by its parent screen.
type Snapshot = Pick<PlanningVm, "project" | "features">;
const Context = createContext<Snapshot | null>(null);

export const PlanningFeatures = Context.Provider;

export function usePlanningFeatures(project: string) {
  const planning = useContext(Context);
  return planning?.project === project ? planning.features : [];
}
