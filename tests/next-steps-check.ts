import assert from "node:assert/strict";

// What the next-step block must say, pinned by its meaning and not imported from the component, so swapping
// the wording between the pull request and copy cases is caught.
export const isPrStep = (line: string) => line.startsWith("Next:") && line.includes("merge this pull request on GitHub")
  && line.includes("pull the workspace on the host") && line.includes("tap Try again") && !line.includes("git apply");
export const isCopyStep = (line: string) => line.startsWith("Next, on the host:") && line.includes("git apply --check and git apply")
  && line.includes("pull the workspace") && line.includes("tap Try again") && !line.includes("merge this pull request on GitHub");
export const isBrainstormStep = (line: string) => isCopyStep(line) && line.includes("etat-major workspace validate");
export const isStep = (line: string) => isPrStep(line) || isCopyStep(line);

export const steps = (lines: string[]) => lines.filter(isStep);

// Words that would reassure, imply a decision, or claim something the plugin cannot see.
export const FORBIDDEN = /\b(safe|safely|done|all good|complete|completed|success|successful|approved|accepted|recorded|verified|ready to merge|looks good|has been pulled|was pulled)\b/i;
export function assertNoReassurance(lines: string[]): void {
  for (const line of lines) assert.ok(!FORBIDDEN.test(line), `forbidden wording: ${line}`);
}
