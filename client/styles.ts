import type { PluginHostProps } from "@getpaseo/plugin/client";
import type { TextStyle, ViewStyle } from "react-native";

// Pure: host theme and layout in, plain style objects out. Every color comes from the theme,
// because React Native's own defaults (black text, black borders) ignore it.

const MIN_TAP = 44;
const MAX_WIDTH = 720;

type Colors = PluginHostProps["theme"]["colors"];

function viewStyles(c: Colors, compact: boolean) {
  const stack = (gap: number) => ({ gap, backgroundColor: c.surface0 });
  const row = { flexDirection: "row", flexWrap: "wrap", gap: 8, backgroundColor: c.surface0 } as const;
  const card = { gap: 4, borderWidth: 1, borderRadius: 8, padding: 12, borderColor: c.border, backgroundColor: c.surface1 };
  const pressable = { minHeight: MIN_TAP, minWidth: MIN_TAP, justifyContent: "center", borderWidth: 1, borderRadius: 8 } as const;
  const button = { ...pressable, paddingHorizontal: 12, borderColor: c.accent, backgroundColor: c.accent };
  const tab = { ...pressable, paddingHorizontal: 10, borderColor: c.border, backgroundColor: c.surface2 };
  const review = { ...tab, flexDirection: "row", gap: 6, alignItems: "center" } as const;
  return {
    screen: { backgroundColor: c.surface0 },
    content: { flexGrow: 1, padding: compact ? 12 : 24, backgroundColor: c.surface0 },
    column: { ...stack(16), width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" },
    tight: stack(4),
    stack: stack(8),
    loose: stack(12),
    row,
    card,
    cardWarning: { ...card, borderColor: c.statusWarning },
    cardDanger: { ...card, borderColor: c.statusDanger },
    taskRow: { ...card, minHeight: MIN_TAP, justifyContent: "center" },
    // A "Needs you" row: the whole row is the tap target, at least 48 high.
    decisionRow: { ...card, minHeight: 48, justifyContent: "center" },
    rowWarning: { ...card, minHeight: MIN_TAP, justifyContent: "center", borderColor: c.statusWarning },
    rowDanger: { ...card, minHeight: MIN_TAP, justifyContent: "center", borderColor: c.statusDanger },
    button,
    buttonTall: { ...button, minHeight: 48 },
    cardLink: { ...tab, minHeight: 48 },
    buttonDisabled: { ...button, borderColor: c.border, backgroundColor: c.surface2 },
    // The page navigation bar: every target at least 48 high, one row (no wrapping, no scrolling) at 360 wide.
    // Tabs are as wide as their names and share the rest. With large text they wrap to more rows, so no name is cut.
    navBar: { flexDirection: "row", flexWrap: "wrap", borderBottomWidth: 1, borderColor: c.border, backgroundColor: c.surface0 },
    navTab: { flexGrow: 1, flexShrink: 0, flexBasis: "auto", minHeight: 48, minWidth: 48, justifyContent: "center", alignItems: "center", paddingHorizontal: 2, borderBottomWidth: 3, borderColor: c.border, borderBottomColor: c.surface0, backgroundColor: c.surface0 },
    navTabSelected: { flexGrow: 1, flexShrink: 0, flexBasis: "auto", minHeight: 48, minWidth: 48, justifyContent: "center", alignItems: "center", paddingHorizontal: 2, borderBottomWidth: 3, borderColor: c.border, borderBottomColor: c.accent, backgroundColor: c.surface0 },
    navGear: { flexGrow: 0, width: 48, marginLeft: "auto", borderColor: c.border, backgroundColor: c.surface0 },
    tab,
    tabSelected: { ...tab, borderColor: c.accent, backgroundColor: c.accent },
    reviewApprove: { ...review, borderColor: c.statusSuccess },
    reviewReject: { ...review, borderColor: c.statusDanger },
    reviewRework: { ...review, borderColor: c.statusWarning },
    reviewInput: { ...card, minHeight: MIN_TAP },
    lanes: { flexDirection: compact ? "column" : "row", gap: 12, backgroundColor: c.surface0 },
    lane: { ...(compact ? {} : { flex: 1 }), gap: 8, backgroundColor: c.surface0 },
    barTrack: { flexDirection: "row", height: 10, borderRadius: 5, overflow: "hidden", backgroundColor: c.surface2 },
    barDone: { backgroundColor: c.statusSuccess },
    barReview: { backgroundColor: c.accent },
    barActive: { backgroundColor: c.statusWarning },
    barBlocked: { backgroundColor: c.statusDanger },
    barTodo: { backgroundColor: c.border },
    timelineTrack: { height: 10, borderRadius: 5, overflow: "hidden", backgroundColor: c.surface2 },
    timelineBar: { height: 10, backgroundColor: c.accent },
    timelineLate: { height: 10, backgroundColor: c.statusDanger },
  } satisfies Record<string, ViewStyle>;
}

function textStyles(c: Colors) {
  const body = { color: c.foreground };
  const muted = { color: c.foregroundMuted };
  const strong = { ...body, fontWeight: "600" } as const;
  return {
    title: { ...body, fontSize: 20, fontWeight: "700" },
    detailTitle: { ...body, fontSize: 18, fontWeight: "700" },
    heading: { ...body, fontSize: 16, fontWeight: "700" },
    body,
    strong,
    muted,
    danger: { color: c.statusDanger },
    dangerStrong: { color: c.statusDanger, fontWeight: "700" },
    warning: { color: c.statusWarning },
    warningStrong: { color: c.statusWarning, fontWeight: "700" },
    success: { color: c.statusSuccess },
    patch: { ...body, fontFamily: "monospace", fontSize: 12 },
    brief: { ...body, fontFamily: "monospace", fontSize: 12, minHeight: 200, width: "100%" as const,
      padding: 8, borderWidth: 1, borderRadius: 8, borderColor: c.border, backgroundColor: c.surface0 },
    pill: {
      ...muted,
      fontSize: 12,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 8,
      alignSelf: "flex-start",
      borderColor: c.border,
      backgroundColor: c.surface2,
    },
    button: { color: c.accentForeground, fontWeight: "600" },
    buttonDisabled: { ...muted, fontWeight: "600" },
    tab: body,
    tabSelected: { color: c.accentForeground, fontWeight: "700" },
    navTab: { ...body, fontSize: 13 },
    navTabSelected: { ...body, fontSize: 13, fontWeight: "700", textDecorationLine: "underline" },
    navTabDisabled: { ...muted, fontSize: 13 },
    badge: muted,
  } satisfies Record<string, TextStyle>;
}

export function makeStyles(theme: PluginHostProps["theme"], layout: Pick<PluginHostProps["layout"], "compact">) {
  return { ...viewStyles(theme.colors, layout.compact), text: textStyles(theme.colors) };
}

export type Styles = ReturnType<typeof makeStyles>;
export type WalkStyles = ReturnType<typeof walkStyles>;

export const WALK_TAP = 48;

/** The brainstorm walk is used on a phone first: every control is at least 48 high, and long text gets a taller box. */
export function walkStyles(styles: Styles) {
  const tall = <T extends ViewStyle>(style: T) => ({ ...style, minHeight: WALK_TAP, minWidth: WALK_TAP });
  return {
    ...styles,
    button: tall(styles.button),
    buttonDisabled: tall(styles.buttonDisabled),
    reviewInput: tall(styles.reviewInput),
    hidden: { display: "none" as const },
    area: { ...styles.reviewInput, minHeight: WALK_TAP * 3, textAlignVertical: "top" as const },
  };
}
