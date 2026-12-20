import { createContext, useContext } from "react";
import type { FeatureRow } from "./view-model.ts";

// The already loaded Planning rows, scoped to this screen. Discover needs no second
// Planning request and the decision form gets no queue state.
const Features = createContext<readonly FeatureRow[]>([]);
export const PlanningFeatures = Features.Provider;
export const usePlanningFeatures = () => useContext(Features);
