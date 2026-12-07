import { useSettings, type PluginClientContext, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { useSyncExternalStore } from "react";
import { PlanningScreen } from "./client/PlanningScreen.tsx";
import { getSessionReturn, setSessionReturn, subscribeSessionReturn } from "./client/session-handoff.ts";
import { clientSettings } from "./client/settings-def.ts";
import { makeStyles } from "./client/styles.ts";
import { getSummary, subscribeSummary } from "./client/summary-store.ts";
import { PLANNING_SCREEN_ID } from "./shared/ids.ts";

// A screen is only reachable through another contribution: this sidebar row opens it.
// The counts appear only after the screen has loaded data; the row never starts an export itself.
function PlanningEntry({ theme, layout, host, openScreen, currentScreen }: PluginSidebarItemProps) {
  const summary = useSyncExternalStore(subscribeSummary, getSummary);
  const pendingTask = useSyncExternalStore(subscribeSessionReturn, () => getSessionReturn(host.id));
  const returnTask = currentScreen ? null : pendingTask;
  const settings = useSettings(clientSettings);
  const project = settings.status === "ready" ? settings.values.project : undefined;
  const label = returnTask ? "État-major · Return to task" : ["État-major", project].filter(Boolean).join(" · ");
  const styles = makeStyles(theme, layout);
  return (
    <SidebarRow
      icon="Compass"
      label={label}
      trailing={summary ? <Text accessibilityLabel={summary.label} style={styles.text.badge}>{summary.short}</Text> : undefined}
      active={currentScreen?.screenId === PLANNING_SCREEN_ID}
      onPress={() => {
        openScreen({ screenId: PLANNING_SCREEN_ID, ...(returnTask ? { params: { task: returnTask } } : {}) });
        if (returnTask) setSessionReturn(host.id, null);
      }}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id: PLANNING_SCREEN_ID, title: "État-major", Component: PlanningScreen });
  const removeEntry = client.addSidebarFooterItem({
    id: "planning-entry",
    title: "État-major",
    Component: PlanningEntry,
  });
  return () => {
    removeEntry();
    removeScreen();
  };
}
