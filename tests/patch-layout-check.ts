import assert from "node:assert/strict";
import { texts, textOf, type Node } from "./ui-harness.ts";

// The patch result screens put what a reviewer does before the patch text, and the answer to that action
// right under its button. These checks read the rendered order, so moving the patch up, moving the confirmation
// down or hiding the patch is caught.
export function assertActionsBeforePatch(tree: Node[], o: { primary: string; patch: string; lastAction?: string; confirmation?: string; before?: string[] }): void {
  const lines = texts(tree);
  const at = lines.indexOf(o.patch);
  assert.ok(at >= 0, "the patch is still rendered");
  const first = lines.indexOf(o.primary);
  assert.ok(first >= 0 && first < at, `${o.primary} comes before the patch`);
  if (o.confirmation !== undefined) {
    const last = lines.indexOf(o.lastAction ?? o.primary);
    assert.ok(last >= 0 && last < at, `${o.lastAction ?? o.primary} comes before the patch`);
    assert.equal(lines[last + 1], o.confirmation, "the confirmation is the line right after the button");
    assert.ok(lines.indexOf(o.confirmation) < at, "the confirmation is before the patch");
  }
  for (const line of o.before ?? []) {
    const i = lines.indexOf(line);
    assert.ok(i >= 0 && i < at, `${line} is before the patch`);
  }
}

// The patch is plain selectable text, not hidden behind a control.
export function assertPatchSelectable(tree: Node[], patch: string): void {
  const node = tree.find((n) => n.type === "Text" && textOf(n) === patch);
  assert.ok(node, "the patch text is rendered");
  assert.equal(node.props.selectable, true);
}

export function assertOnlyCopy(tree: Node[]): void {
  const lines = texts(tree);
  assert.ok(lines.includes("Copy Git patch"));
  for (const label of ["Create draft PR", "Creating draft PR", "Prepare GitHub edit", "Open GitHub editor", "Copy proposed file", "Open pull request"]) {
    assert.ok(!lines.includes(label), `${label} is not shown without GitHub`);
  }
}
