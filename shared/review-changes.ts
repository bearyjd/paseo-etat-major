import { z } from "zod";

// `review_changes`: what État-major found when it compared a reviewed record with the commit that recorded the review.
// Present only on a record a person reviewed, decided or accepted, and absent from exporters without the feature.
// The plugin compares nothing itself.

const REASONS = ["no-repository", "not-committed", "incomplete-history", "unreadable", "ambiguous", "limit"] as const;
export const ReviewChangesReason = z.enum([...REASONS, "unrecognised"]);
export type ReviewChangesReason = z.infer<typeof ReviewChangesReason>;

export const ReviewChanges = z.object({
  state: z.enum(["changed", "unchanged", "unverified"]),
  reason: ReviewChangesReason.nullable(),
  commit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/).nullable(),
  uncommitted: z.boolean(),
  diff: z.array(z.string().max(1024)).max(40),
  omitted_lines: z.number().int().min(0),
}).refine((c) => (c.state === "unverified" ? c.reason !== null : c.reason === null && c.commit !== null)
  && (c.state === "changed" || (c.diff.length === 0 && c.omitted_lines === 0)), "contradicts itself");
export type ReviewChanges = z.infer<typeof ReviewChanges>;

// Stands in for a value this plugin cannot read, so that it shows as unverified and never as unchanged.
export const UNREADABLE_CHANGES: ReviewChanges = { state: "unverified", reason: "unrecognised", commit: null, uncommitted: false, diff: [], omitted_lines: 0 };

/** The optional export key: absent stays absent, and anything unreadable is unverified without failing the export. */
export const OptionalReviewChanges = ReviewChanges.optional().catch(UNREADABLE_CHANGES);
