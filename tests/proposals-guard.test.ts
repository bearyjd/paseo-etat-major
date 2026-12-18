import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isCurrentLoad, NOT_CHECKED, shownProposals, type ProposalsLoaded } from "../client/proposals.ts";
import type { PlanningVm } from "../client/view-model.ts";

// Each guard on a late proposal answer, one at a time (the screen stacks them, so the screen tests alone cannot tell them apart).
const base = { mounted: true, token: 3, latestToken: 3, asked: 1, generation: 1 };

// The same three guards decide the late answer of the queue's Discover load and of the proposals load; the screen
// cannot tell them apart (a new load or an unmount also moves the token), so each is pinned here, one test each.
test("a load answer is applied when mounted, latest and in the same generation", () => {
  assert.equal(isCurrentLoad(base), true);
});

test("a load answer is dropped when the screen is gone", () => {
  assert.equal(isCurrentLoad({ ...base, mounted: false }), false);
});

test("a load answer is dropped when a newer load started", () => {
  assert.equal(isCurrentLoad({ ...base, latestToken: 4 }), false);
});

test("a load answer is dropped when the project changed after it was asked", () => {
  assert.equal(isCurrentLoad({ ...base, generation: 2 }), false);
});

// The screen must feed the helper the live values, for both loads, or the helper's guards would never fire.
test("both queue loads on the Planning screen ask isCurrentLoad with the live mounted flag, their own token and the generation", () => {
  const src = readFileSync(new URL("../client/PlanningScreen.tsx", import.meta.url), "utf8");
  for (const name of ["discover", "proposals"]) {
    const line = `const current = () => isCurrentLoad({ mounted: mounted.current, token, latestToken: ${name}Token.current, asked, generation: generation.current });`;
    assert.equal(src.split(line).length - 1, 1, `${name}: ${line}`);
  }
  assert.equal(src.split("isCurrentLoad(").length - 1, 2, "no other, weaker check of a late answer");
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
