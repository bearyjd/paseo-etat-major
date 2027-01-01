import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { adviceCandidates, choices, decisionFor, localDate, needsSource, parseAdvice, sourceRows } from "../client/advice-model.ts";
import { buildDiscoverVm } from "../client/discover-view-model.ts";
import { nextSettings } from "../client/project-switch.ts";
import { parseAdvicePatch } from "../server/advice.ts";
import { newFilesDigest } from "../server/github-review.ts";
import { createPlugin } from "../server/plugin.ts";
import { createProposalLinkStore } from "../server/review-links.ts";
import { createRunner, type Runner } from "../server/runner.ts";
import { Advice, AdviceDecision, AdviceFinding, adviceCreateDraft, advicePrepare, advicePrompt } from "../shared/advice-contract.ts";
import { DiscoverPayload } from "../shared/discover-schema.ts";
import { fakeServer } from "./fake-server.ts";
import { configFor } from "./project-config.ts";
import { SETTINGS, WS, harness } from "./runner-harness.ts";

const fixture = (name: string) => readFileSync(new URL(`../fixtures/exports/${name}`, import.meta.url), "utf8");
const PROMPT = fixture("0.9-dev-advice-prompt.json");
const PATCH = fixture("0.9-dev-advice-decision.patch");
const OVERRULED = fixture("0.9-dev-advice-overruled.patch");
const recorded = JSON.parse(fixture("0.9-dev-advice-decision-input.json"));
const F1 = "research:0007#f1";
const { schema: _schema, feature: _feature, ...rest } = recorded;
const DECISION = AdviceDecision.parse({ ...rest, feature: "netlens/0040", opened: [] });
const ADVICE = DECISION.advice;
const { against: _a, changed: _c, would_change: _w, ...FIRST } = ADVICE;
const CLAIM = "Users report slow scans on large subnets.";
const FOUND = { finding: F1, claim: CLAIM, source: "https://example.org/thread/123", access: "open" as const };
const NETLENS = { ...SETTINGS, project: "netlens" };

const run = (reply: { stdout?: string; stderr?: string; code?: number }) => {
  const h = harness((c) => (c.args[0] === "--version" ? { stdout: "etat-major 0.9.0\n" } : reply));
  return { h, runner: createRunner(h.deps) };
};

test("the prompt comes from `advice prompt`, and a round file holds only the earlier answer and the remark", async () => {
  const { h, runner } = run({ stdout: PROMPT });
  const got = await runner.advicePrompt(NETLENS, "netlens/0040");
  assert.ok(got.ok && got.value.round === 1 && got.value.prompt.startsWith("Advise a person"));
  assert.deepEqual(got.value.findings, [FOUND]);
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
  // Whatever the answer does not lead to is refused, wherever it is added or changed. The hunk keeps its line count.
  for (const [from, to] of [["+chosen: Show results as they arrive.", "+chosen: Something else."], ["+rationale: The report", "+rationale: No report"], ["?'\n", " now?!'\n"],
    ["why_not: It floods", "why_not: It helps"], ["changed: The parallel", "changed: The serial"], ["would_change: A second", "would_change: A third"], ["quote: scans", "quote: scan"]] as const) {
    assert.ok(PATCH.includes(from), from);
    assert.equal(parseAdvicePatch(PATCH.replace(from, to), DECISION), undefined, to);
  }
  const longer = (line: string, before: string) => PATCH.replace(/\+1,(\d+) @@/, (_m, n) => `+1,${Number(n) + 1} @@`).replace(before, `${line}\n${before}`);
  assert.equal(parseAdvicePatch(longer("+supersedes: decision:0012", "+advice:"), DECISION), undefined);
  assert.equal(parseAdvicePatch(longer("+  reviewed_by: Ada", "+  recommendation:"), DECISION), undefined);
  assert.equal(parseAdvicePatch(`${longer("", "\u0000")}+More text.\n`, DECISION), undefined);
  for (const [line, before] of [["+# Reviewed by Ada", "+advice:"], ["+# Reviewed by Ada", "+id:"], ["+  # Reviewed by Ada", "+  against:"], ["+# Reviewed by Ada", "+---\n+"]] as const) {
    if (PATCH.includes(before)) assert.equal(parseAdvicePatch(longer(line, before), DECISION), undefined, before);
  }
  assert.equal(parseAdvicePatch(PATCH.replace("+decided_by: human", "+decided_by: human # and reviewed"), DECISION), undefined);
  const commented = longer("+# Reviewed by Ada", "+advice:");
  for (const end of ["+--- \n", "+---\t\n", "+---\n\\ No newline at end of file\n"]) assert.equal(parseAdvicePatch(commented.replace(/\+---\n$/, end), DECISION), undefined, JSON.stringify(end));
  for (const value of ["&Reviewed-by-Ada human", "!reviewed human"]) assert.equal(parseAdvicePatch(PATCH.replace("+decided_by: human", `+decided_by: ${value}`), DECISION), undefined, value);
  assert.equal(parseAdvicePatch(PATCH.replace("followed: true", "followed: false"), DECISION), undefined);
  for (const [from, to] of [["provenance: ai-generated", "provenance: human"], ["checked_by: ai", "checked_by: person"], ["decided_by: human", "decided_by: agent"], ["decisions/0014", "research/0014"]] as const) {
    assert.equal(parseAdvicePatch(PATCH.replaceAll(from, to), DECISION), undefined, to);
  }
});

