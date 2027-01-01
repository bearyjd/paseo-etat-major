import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import * as contract from "../shared/publishing-contract.ts";
import type { PublishingStatus } from "../shared/publishing-contract.ts";
import { makeStyles } from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import * as sanitizeModule from "../shared/sanitize.ts";
import { proposalsFrom } from "../client/proposals.ts";
import { hookRuntime, hosts, load, texts, type Node, type Props } from "./ui-harness.ts";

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

// The Settings page over inputs that, like the host's, read their value only when they mount (again after a new key).
function settingsPage(values: Record<string, unknown>) {
  const h = hookRuntime();
  const state = { status: "ready", revision: "1", values, saving: false, save: async (v: Record<string, unknown>) => {
    state.values = JSON.parse(JSON.stringify(v)); state.revision = String(Number(state.revision) + 1); return true;
  } };
  const jsx = (type: unknown, props: Props, key?: string) => ({ type, props: key === undefined ? props : { ...props, cardKey: key } });
  const { SettingsPage } = load("SettingsPage.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" }, react: h.react, "@getpaseo/plugin/client": { useSettings: () => state },
    "@getpaseo/plugin/client/ui": { SettingsAction: "Action", SettingsCard: "Card", SettingsInput: "Input", SettingsSection: "Section" },
    "../shared/sanitize.ts": sanitizeModule, "./settings-def.ts": {}, "./view-model.ts": { PERMISSION_FIX_TEMPLATE: [] }, "./FixTemplate.tsx": { FixTemplate: () => null },
  });
  const mounted = new Map<string, string>();
  const draw = (): Map<string, Node> => {
    const inputs = new Map<string, Node>(), live = new Set<string>();
    for (const card of h.render(SettingsPage, { styles, onDone: () => {} }).filter((n) => n.type === "Card")) {
      for (const input of hosts(card.props.children).filter((n) => n.type === "Input")) {
        const id = `${card.props.cardKey}|${input.props.label}`;
        live.add(id);
        if (!mounted.has(id)) mounted.set(id, input.props.initialValue as string);
        inputs.set(input.props.label as string, { ...input, props: { ...input.props, id } });
      }
    }
    for (const id of mounted.keys()) if (!live.has(id)) mounted.delete(id);
    return inputs;
  };
  draw();
  return {
    type(label: string, text: string) { const i = draw().get(label)!; mounted.set(i.props.id as string, text); (i.props.onChangeText as (t: string) => void)(text); draw(); },
    async save() { draw(); (h.render(SettingsPage, { styles, onDone: () => {} }).find((n) => n.type === "Action" && n.props.label === "Save")!.props.onPress as () => void)(); await new Promise((r) => setImmediate(r)); draw(); },
    screen: () => Object.fromEntries([...draw()].map(([label, i]) => [label, mounted.get(i.props.id as string)])),
    saved: () => state.values,
    remote(v: Record<string, unknown>) { state.values = v; state.revision = String(Number(state.revision) + 1); draw(); },
  };
}
const ONE = { executable: "/x", workspace: "/a", project: "one", editorRepository: "example/one", editorWorkspacePath: "pilot" };

test("a repository saved for one project does not follow the next one typed", async () => {
  const page = settingsPage(ONE);
  page.type("Repository", "example/uno");
  await page.save();
  assert.equal(page.saved().editorRepository, "example/uno");
  page.type("Project", "two");
  assert.deepEqual([page.screen().Project, page.screen().Repository, page.screen()["Workspace folder"]], ["two", "", ""], "cleared on the screen before saving");
  await page.save();
  assert.deepEqual(page.saved(), { executable: "/x", workspace: "/a", project: "two" });
});

test("what Settings shows is what it saves, also when only one of the two fields is typed again", async () => {
  const page = settingsPage(ONE);
  page.type("Project", "two");
  page.type("Repository", "example/two");
  assert.deepEqual([page.screen().Repository, page.screen()["Workspace folder"]], ["example/two", ""]);
  page.type("Workspace folder", "docs");
  await page.save();
  assert.deepEqual(page.saved(), { executable: "/x", workspace: "/a", project: "two", editorRepository: "example/two", editorWorkspacePath: "docs" });
  assert.deepEqual([page.screen().Project, page.screen().Repository, page.screen()["Workspace folder"]], ["two", "example/two", "docs"]);
  page.type("Project", "one");
  page.type("Project", "two");
  assert.deepEqual([page.screen().Repository, page.screen()["Workspace folder"]], ["example/two", "docs"], "back on the saved project, its own values return");
});

test("a repository typed for one project is dropped when the project changes again, here or on another device", async () => {
  const page = settingsPage(ONE);
  page.type("Project", "two");
  page.type("Repository", "example/two");
  page.type("Project", "three");
  assert.equal(page.screen().Repository, "");
  await page.save();
  assert.deepEqual(page.saved(), { executable: "/x", workspace: "/a", project: "three" });

  const other = settingsPage(ONE);
  other.type("Your name", "Ada");
  other.type("Repository", "example/uno");
  other.remote({ ...ONE, project: "two", editorRepository: "example/two", editorWorkspacePath: "docs" });
  assert.deepEqual([other.screen().Repository, other.screen()["Workspace folder"], other.screen()["Your name"]], ["example/two", "docs", "Ada"]);
  other.type("Your name", "Ada B");
  await other.save();
  assert.deepEqual(other.saved(), { executable: "/x", workspace: "/a", project: "two", editorRepository: "example/two", editorWorkspacePath: "docs", decider: "Ada B" });
});
