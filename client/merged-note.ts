import type { WorkspaceState } from "../shared/review-contract.ts";

// What to say about a merged change, from what the server found in the workspace. The plugin never pulls: a person does,
// on the host. No answer counts as unknown, never as arrived.
const NOTES: Readonly<Record<WorkspaceState, string>> = {
  behind: "This merged change is not in the workspace yet. Pull the workspace on the host, then tap Refresh.",
  unknown: "It could not be told whether the workspace has this merged change. Pull the workspace on the host, then tap Refresh. If this stays, compare the record with GitHub.",
  in: "This merged change has reached the workspace. If this page still shows older values, tap Refresh. A later edit may have changed the record again.",
};
export const mergedNote = (state: WorkspaceState | undefined): string => NOTES[state ?? "unknown"];

/** Said in Discover while a merged record that was asked for is not in the export on screen. */
export const awaitedNote = (name: string): string =>
  `${name} is not in this export yet. Pull the workspace on the host, then tap Refresh. It opens here once the export has it.`;