test("overruling the advice is checked against the person's own words", () => {
  const reject = OVERRULED.replaceAll("NOTE", "We will drop scanning.");
  const decision: AdviceDecision = { ...DECISION, answer: "reject", note: "We will drop scanning." };
  assert.equal(parseAdvicePatch(reject, decision)?.id, "0014");
  assert.equal(parseAdvicePatch(reject, { ...decision, note: undefined }), undefined);
  assert.equal(parseAdvicePatch(OVERRULED.replaceAll("NOTE", "Something else."), decision), undefined);
  assert.equal(parseAdvicePatch(reject.replace("+rationale: We will", "+rationale: They will"), decision), undefined, "each place is checked");
});

test("a page the person confirmed carries the day, and no other day", () => {
  const patch = fixture("0.9-dev-advice-confirmed.patch");
  const decision: AdviceDecision = { ...DECISION, opened: [F1], advice: { ...ADVICE, checks: [{ finding: F1, result: "could-not-open", quote: "" }] } };
  assert.equal(parseAdvicePatch(patch, decision)?.id, "0014");
  assert.ok(/checked_on: 2026-12-26/.test(patch));
  assert.equal(parseAdvicePatch(patch.replace("checked_on: 2026-12-26", "checked_on: 2026-12-25"), decision), undefined);
});

test("the final answer is checked by État-major before it is shown", async () => {
  const round = { base: DECISION.base, answer: ADVICE };
  const { h, runner } = run({ stdout: "ok\n" });
  assert.deepEqual(await runner.adviceCheck(NETLENS, "netlens/0040", round), { ok: true });
  assert.deepEqual(h.calls[1]!.args.slice(0, 3), ["advice", "check", "feature:netlens/0040"]);
  assert.equal((await run({ stdout: "" }).runner.adviceCheck(NETLENS, "netlens/0040", round)).ok, false);
  assert.deepEqual(await run({ code: 2, stderr: "error: advice.json: field 'answer.rationale': redaction check found sensitive content\n" }).runner.adviceCheck(NETLENS, "netlens/0040", round),
    { ok: false, code: "refused", message: "Field 'answer.rationale': redaction check found sensitive content" });
});

