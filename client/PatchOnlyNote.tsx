import { Text } from "react-native";
import type { Styles } from "./styles.ts";

export const PATCH_ONLY = "No draft pull request is offered here. Settings says where drafts for this project go, or why they are off. If they are on, this change could not be checked for publishing, so copy the patch instead.";

// For an answer that is not a patch yet.
export const DRAFTS_OFF = "Draft pull requests are off for this project. Settings says why.";

/** Shown where a patch has no draft offer, so a person knows why and where to change it. */
export const PatchOnlyNote = ({ styles }: { styles: Styles }) => <Text style={styles.text.muted}>{PATCH_ONLY}</Text>;
