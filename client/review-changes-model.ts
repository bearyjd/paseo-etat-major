import type { ReviewChanges, ReviewChangesReason } from "../shared/review-changes.ts";
import { sanitizeText } from "../shared/sanitize.ts";

// Words for what État-major returned about a record since its review. Pure; nothing is compared or decided here.

export type ReviewNoun = "review" | "decision" | "acceptance";

export interface ReviewChangesVm {
  // "unsupported": the exporter does not report changes at all.
  readonly state: ReviewChanges["state"] | "unsupported";
  readonly headline: string;
  // For a list row; null leaves the row as it was.
  readonly listText: string | null;
  readonly notes: readonly string[];
  readonly diff: readonly string[];
}

export const OUTDATED = "This export may be out of date. Tap Refresh to compare again.";

const LINE_CAP = 260;
const SHORT_COMMIT = 12;

const REASONS: Record<ReviewChangesReason, (noun: ReviewNoun) => string> = {
  "no-repository": () => "The workspace is not in a Git repository that can be read.",
  "not-committed": (noun) => `The ${noun} is not in a commit yet.`,
  "incomplete-history": (noun) => `The history in the workspace is cut off, so the commit that recorded the ${noun} cannot be told.`,
  unreadable: () => "The file or its Git history is missing, too large or cannot be read.",
  ambiguous: (noun) => `More than one file or commit matches the ${noun}.`,
  limit: () => "The limit for reading Git history was reached.",
  unrecognised: () => "This plugin cannot read what the exporter returned.",
};

/** `recorded`: the export says a person reviewed this record, so an absent value means the exporter cannot tell. */
export function reviewChangesVm(changes: ReviewChanges | undefined, recorded: boolean, noun: ReviewNoun): ReviewChangesVm | null {
  if (changes === undefined) {
    return recorded ? {
      state: "unsupported",
      headline: `This exporter does not say whether the record changed after the ${noun}. That needs État-major 0.9.0 or newer. Update it on the host, then tap Refresh.`,
      listText: null, notes: [], diff: [],
    } : null;
  }
  if (changes.state === "unverified") {
    return {
      state: "unverified",
      headline: `Changes since the ${noun}: unverified. ${REASONS[changes.reason ?? "unrecognised"](noun)}`,
      listText: `Changes since the ${noun}: unverified`, notes: [], diff: [],
    };
  }
  const commit = (changes.commit ?? "").slice(0, SHORT_COMMIT);
  if (changes.state === "unchanged") {
    return { state: "unchanged", headline: `Unchanged since commit ${commit} recorded the ${noun}, as of this export.`, listText: `Unchanged since the ${noun}`, notes: [], diff: [] };
  }
  const left = changes.omitted_lines;
  return {
    state: "changed",
    headline: `Changed since commit ${commit} recorded the ${noun}.`,
    listText: `Changed since the ${noun}`,
    notes: [
      ...(changes.uncommitted ? ["Some of the edits are not committed."] : []),
      ...(left === 0 ? [] : [changes.diff.length === 0
        ? `The change is too large to show here: ${left} ${left === 1 ? "line" : "lines"}. Compare the file with that commit in Git.`
        : `${left} more ${left === 1 ? "line" : "lines"} of the diff ${left === 1 ? "is" : "are"} not shown.`]),
    ],
    diff: changes.diff.map((line) => sanitizeText(line, LINE_CAP)),
  };
}

/**
 * What to say beside a finding of a reviewed record when its review may not cover the text on screen, or null.
 * État-major compares whole records, so this never claims that the finding itself changed. An exporter that does not
 * report changes gives null: the opened record says that it cannot tell.
 */
export function reviewWarning(changes: ReviewChangesVm | null): string | null {
  if (changes?.state === "changed") return "The research record changed after its review, so this finding may not read as it did when it was reviewed.";
  if (changes?.state === "unverified") return "It could not be verified whether the research record changed after its review.";
  return null;
}