async function server(options: { config?: boolean; patch?: string } = {}) {
  const root = await mkdtemp(join(tmpdir(), "paseo-advice-"));
  const host = fakeServer({ executable: "/test/etat-major", workspace: root, project: "netlens" });
  const published: unknown[][] = [];
  const config = { repository: "example/project", token: "github_pat_test", workspacePath: "pilot" };
  const { schema: _s, feature: _f, ...value } = JSON.parse(PROMPT);
  const stop = createPlugin(host.ctx as never, {
    advicePrompt: async () => ({ ok: true, value }),
    adviceDecide: async () => ({ ok: true, patch: options.patch ?? PATCH }),
  } as unknown as Runner, Date.now, {
    readConfig: configFor(host, () => options.config === false ? undefined : config),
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

test("a patch that does not match the answer is neither shown nor published", async (t) => {
  const s = await server({ patch: PATCH.replace("status: approved", "status: rejected") });
  t.after(s.stop);
  assert.deepEqual(await s.host.call(advicePrepare.name, { decision: DECISION, revision: "1" }), { ok: false, code: "unavailable" });
  assert.deepEqual(await s.host.call(adviceCreateDraft.name, { decision: DECISION, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "changed" });
  assert.equal(s.published.length, 0);
});

test("without publishing, the patch is returned and nothing is offered", async (t) => {
  const s = await server({ config: false });
  t.after(s.stop);
  assert.deepEqual(await s.host.call(advicePrepare.name, { decision: DECISION, revision: "1" }), { ok: true, patch: PATCH });
  assert.deepEqual(await s.host.call(adviceCreateDraft.name, { decision: DECISION, revision: "1", digest: "0".repeat(64) }), { ok: false, code: "unavailable" });
});

test("an answer is read strictly: one object, the asked round, every cited finding once", () => {
  const one = { round: 1 as const, findings: [FOUND] };
  const two = { round: 2 as const, findings: [FOUND] };
  assert.deepEqual(parseAdvice(JSON.stringify(FIRST), one), { ok: true, value: FIRST });
  assert.equal(parseAdvice("```json\n" + JSON.stringify(ADVICE, null, 2) + "\n```\n", two).ok, true, "one fence around the whole answer");
  const bad: [string, typeof one | typeof two][] = [
    ["Here it is: " + JSON.stringify(FIRST), one], [JSON.stringify(FIRST), two], [JSON.stringify(ADVICE), one],
    [JSON.stringify({ ...FIRST, status: "approved" }), one], [JSON.stringify({ ...FIRST, checks: [] }), one],
    [JSON.stringify({ ...FIRST, checks: [FIRST.checks[0], FIRST.checks[0]] }), one],
    [JSON.stringify(FIRST).replace("{", '{"chosen":"x",'), one], [JSON.stringify({ ...FIRST, chosen: "a\u202eb" }), one], [" ".repeat(70_000), one],
  ];
  for (const [text, prompt] of bad) assert.equal(parseAdvice(text, prompt).ok, false, text.slice(0, 60));
  const quoted = (result: string, quote: string) => JSON.stringify({ ...FIRST, checks: [{ finding: F1, result, quote }] });
  for (const [result, quote] of [["supported", ""], ["partly", ""], ["not-supported", "x"], ["could-not-open", "x"]] as const) assert.equal(parseAdvice(quoted(result, quote), one).ok, false, result);
  for (const access of ["withheld", "undated", "none"] as const) {
    const source = access === "undated" ? FOUND.source : null;
    assert.equal(AdviceFinding.safeParse({ ...FOUND, source, access }).success, true, access);
    assert.equal(AdviceFinding.safeParse({ ...FOUND, source: source === null ? FOUND.source : null, access }).success, false, access);
    assert.equal(parseAdvice(JSON.stringify(FIRST), { round: 1, findings: [{ finding: F1, claim: CLAIM, source, access }] }).ok, false, access);
  }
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

test("a source row never calls an AI check a review, and shows the exact address that was asked about", () => {
  const exact = { ...FOUND, source: "https://example.org/item?id=41" };
  const rows = (advice: Advice, opened: string[] = [], found: AdviceFinding = exact) => sourceRows(advice, [found], opened)[0]!;
  assert.match(rows(ADVICE).text, /^Checked by AI/);
  assert.equal(rows(ADVICE).url, "https://example.org/item?id=41", "the export drops the query, which can name another page");
  assert.equal(rows(ADVICE).claim, CLAIM);
  const closed: Advice = { ...ADVICE, checks: [{ finding: F1, result: "could-not-open", quote: "" }] };
  assert.deepEqual([rows(closed).canConfirm, rows(closed).confirmed, rows(ADVICE).canConfirm], [true, false, false]);
  assert.match(rows(closed, [F1]).text, /^You opened the page/);
  const withheld = rows(closed, [], { finding: F1, claim: CLAIM, source: null, access: "withheld" });
  assert.deepEqual([withheld.url, withheld.canConfirm, /may be private/.test(withheld.text)], [null, true, true]);
  const undated = { ...FOUND, access: "undated" as const };
  assert.deepEqual([rows(closed, [], undated).url, rows(closed, [], undated).canConfirm, /^No date is recorded/.test(rows(closed, [], undated).text)], [FOUND.source, true, true]);
  const against: Advice = { ...ADVICE, checks: [{ finding: F1, result: "not-supported", quote: "" }] };
  assert.deepEqual([rows(against, [], undated).canConfirm, /does not support/.test(rows(against, [], undated).text)], [false, true]);
  assert.equal(rows(closed, [], { finding: F1, claim: CLAIM, source: null, access: "none" }).canConfirm, false, "nobody can confirm it");
});

test("only undecided proposed features are offered", () => {
  const f = (id: string, status = "proposed") => ({ id, linkId: id, status });
  // Rows from a real export, so the statuses are the ones the screen gets.
  const data = DiscoverPayload.parse(JSON.parse(fixture("harbor-discover.json")));
  const d = (status: "approved" | "postponed" | "proposed", id: string) => ({ ...data.decisions[0]!, status, features: [id] });
  data.decisions = [d("approved", "a/2"), d("postponed", "a/3"), d("proposed", "a/5")];
  const rows = [f("a/1"), f("a/2"), f("a/3"), f("a/4", "planned"), f("a/5")];
  const discover = buildDiscoverVm({ data, exportedAt: "2026-12-26T00:00:00Z", version: "1" });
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

test("a decision whose reasons an AI agent wrote says so, and an overruled or older one does not", () => {
  const data = DiscoverPayload.parse(JSON.parse(fixture("harbor-discover.json")));
  const base = data.decisions[0]!;
  data.decisions = [{ ...base, decided_name: "Ada", advice: { followed: true } }, { ...base, advice: { followed: false } }, base];
  const rows = buildDiscoverVm({ data, exportedAt: "2026-12-26T00:00:00Z", version: "1" }).decisions;
  assert.deepEqual(rows.map((r) => r.adviceText !== null), [true, false, false]);
  assert.match(rows[0]!.dateText, / by Ada$/);
});
