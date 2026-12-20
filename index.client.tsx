import { useSettings, type PluginClientContext, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { useSyncExternalStore } from "react";
import { PlanningScreen } from "./client/PlanningScreen.tsx";
import { getSessionReturn, setSessionReturn, subscribeSessionReturn } from "./client/session-handoff.ts";
import { localId } from "./client/links.ts";
import { clientSettings } from "./client/settings-def.ts";
import { makeStyles } from "./client/styles.ts";
import { getSummary, subscribeSummary } from "./client/summary-store.ts";
import { PLANNING_SCREEN_ID } from "./shared/ids.ts";

// A screen is only reachable through another contribution: this sidebar row opens it.
// The counts appear only after the screen has loaded data; the row never starts an export itself.
function PlanningEntry({ theme, layout, host, openScreen, currentScreen }: PluginSidebarItemProps) {
  const pendingTask = useSyncExternalStore(subscribeSessionReturn, () => getSessionReturn(host.id));
  const settings = useSettings(clientSettings);
  const values = settings.status === "ready" ? settings.values : undefined;
  const project = values?.project;
  const canReturn = !currentScreen && values?.executable && values.workspace && project;
  const returnTask = canReturn && pendingTask?.startsWith(`${project}/`) ? pendingTask : null;
  const summary = useSyncExternalStore(subscribeSummary, () => getSummary(host.id, project));
  // The label names the task it returns to, by its number; an id in an unexpected format gets the plain label.
  const returnNumber = returnTask && localId(returnTask) ? returnTask.slice(returnTask.indexOf("/") + 1) : null;
  const label = ["État-major", project, returnTask && (returnNumber ? `Return to task ${returnNumber}` : "Return to task")].filter(Boolean).join(" · ");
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
  // In a workspace, the Command Center can open the records of that workspace's project.
  const removeCommand = client.addCommandCenterItem?.({
    id: "planning-for-workspace",
    title: "État-major for this workspace",
    icon: "Compass",
    context: "workspace",
    onSelect({ workspace, openScreen }) {
      // Paseo 0.22 lets a workspace belong to no project (projectRootPath is null); open the screen without a root then.
      const root = workspace.projectRootPath;
      openScreen(root ? { screenId: PLANNING_SCREEN_ID, params: { root, at: String(Date.now()) } } : { screenId: PLANNING_SCREEN_ID });
    },
  });
  return () => {
    removeCommand?.();
    removeEntry();
    removeScreen();
  };
}
