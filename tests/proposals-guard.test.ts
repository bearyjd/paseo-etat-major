import assert from "node:assert/strict";
import { test } from "node:test";
import { isCurrentLoad, NOT_CHECKED, shownProposals, type ProposalsLoaded } from "../client/proposals.ts";
import type { PlanningVm } from "../client/view-model.ts";

// Each guard on a late proposal answer, one at a time (the screen stacks them, so the screen tests alone cannot tell them apart).
const base = { mounted: true, token: 3, latestToken: 3, asked: 1, generation: 1 };

test("a proposal answer is applied only while mounted, latest, and in the same project generation", () => {
  assert.equal(isCurrentLoad(base), true);
  assert.equal(isCurrentLoad({ ...base, mounted: false }), false, "screen gone");
  assert.equal(isCurrentLoad({ ...base, latestToken: 4 }), false, "a newer load started");
  assert.equal(isCurrentLoad({ ...base, generation: 2 }), false, "the project changed after it was asked");
});

test("a stored proposal answer is shown only for the export on screen and the same reload", () => {
  const vm = { id: "a" } as unknown as PlanningVm;
  const other = { id: "b" } as unknown as PlanningVm;
  const loaded: ProposalsLoaded = { state: "ok", proposals: [{ kind: "review", subject: "0003", number: 17, state: "open", title: "T" }], incomplete: false };
  const slot = { for: vm, reload: 0, loaded };
  assert.equal(shownProposals(slot, vm, 0), loaded);
  assert.equal(shownProposals(slot, other, 0), NOT_CHECKED, "another export");
  assert.equal(shownProposals(slot, vm, 1), NOT_CHECKED, "another reload");
  assert.equal(shownProposals(slot, null, 0), NOT_CHECKED, "nothing loaded");
  assert.equal(shownProposals(null, vm, 0), NOT_CHECKED);
});
