import assert from "node:assert/strict";
import { test } from "node:test";
import { hasDuplicateKeys, linkCount, proposedFeatures, toggleLink, withResearchLinks } from "../client/research-links.ts";

const PROPOSAL = JSON.stringify({
  schema: "etat-major/roadmap-proposal@1",
  milestones: [{ id: "m4", title: "Explain changes", horizon: "next" }],
  features: [
    { id: "0098", title: "Local host event timeline", problem: "p", research: ["research:0007#f1"] },
    { id: "0099", title: "Recovery rows", problem: "q" },
  ],
});

test("the proposed features are listed with their id and title, and nothing else is read", () => {
  assert.deepEqual(proposedFeatures(PROPOSAL), { ok: true, features: [{ id: "0098", title: "Local host event timeline" }, { id: "0099", title: "Recovery rows" }] });
  assert.deepEqual(proposedFeatures('{"features":[{"title":7},{}]}'), { ok: true, features: [{ id: "", title: "" }, { id: "", title: "" }] });
  assert.deepEqual(proposedFeatures('{"milestones":[]}'), { ok: false, reason: "none" });
  assert.deepEqual(proposedFeatures('{"features":[]}'), { ok: false, reason: "none" });
  for (const bad of ["", "{not json", "[]", "null", '{"features":"x"}', '{"features":[1]}']) assert.equal(proposedFeatures(bad).ok, false, bad);
  assert.deepEqual(proposedFeatures('{"features":[{"id":"1"}],"features":[]}'), { ok: false, reason: "repeated-key" });
  assert.deepEqual(proposedFeatures('{"features":[{"id":"1","id":"2"}]}'), { ok: false, reason: "repeated-key" });
  const many = JSON.stringify({ features: Array.from({ length: 21 }, (_, i) => ({ id: String(i) })) });
  assert.deepEqual(proposedFeatures(many), { ok: false, reason: "too-many" });
});

test("a repeated key is found at any depth and in escaped form, and a repeated value is not one", () => {
  assert.equal(hasDuplicateKeys('{"a":1,"a":2}'), true);
  assert.equal(hasDuplicateKeys('{"a":{"b":1,"b":2}}'), true);
  assert.equal(hasDuplicateKeys('{"a":[{"b":1},{"b":2}]}'), false);
  assert.equal(hasDuplicateKeys('{"a":"a","b":"a"}'), false);
  assert.equal(hasDuplicateKeys('{"a":1,"\\u0061":2}'), true);
  assert.equal(hasDuplicateKeys('{"a\\"":1,"a":2}'), false);
  assert.equal(hasDuplicateKeys('{"a":{"x":1},"b":{"x":1}}'), false);
});

test("toggling links one finding to one feature and back, without changing the others", () => {
  let links = toggleLink({}, 0, "f1");
  links = toggleLink(links, 0, "f2");
  links = toggleLink(links, 1, "f1");
  assert.deepEqual(links, { 0: ["f1", "f2"], 1: ["f1"] });
  assert.equal(linkCount(links), 3);
  links = toggleLink(links, 0, "f1");
  assert.deepEqual(links, { 0: ["f2"], 1: ["f1"] });
  assert.deepEqual(toggleLink(toggleLink({}, 2, "f3"), 2, "f3"), {});
});

test("links are written as research:<id>#fN into the feature's research list, keeping what was there", () => {
  const out = withResearchLinks(PROPOSAL, "0008", { 0: ["f2", "f1"], 1: ["f3"] });
  assert.ok(out);
  const parsed = JSON.parse(out);
  assert.deepEqual(parsed.features[0].research, ["research:0007#f1", "research:0008#f1", "research:0008#f2"]);
  assert.deepEqual(parsed.features[1].research, ["research:0008#f3"]);
  assert.deepEqual(parsed.milestones, JSON.parse(PROPOSAL).milestones);
  assert.equal(parsed.schema, "etat-major/roadmap-proposal@1");
  assert.equal(parsed.features[0].title, "Local host event timeline");
});

test("with no links the pasted text is returned byte for byte, and a link already there is not repeated", () => {
  const odd = '{\n  "features": [ {"id":"1"} ],\n  "milestones": []\n}\n';
  assert.equal(withResearchLinks(odd, "0008", {}), odd);
  assert.equal(withResearchLinks(odd, "0008", { 0: [] }), odd);
  const again = withResearchLinks(PROPOSAL, "0007", { 0: ["f1"] });
  assert.deepEqual(JSON.parse(again!).features[0].research, ["research:0007#f1"]);
});

test("text that cannot take links gives null instead of a guess", () => {
  assert.equal(withResearchLinks("{not json", "0008", { 0: ["f1"] }), null);
  assert.equal(withResearchLinks('{"features":[{"id":"1","research":"x"}]}', "0008", { 0: ["f1"] }), null);
  assert.equal(withResearchLinks('{"features":[{"id":"1"}]}', "0008", { 3: ["f1"] }), null);
  assert.equal(withResearchLinks('{"features":[{"id":"1"}],"features":[]}', "0008", { 0: ["f1"] }), null);
  assert.equal(withResearchLinks('{"features":[{"id":"1"}]}', "8", { 0: ["f1"] }), null);
  assert.equal(withResearchLinks('{"features":[{"id":"1"}]}', "0008", { 0: ["F1"] }), null);
});

test("links are spliced into the pasted text: every other byte is kept, including big integers and escapes", () => {
  const text = '{"features":[{"id":"1","n":12345678901234567890,"t":"\\u00e9"},\n  {"id":"2","research":[ "research:0007#f1" ],"x":1}],"z":[1,2]}';
  const out = withResearchLinks(text, "0008", { 0: ["f1"], 1: ["f2"] });
  assert.equal(
    out,
    '{"features":[{"research":["research:0008#f1"],"id":"1","n":12345678901234567890,"t":"\\u00e9"},\n  {"id":"2","research":[ "research:0007#f1","research:0008#f2" ],"x":1}],"z":[1,2]}',
  );
  assert.equal(withResearchLinks('{"features":[{}]}', "0008", { 0: ["f1"] }), '{"features":[{"research":["research:0008#f1"]}]}');
  assert.equal(withResearchLinks('{"features":[{"research":[]}]}', "0008", { 0: ["f1"] }), '{"features":[{"research":["research:0008#f1"]}]}');
  assert.equal(withResearchLinks('{"features":[{"id":"a{","title":"]\\"," }]}', "0008", { 0: ["f1"] }), '{"features":[{"research":["research:0008#f1"],"id":"a{","title":"]\\"," }]}');
});

test("a proposal that fits keeps growing by only the bytes of the links", () => {
  const compact = '{"features":[{"id":"1","title":"' + "a".repeat(100) + '"}]}';
  const out = withResearchLinks(compact, "0008", { 0: ["f1"] })!;
  assert.equal(out.length - compact.length, '"research":["research:0008#f1"],'.length);
});
