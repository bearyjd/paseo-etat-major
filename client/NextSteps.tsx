import { Text } from "react-native";
import type { Styles } from "./styles.ts";

// One factual sentence on every Git-patch or pull-request result screen: who does what next. It only
// names steps the host and GitHub have to take; the plugin cannot see whether they happened.
export const NEXT_STEPS = {
  pr: "Next: merge this pull request on GitHub, pull the workspace on the host, then tap Try again.",
  copy: "Next, on the host: run git apply --check and git apply with this patch on a branch, open a pull request, merge it, pull the workspace, then tap Try again.",
  brainstorm: "Next, on the host: run git apply --check and git apply with this patch on a branch, run etat-major workspace validate, open a pull request, merge it, pull the workspace, close Brainstorm, then tap Try again.",
} as const;

export type NextStepsKind = keyof typeof NEXT_STEPS;

export function NextSteps({ styles, kind }: { styles: Styles; kind: NextStepsKind }) {
  return <Text style={styles.text.body}>{NEXT_STEPS[kind]}</Text>;
}
