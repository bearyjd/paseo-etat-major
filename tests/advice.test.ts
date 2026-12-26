import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { adviceCandidates, choices, decisionFor, localDate, needsSource, parseAdvice, sourceRows } from "../client/advice-model.ts";
import { nextSettings } from "../client/project-switch.ts";
import { parseAdvicePatch } from "../server/advice.ts";
import { newFilesDigest } from "../server/github-review.ts";
import { createPlugin } from "../server/plugin.ts";
import { createProposalLinkStore } from "../server/review-links.ts";
import { createRunner, type Runner } from "../server/runner.ts";
import { Advice, AdviceDecision, adviceCreateDraft, advicePrepare, advicePrompt } from "../shared/advice-contract.ts";
import { fakeServer } from "./fake-server.ts";
import { SETTINGS, WS, harness } from "./runner-harness.ts";

const fixture = (name: string) => readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8");
const PROMPT = fixture("0.9-dev-advice-prompt.json");
const PATCH = fixture("0.9-dev-advice-decision.patch");
const recorded = JSON.parse(fixture("0.9-dev-advice-decision-input.json"));
const F1 = "research:0007#f1";
const { schema: _schema, feature: _feature, ...rest } = recorded;
const DECISION = AdviceDecision.parse({ ...rest, feature: "netlens/0040", opened: [] });
const ADVICE = DECISION.advice;
const { against: _a, changed: _c, would_change: _w, ...FIRST } = ADVICE;
const NETLENS = { ...SETTINGS, project: "netlens" };

const run = (reply: { stdout?: string; stderr?: string; code?: number }) => {
  const h = harness((c) => (c.args[0] === "--version" ? { stdout: "etat-major 0.9.0\n" } : reply));
  return { h, runner: createRunner(h.deps) };
};

test("the prompt comes from `advice prompt`, and a round file holds only the earlier answer and the remark", async () => {
  const { h, runner } = run({ stdout: PROMPT });
  const got = await runner.advicePrompt(NETLENS, "netlens/0040");
  assert.ok(got.ok && got.value.round === 1 && got.value.prompt.startsWith("Advise a person"));
  assert.deepEqual(got.value.findings, [F1]);
  assert.deepEqual(h.calls[1]!.args, ["advice", "prompt", "feature:netlens/0040", "--format=json", `--workspace=${WS}`]);
  assert.deepEqual(h.fs.written, {});

  const second = run({ stdout: JSON.stringify({ ...JSON.parse(PROMPT), round: 2 }) });
  assert.equal((await second.runner.advicePrompt(NETLENS, "netlens/0040", { base: DECISION.base, answer: ADVICE, note: "Smaller." })).ok, true);
  const [file, text] = Object.entries(second.h.fs.written)[0]!;
  assert.ok(second.h.calls[1]!.args.includes(`--round=${file}`));
  assert.deepEqual(JSON.parse(text), { schema: "etat-major/advice-round@1", base: DECISION.base, answer: ADVICE, note: "Smaller." });
  assert.deepEqual(second.h.fs.removed, second.h.fs.made);
});

test("a prompt for another feature, another round or another project is not used", async () => {
  const failed = { ok: false, code: "unavailable" };
  assert.deepEqual(await run({ stdout: PROMPT.replace("feature:netlens/0040", "feature:netlens/0041") }).runner.advicePrompt(NETLENS, "netlens/0040"), failed);
  assert.deepEqual(await run({ stdout: PROMPT }).runner.advicePrompt(NETLENS, "netlens/0040", { base: DECISION.base, answer: FIRST }), failed);
  const { h, runner } = run({ stdout: PROMPT });
  assert.deepEqual(await runner.advicePrompt(NETLENS, "harbor/0001"), failed);
  assert.equal(h.calls.length, 0);
});

test("an exporter without advice, a stale base and a refusal are told apart", async () => {
  const ask = (reply: object) => run({ code: 2, ...reply }).runner.adviceDecide(NETLENS, DECISION);
  assert.deepEqual(await ask({ stderr: "etat-major: error: argument command: invalid choice: 'advice' (choose from trace)\n" }), { ok: false, code: "exporter-too-old" });
  assert.deepEqual(await ask({ code: 1, stderr: "error: advice.json: field 'base': stale: the feature or its research changed; ask for new advice\n" }), { ok: false, code: "stale" });
  assert.deepEqual(await ask({ stderr: "error: advice.json: field 'note': redaction check found sensitive content\n" }),
    { ok: false, code: "refused", message: "Field 'note': redaction check found sensitive content" });
});

