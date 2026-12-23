import { z } from "zod";
import { ResearchId } from "./research-import-contract.ts";
import { ScopedId } from "./roadmap-schema.ts";

// What the plugin remembers about a proposal it published, besides task reviews and milestone edits, which their own
// screens follow. It names the kind and the record only: never a reviewer, typed text, path or URL.

/** A new Decision, a source review of one research record, or a Brainstorm import, by the four-digit id of its record. */
export const FollowedNumber = z.object({ kind: z.enum(["decision", "source-review", "brainstorm"]), subject: ResearchId }).strict();

/** An edit of one task's or feature's acceptance items or dependencies. */
export const FollowedEdit = z.object({
  kind: z.enum(["task", "feature"]),
  subject: ScopedId,
  fields: z.array(z.enum(["acceptance", "depends_on"])).min(1).max(2),
}).strict();

export const FollowedProposal = z.discriminatedUnion("kind", [FollowedNumber, FollowedEdit]);
export type FollowedProposal = z.infer<typeof FollowedProposal>;
