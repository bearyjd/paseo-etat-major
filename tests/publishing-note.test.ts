import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import * as contract from "../shared/publishing-contract.ts";
import type { PublishingStatus } from "../shared/publishing-contract.ts";
import { makeStyles } from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import * as sanitizeModule from "../shared/sanitize.ts";
import { proposalsFrom } from "../client/proposals.ts";
import { hookRuntime, load, texts } from "./ui-harness.ts";

const styles = makeStyles(sentinelTheme as never, { compact: false });

async function shown(reply: unknown) {
  const h = hookRuntime();
  const asked: string[] = [];
  const { PublishingNote } = load("PublishingNote.tsx", {
    react: h.react, "../shared/publishing-contract.ts": contract,
    "@getpaseo/plugin/client": { useRpc: (rpc: { name: string }) => async () => { asked.push(rpc.name); if (reply instanceof Error) throw reply; return reply; } },
  });
  const draw = () => texts(h.render(PublishingNote as never, { styles, revision: "1" })).join(" ");
  assert.equal(draw(), "", "nothing is claimed before the host answers");
  for (let i = 0; i < 8; i++) await Promise.resolve();
  const text = draw();
  assert.deepEqual(asked, ["etat-major.publishing.status"]);
  return text;
}

test("Settings says where the project's drafts go, or why there are none", async () => {
  const cases: [PublishingStatus, RegExp][] = [
    [{ kind: "ready", repository: "example/two", workspacePath: "docs/etat-major" }, /go to example\/two, folder docs\/etat-major\.$/],
    [{ kind: "ready", repository: "example/two", workspacePath: "" }, /go to example\/two, main folder\.$/],
    [{ kind: "no-repository" }, /off for this project until you save its repository here/],
    [{ kind: "not-listed", repository: "example/three", workspacePath: "pilot" }, /does not allow example\/three, folder pilot\. Add the repository to "repositories"/],
    [{ kind: "off" }, /no private GitHub file/],
  ];
  for (const [status, expected] of cases) assert.match(await shown(status), expected);
});

test("an answer that is not understood, or none, is reported as not checked", async () => {
  for (const reply of [{ kind: "ready" }, { kind: "ready", repository: "https://evil.example", workspacePath: "" }, new Error("secret")]) {
    assert.equal(await shown(reply), "Saved settings: Could not check where drafts go.");
  }
});

test("every screen that can offer a draft explains a patch without one, and Settings shows the destination", () => {
  const source = (name: string) => readFileSync(new URL(`../client/${name}`, import.meta.url), "utf8");
  const offers = readdirSync(new URL("../client", import.meta.url)).filter((f) => f.endsWith(".tsx") && /"Create draft PR"|opens a draft pull request in/.test(source(f)));
  assert.ok(offers.length >= 6, offers.join());
  for (const f of offers) assert.match(source(f), /<PatchOnlyNote styles=|\{DRAFTS_OFF\}/, f);
  assert.match(source("SettingsPage.tsx"), /<PublishingNote styles=/);
});

test("typing another project or workspace drops the repository of the old one, unless it is typed too", () => {
  const { clean } = load("SettingsPage.tsx", {
    react: {}, "@getpaseo/plugin/client": {}, "@getpaseo/plugin/client/ui": {}, "../shared/sanitize.ts": sanitizeModule, "./settings-def.ts": {}, "./view-model.ts": {},
  }) as { clean: (draft: object, base: object) => Record<string, unknown> };
  const base = { executable: "/x", workspace: "/a", project: "one", editorRepository: "example/one", editorWorkspacePath: "pilot", decider: "Ada" };
  const same = (a: unknown, b: unknown) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b);
  same(clean({ project: "two" }, base), { executable: "/x", workspace: "/a", project: "two", decider: "Ada" });
  same(clean({ workspace: "/b" }, base), { executable: "/x", workspace: "/b", project: "one", decider: "Ada" });
  same(clean({ project: "two", editorRepository: "example/two" }, base), { executable: "/x", workspace: "/a", project: "two", editorRepository: "example/two", decider: "Ada" });
  for (const draft of [{}, { project: " one " }, { decider: "Ada" }]) same(clean(draft, base), base);
  same(clean({ workspace: "/a", project: "one" }, { editorRepository: "example/one" }), { workspace: "/a", project: "one", editorRepository: "example/one" });
});

test("Needs you says that earlier pull requests are not checked when the project has no destination", () => {
  const loaded = proposalsFrom({ kind: "no-destination" }, null);
  assert.equal(loaded.state, "no-destination");
  const rt = hookRuntime();
  const { NeedsYouCard } = load("NeedsYouCard.tsx", { react: rt.react, "../shared/sanitize.ts": sanitizeModule, "./controls.tsx": load("controls.tsx") });
  const queue = { rows: [], blockedCount: 0, sourcesMissing: 0, incomplete: false };
  const text = (proposalsState: string) => texts(rt.render(NeedsYouCard as never, { styles, queue, discoverState: "ok", proposalsState, exportedAtText: "just now" })).join(" ");
  assert.match(text(loaded.state), /Nothing else needs a decision.*not checked, because its repository is not set up/);
  assert.match(text("not-configured"), /Nothing needs a decision right now\.$/);
});