test("the recorded Decision is accepted, and one that differs from the person's answer is not", () => {
  assert.equal(parseAdvicePatch(PATCH, DECISION)?.id, "0014");
  const differs: Partial<AdviceDecision>[] = [
    { answer: "reject" }, { decided_name: "B. Person" }, { decided_on: "2026-12-25" }, { feature: "netlens/0041" }, { opened: [F1] },
    { advice: { ...ADVICE, against: ["Something else."] } }, { advice: { ...ADVICE, recommendation: "approve" } },
  ];
  for (const change of differs) assert.equal(parseAdvicePatch(PATCH, { ...DECISION, ...change }), undefined, JSON.stringify(change));
  for (const [from, to] of [["provenance: ai-generated", "provenance: human"], ["checked_by: ai", "checked_by: person"], ["decided_by: human", "decided_by: agent"], ["decisions/0014", "research/0014"]] as const) {
    assert.equal(parseAdvicePatch(PATCH.replaceAll(from, to), DECISION), undefined, to);
  }
});

async function server(options: { config?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "paseo-advice-"));
  const host = fakeServer({ executable: "/test/etat-major", workspace: root, project: "netlens" });
  const published: unknown[][] = [];
  const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
  const { schema: _s, feature: _f, ...value } = JSON.parse(PROMPT);
  const stop = createPlugin(host.ctx as never, {
    advicePrompt: async () => ({ ok: true, value }),
    adviceDecide: async () => ({ ok: true, patch: PATCH }),
  } as unknown as Runner, Date.now, {
    readConfig: async () => (options.config === false ? undefined : config),
    createDraft: async () => ({ ok: false, code: "github-failed" }),
    proposalLinks: createProposalLinkStore(join(root, "links")),
    createAdviceDraft: async (...args: unknown[]) => (published.push(args), { ok: true, number: 41, head: "a".repeat(40) }),
  } as never);
  return { host, root, config, published, stop: () => { stop(); return rm(root, { recursive: true, force: true }); } };
}

