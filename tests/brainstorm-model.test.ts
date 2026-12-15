import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDraft, notesText } from "../client/brainstorm-model.ts";

test("notes keep the numbers shown on screen when an earlier slot is empty", () => {
  const blank = { name: "", summary: "", tradeoffs: "", whyNot: "" };
  const notes = notesText("harbor", {
    ...emptyDraft(),
    approaches: [blank, { ...blank, name: "Digest" }],
    questions: [{ question: "", answer: "" }, { question: "How fast?", answer: "" }],
  });
  assert.match(notes, /^2\. Digest$/m);
  assert.match(notes, /^2\. How fast\?$/m);
  assert.doesNotMatch(notes, /^1\./m);
});
