import { Pressable, Text, View } from "react-native";
import type { Styles } from "./styles.ts";

// The one navigation bar on every top-level page: Board, Discover, Milestones, Brainstorm and a Settings gear.
// Tabs only navigate. The brainstorm walk does not draw it, because leaving the walk discards its draft.
export type TopPage = "planning" | "discover" | "milestones" | "brainstorm" | "settings";

interface TabDef {
  readonly page: TopPage;
  readonly label: string;
  readonly glyph?: string;
}

const TABS: readonly TabDef[] = [
  { page: "planning", label: "Board" },
  { page: "discover", label: "Discover" },
  { page: "milestones", label: "Milestones" },
  { page: "brainstorm", label: "Brainstorm" },
  { page: "settings", label: "Settings", glyph: "\u2699" },
];

export const WAITING_REASON = "Waiting for the export to finish.";
export const MILESTONES_REASON = "Milestones open once the board has loaded.";

export function TabBar({ styles, page, disabled, onGo }: {
  styles: Styles;
  page: TopPage;
  // Why a tab cannot be used right now, by page; absent means usable.
  disabled: Partial<Record<TopPage, string>>;
  onGo: (page: TopPage) => void;
}) {
  const reasons = [...new Set(Object.values(disabled))];
  return (
    <View style={styles.tight}>
      <View accessibilityLabel="Pages" style={styles.navBar}>
        {TABS.map((t) => {
          const selected = t.page === page;
          const off = t.page in disabled;
          return (
            <Pressable key={t.page} accessibilityRole="tab" accessibilityLabel={t.label}
              accessibilityState={{ selected, disabled: off }} disabled={off} onPress={() => onGo(t.page)}
              style={[selected ? styles.navTabSelected : styles.navTab, t.glyph ? styles.navGear : null]}>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}
                style={off ? styles.text.navTabDisabled : selected ? styles.text.navTabSelected : styles.text.navTab}>{t.glyph ?? t.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {reasons.map((r) => <Text key={r} style={styles.text.muted}>{r}</Text>)}
    </View>
  );
}
