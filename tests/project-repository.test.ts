import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGitHubConfig, readGitHubPublishing } from "../server/github-config.ts";
import { createPlugin } from "../server/plugin.ts";
import { createMilestoneLinkStore, createProposalLinkStore, createReviewLinkStore } from "../server/review-links.ts";
import { decisionCreateDraft, decisionPrepare, type DecisionInput } from "../shared/discover-proposal-contract.ts";
import { proposalsPending } from "../shared/contracts.ts";
import { PublishingStatus, publishingStatus } from "../shared/publishing-contract.ts";
import { fakeServer } from "./fake-server.ts";

const DECISION: DecisionInput = { question: "Which timeline?", chosen: "Local", rationale: "Simple", alternatives: [{ option: "Cloud", why_not: "Needs credentials" }], evidence: ["research:0007#f1"] };
const LINES = ["---", "id: '0003'", "question: Which timeline?", "status: proposed", "chosen: Local", "rationale: Simple", "alternatives:", "  - option: Cloud", "    why_not: Needs credentials", "evidence: [research:0007#f1]", "---"];
const FILE = "decisions/0003-decision.md";
const PATCH = `diff --git a/${FILE} b/${FILE}\nnew file mode 100644\n--- /dev/null\n+++ b/${FILE}\n@@ -0,0 +1,${LINES.length} @@\n${LINES.map((l) => `+${l}\n`).join("")}`;

const token = "github_pat_test";
const one = { repository: "Example/One", workspacePath: "pilot", token };
const both = { ...one, repositories: ["Example/Two"] };
const projectOne = { editorRepository: "example/one", editorWorkspacePath: "pilot" };
const projectTwo = { editorRepository: "Example/two", editorWorkspacePath: "docs/etat-major" };