test("the host names the repository before an answer, and publishes only the exact patch it prepared", async (t) => {
  const s = await server();
  t.after(s.stop);
  const asked = await s.host.call(advicePrompt.name, { feature: "netlens/0040", revision: "1" }) as { ok: boolean; repository?: string };
  assert.ok(asked.ok && asked.repository === "example/project");
  const { file } = parseAdvicePatch(PATCH, DECISION)!;
  const digest = newFilesDigest("decision", s.config, s.root, [file]);
  assert.deepEqual(await s.host.call(advicePrepare.name, { decision: DECISION, revision: "1" }), { ok: true, patch: PATCH, draft: { repository: "example/project", digest } });
  assert.equal(s.published.length, 0, "preparing publishes nothing");
  assert.deepEqual(await s.host.call(adviceCreateDraft.name, { decision: DECISION, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "changed" });
  assert.deepEqual(await s.host.call(adviceCreateDraft.name, { decision: DECISION, revision: "0", digest }), { ok: false, code: "changed" });
  assert.equal(s.published.length, 0);
  assert.deepEqual(await s.host.call(adviceCreateDraft.name, { decision: DECISION, revision: "1", digest }), { ok: true, number: 41, remembered: true });
  assert.deepEqual(s.published.map((p) => p.slice(1)), [[[file], "0014"]]);
});

test("without publishing, the patch is returned and nothing is offered", async (t) => {
  const s = await server({ config: false });
  t.after(s.stop);
  assert.deepEqual(await s.host.call(advicePrepare.name, { decision: DECISION, revision: "1" }), { ok: true, patch: PATCH });
  assert.deepEqual(await s.host.call(adviceCreateDraft.name, { decision: DECISION, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "unavailable" });
});

test("an answer is read strictly: one object, the asked round, every cited finding once", () => {
  const one = { round: 1 as const, findings: [F1] };
  const two = { round: 2 as const, findings: [F1] };
  assert.deepEqual(parseAdvice(JSON.stringify(FIRST), one), { ok: true, value: FIRST });
  assert.equal(parseAdvice("```json\n" + JSON.stringify(ADVICE, null, 2) + "\n```\n", two).ok, true, "one fence around the whole answer");
  const bad: [string, typeof one | typeof two][] = [
    ["Here it is: " + JSON.stringify(FIRST), one], [JSON.stringify(FIRST), two], [JSON.stringify(ADVICE), one],
    [JSON.stringify({ ...FIRST, status: "approved" }), one], [JSON.stringify({ ...FIRST, checks: [] }), one],
    [JSON.stringify({ ...FIRST, checks: [FIRST.checks[0], FIRST.checks[0]] }), one],
    [JSON.stringify(FIRST).replace("{", '{"chosen":"x",'), one], [JSON.stringify({ ...FIRST, chosen: "a\u202eb" }), one], [" ".repeat(70_000), one],
  ];
  for (const [text, prompt] of bad) assert.equal(parseAdvice(text, prompt).ok, false, text.slice(0, 60));
  const hostile = parseAdvice(JSON.stringify({ ...FIRST, "<b>secret</b>": 1 }), one);
  assert.ok(!hostile.ok && !hostile.error.includes("secret"), "an unknown key is session text and is not repeated");
});

test("the buttons say what they record, and Agree needs a source that somebody opened", () => {
  assert.deepEqual(choices(ADVICE).map((c) => [c.label, c.records]), [["Agree", "approved"], ["Not now", "postponed"], ["Reject", "rejected"]]);
  assert.deepEqual(choices({ ...ADVICE, recommendation: "reject" }).map((c) => c.label), ["Agree", "Not now"]);
  const closed: Advice = { ...ADVICE, checks: [{ finding: F1, result: "could-not-open", quote: "" }] };
  assert.equal(needsSource(ADVICE, []), false);
  assert.equal(needsSource(closed, []), true);
  assert.equal(needsSource(closed, [F1]), false);
  assert.equal(needsSource({ ...closed, recommendation: "postpone" }, []), false);
});

test("a source row never calls an AI check a review", () => {
  const research = [{ linkId: "0007", findings: [{ linkId: "f1", text: "Scans are slow", sourceUrl: "https://example.org/a" }] }];
  const rows = (advice: Advice, opened: string[] = []) => sourceRows(advice, { research } as never, opened)[0]!;
  assert.match(rows(ADVICE).text, /^Checked by AI/);
  const closed: Advice = { ...ADVICE, checks: [{ finding: F1, result: "could-not-open", quote: "" }] };
  assert.deepEqual([rows(closed).canConfirm, rows(closed).confirmed, rows(ADVICE).canConfirm], [true, false, false]);
  assert.match(rows(closed, [F1]).text, /^You opened the page/);
  assert.equal(sourceRows(closed, { research: [] } as never, [])[0]!.canConfirm, false, "nothing to open");
});

test("only undecided proposed features are offered", () => {
  const f = (id: string, status = "proposed") => ({ id, linkId: id, status });
  const d = (statusText: string, id: string) => ({ statusText, features: [{ linkId: id }] });
  const rows = [f("a/1"), f("a/2"), f("a/3"), f("a/4", "planned"), f("a/5")];
  const discover = { decisionLinksComplete: true, decisions: [d("approved", "a/2"), d("postponed", "a/3"), d("proposed", "a/5")] };
  assert.deepEqual(adviceCandidates(rows as never, discover as never).map((x) => x.id), ["a/1", "a/3"]);
  assert.deepEqual(adviceCandidates(rows as never, { ...discover, decisionLinksComplete: false } as never), []);
});

test("a decision carries the local date and only typed words, and the name survives a project switch", () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  const base = { feature: "netlens/0040", base: DECISION.base, advice: ADVICE, answer: "reject", name: " Ada ", now: new Date(2026, 0, 5), opened: [] } as const;
  assert.equal(AdviceDecision.parse(decisionFor({ ...base, note: " Too\n big " })).note, "Too big");
  assert.equal("note" in decisionFor({ ...base, note: "  " }), false);
  assert.equal(nextSettings({ executable: "/e", decider: "Ada", workspace: "/a", project: "a" }, { workspace: "/b", project: "b" } as never).decider, "Ada");
});
