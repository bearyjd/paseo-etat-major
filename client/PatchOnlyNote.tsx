import { Text } from "react-native";
import type { Styles } from "./styles.ts";

export const PATCH_ONLY = "Draft pull requests are off for this project. To turn them on, name its GitHub repository in Settings, which also shows where drafts go.";

/** Shown where a patch has no draft offer, so a person knows why and where to change it. */
export const PatchOnlyNote = ({ styles }: { styles: Styles }) => <Text style={styles.text.muted}>{PATCH_ONLY}</Text>;