async function privateFile(t: TestContext, value: unknown) {
  const root = await mkdtemp(join(tmpdir(), "etat-major-destination-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "github.json");
  await writeFile(path, JSON.stringify(value), { mode: 0o600 });
  return { root, path };
}

test("each project publishes to its own repository and folder", async (t) => {
  const { path } = await privateFile(t, both);
  assert.deepEqual(await readGitHubConfig(projectOne, path), { repository: "example/one", workspacePath: "pilot", token });
  assert.deepEqual(await readGitHubConfig(projectTwo, path), { repository: "example/two", workspacePath: "docs/etat-major", token });
  assert.deepEqual(await readGitHubConfig({ editorRepository: "example/two" }, path), { repository: "example/two", workspacePath: "", token });
});

test("a project without a repository, or with one that is not listed, never falls back to another", async (t) => {
  const { path } = await privateFile(t, both);
  for (const values of [{}, { editorRepository: "" }, { editorWorkspacePath: "pilot" }, { editorRepository: "example/three" }, { editorRepository: "other/one", editorWorkspacePath: "pilot" }]) {
    assert.equal(await readGitHubConfig(values, path), undefined, JSON.stringify(values));
  }
});

test("a file that names a folder allows that folder only, until the repository is also listed", async (t) => {
  const { path } = await privateFile(t, one);
  assert.equal(await readGitHubConfig({ editorRepository: "example/one" }, path), undefined);
  assert.equal(await readGitHubConfig({ editorRepository: "example/one", editorWorkspacePath: "other" }, path), undefined);
  const listed = await privateFile(t, { ...one, repositories: ["example/one"] });
  assert.equal((await readGitHubConfig({ editorRepository: "example/one", editorWorkspacePath: "other" }, listed.path))?.workspacePath, "other");
});

test("the file can hold a list only, and a file that allows nothing or has unknown or bad fields is refused", async (t) => {
  const list = await privateFile(t, { token, repositories: ["example/two"] });
  assert.equal((await readGitHubConfig(projectTwo, list.path))?.repository, "example/two");
  for (const bad of [{ token }, { token, repositories: [] }, { token, workspacePath: "pilot", repositories: ["example/two"] }, { ...both, repositories: ["https://github.com/example/two"] }, { ...both, extra: 1 }]) {
    const { path } = await privateFile(t, bad);
    assert.equal(await readGitHubConfig(projectTwo, path), undefined, JSON.stringify(bad));
    assert.deepEqual(await readGitHubPublishing(projectTwo, path), { kind: "off" });
  }
});

test("a long list of repositories is still read", async (t) => {
  const many = Array.from({ length: 63 }, (_, i) => `example-organisation/${"r".repeat(90)}${i}`);
  const { path } = await privateFile(t, { token, repositories: [...many, "example/two"] });
  assert.equal((await readGitHubConfig(projectTwo, path))?.repository, "example/two");
});

test("the publishing status says why, and never carries the token", async (t) => {
  const { path } = await privateFile(t, both);
  const cases = [
    [projectTwo, { kind: "ready", repository: "example/two", workspacePath: "docs/etat-major" }],
    [{}, { kind: "no-repository" }],
    [{ editorRepository: "Example/Three" }, { kind: "not-listed", repository: "example/three", workspacePath: "" }],
  ] as const;
  for (const [values, expected] of cases) {
    const status = await readGitHubPublishing(values, path);
    assert.deepEqual(status, expected);
    assert.deepEqual(PublishingStatus.parse(status), expected);
    assert.ok(!JSON.stringify(status).includes(token));
  }
  await chmod(path, 0o640);
  assert.deepEqual(await readGitHubPublishing(projectTwo, path), { kind: "off" });
});

async function setup(t: TestContext, values: object) {
  const { root, path } = await privateFile(t, both);
  const host = fakeServer({ executable: "/test/etat-major", workspace: root, project: "harbor", ...values });
  const sent: string[] = [];
  const never = async () => { throw new Error("not expected"); };
  const draft = async (config: { repository: string; workspacePath: string }) => {
    sent.push(`${config.repository}:${config.workspacePath}`);
    return { ok: true, number: 5, head: "a".repeat(40) } as never;
  };
  const stop = createPlugin(host.ctx as never, { proposeDecision: async () => ({ ok: true, patch: PATCH }) } as never, Date.now, {
    readConfig: (v) => readGitHubConfig(v, path), readPublishing: (v) => readGitHubPublishing(v, path),
    createDraft: never, createMilestoneDraft: never, createRecordDraft: never, createResearchDraft: never, createResearchReviewDraft: never,
    createDecisionDraft: draft, createAdviceDraft: never, getMilestoneStatus: never, getStatus: never, getProposalStatus: never, prepareEditor: never, checkWorkspace: never,
    links: createReviewLinkStore(join(root, "r")), milestoneLinks: createMilestoneLinkStore(join(root, "m")), proposalLinks: createProposalLinkStore(join(root, "p")),
  });
  t.after(stop);
  return { host, sent };
}

test("switching project switches where a decision goes, and a preview made for one destination is refused for another", async (t) => {
  const { host, sent } = await setup(t, projectTwo);
  const base = host.state.values as object;
  const ask = () => host.call(decisionPrepare.name, { decision: DECISION, revision: "1" }) as Promise<{ draft?: { repository: string; digest: string } }>;
  const publish = (digest: string) => host.call(decisionCreateDraft.name, { decision: DECISION, revision: "1", digest });

  const two = await ask();
  assert.equal(two.draft?.repository, "example/two");
  host.state.values = { ...base, ...projectOne };
  assert.equal((await ask()).draft?.repository, "example/one");
  assert.deepEqual(await publish(two.draft!.digest), { ok: false, code: "changed" });

  host.state.values = { ...base, editorRepository: "", editorWorkspacePath: "" };
  assert.equal((await ask()).draft, undefined);
  assert.deepEqual(await publish(two.draft!.digest), { ok: false, code: "unavailable" });
  assert.deepEqual(await host.call(publishingStatus.name), { kind: "no-repository" });
  assert.deepEqual(await host.call(proposalsPending.name), { kind: "no-destination" });
  assert.deepEqual(sent, []);

  host.state.values = { ...base };
  assert.equal(((await publish(two.draft!.digest)) as { ok: boolean }).ok, true);
  assert.deepEqual(sent, ["example/two:docs/etat-major"]);
});
