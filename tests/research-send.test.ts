import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as send from "../client/research-send.ts";
import { makeStyles } from "../client/styles.ts";
import * as sanitize from "../shared/sanitize.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

const PROJECT = "harbor";
const BRIEF = "# Project competitor research and roadmap brief\n\nProject: harbor\n";
const session = { id: "research-id", title: "Research", labels: { "etat-major-research": PROJECT } };
const reply = (agents: readonly unknown[], hasMore = false) => ({ entries: agents.map((agent) => ({ agent })), pageInfo: { hasMore } });

test("research session lookup uses an exact label and rejects missing, hidden or ambiguous matches", async () => {
  let options: unknown;
  let answer = reply([session]);
  const agents = { list: async (input: unknown) => { options = input; return answer; } } as never;
  assert.deepEqual(await send.findResearchSession(agents, PROJECT), { kind: "found", agentId: session.id, title: "Research" });
  assert.deepEqual(options, {
    filter: { labels: { "etat-major-research": PROJECT }, includeArchived: false, includeInternal: false, includeBackground: false },
    page: { limit: 2 },
  });
  for (const entries of [[], [{ ...session, archivedAt: "2026-12-06" }], [{ ...session, internal: true }],
    [{ ...session, background: true }], [{ ...session, labels: { "etat-major-research": "other" } }]]) {
    answer = reply(entries);
    assert.equal((await send.findResearchSession(agents, PROJECT)).kind, "missing");
  }
  for (const response of [reply([session, { ...session, id: "two" }]), reply([session], true)]) {
    answer = response;
    assert.equal((await send.findResearchSession(agents, PROJECT)).kind, "ambiguous");
  }
  assert.equal((await send.findResearchSession(agents, "Not A Project")).kind, "invalid");
});

test("sending queues behind a running turn, passes nothing else and never reads a reply", async () => {
  const calls: unknown[][] = [];
  const handle = { send: async (...args: unknown[]) => { calls.push(args); } };
  let refId: unknown;
  const agents = { ref: (id: unknown) => (refId = id, handle) } as never;
  await send.sendBrief(agents, "research-id", BRIEF);
  assert.equal(refId, "research-id");
  assert.deepEqual(calls, [[BRIEF, { activeTurnBehavior: "queue" }]]);
});

// A component test: the host, session lookup and the send are all stubs.
function panel(options: { agents?: readonly unknown[]; hasMore?: boolean; sendFails?: boolean; withSend?: boolean; waitForSend?: Promise<void> } = {}) {
  const rt = hookRuntime();
  const sent: unknown[][] = [];
  const copied: string[] = [];
  const opened: Record<string, string>[] = [];
  let lookups = 0;
  let matches = options.agents ?? [session];
  const agents = {
    list: async () => (lookups++, reply(matches, options.hasMore)),
    ref: () => ({
      send: async (...args: unknown[]) => {
        sent.push(args);
        await options.waitForSend;
        if (options.sendFails) throw new Error("Update the Paseo host to queue a message behind a running turn without an agent sender.");
      },
    }),
  };
  const { BriefSend } = load("BriefSend.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput" },
    "@getpaseo/plugin/client": { usePaseo: () => ({ agents }) },
    "./controls.tsx": load("controls.tsx"),
    "./research-send.ts": send,
    "../shared/sanitize.ts": sanitize,
  });
  const props: Props = {
    styles: makeStyles(sentinelTheme, { compact: true }), hostId: "host-1", project: PROJECT, text: BRIEF,
    copy: async (value: string) => { copied.push(value); },
    openAgent: (input: Record<string, string>) => opened.push(input),
  };
  return { sent, copied, opened, matches: (value: readonly unknown[]) => { matches = value; }, lookups: () => lookups, settle: () => rt.settle(BriefSend, props) };
}

test("nothing is looked up or sent until Send to session, and nothing is sent until the confirming tap", async () => {
  const p = panel();
  const first = await p.settle();
  assert.equal(p.lookups(), 0);
  assert.deepEqual(p.sent, []);
  press(first, "Send to session");
  const confirm = await p.settle();
  assert.equal(p.lookups(), 1);
  assert.deepEqual(p.sent, []);
  // The full text and the target are on screen before the tap.
  assert(confirm.some((n) => n.type === "TextInput" && n.props.editable === false && n.props.value === BRIEF));
  assert(texts(confirm).some((t) => t.includes("Research") && t.includes(session.id)));
  press(confirm, "Cancel");
  const after = await p.settle();
  assert(!after.some((n) => n.type === "TextInput"));
  assert.deepEqual(p.sent, []);
});

test("the confirming tap sends exactly the displayed text once, queued, and does not read a reply", async () => {
  let release!: () => void;
  const p = panel({ waitForSend: new Promise<void>((r) => { release = r; }) });
  press(await p.settle(), "Send to session");
  const confirm = await p.settle();
  const shown = confirm.find((n) => n.type === "TextInput")?.props.value;
  press(confirm, "Send brief");
  press(confirm, "Send brief");
  release();
  const done = await p.settle();
  assert.deepEqual(p.sent, [[shown, { activeTurnBehavior: "queue" }]]);
  assert.equal(shown, BRIEF);
  assert(texts(done).some((t) => t.includes("Brief sent")));
  assert(texts(done).some((t) => t.includes("does not read")));
  press(done, "Open session");
  assert.equal(JSON.stringify(p.opened), JSON.stringify([{ agentId: session.id, serverId: "host-1" }]));
});

test("no labelled session sends nothing and shows how to label one", async () => {
  const p = panel({ agents: [] });
  press(await p.settle(), "Send to session");
  const view = await p.settle();
  assert(texts(view).some((t) => t.includes(`paseo agent update <id> --label etat-major-research=${PROJECT}`)));
  assert(!texts(view).includes("Send brief"));
  assert.deepEqual(p.sent, []);
});

test("several labelled sessions send nothing", async () => {
  const p = panel({ agents: [session, { ...session, id: "two" }] });
  press(await p.settle(), "Send to session");
  const view = await p.settle();
  assert(texts(view).some((t) => t.includes("More than one session")));
  assert.deepEqual(p.sent, []);
});

test("confirmation refuses a missing, ambiguous or replaced label", async () => {
  for (const next of [[], [session, { ...session, id: "another" }], [{ ...session, id: "another" }]]) {
    const p = panel();
    press(await p.settle(), "Send to session");
    const confirmation = await p.settle();
    p.matches(next);
    press(confirmation, "Send brief");
    assert.deepEqual(p.sent, []);
    assert.ok(texts(await p.settle()).some(t => t.includes("Nothing was sent")));
  }
});

test("a rejected send falls back to copy and open with a plain message", async () => {
  const p = panel({ sendFails: true });
  press(await p.settle(), "Send to session");
  press(await p.settle(), "Send brief");
  const view = await p.settle();
  assert(texts(view).some((t) => t.includes("could not confirm") && t.includes("check the session before pasting")));
  assert(!texts(view).some((t) => t.includes("could not send")));
  assert(!texts(view).some((t) => t.includes("Brief sent")));
  press(view, "Copy brief");
  assert.deepEqual(p.copied, [BRIEF]);
  press(await p.settle(), "Open session");
  assert.equal(JSON.stringify(p.opened), JSON.stringify([{ agentId: session.id, serverId: "host-1" }]));
  assert.equal(p.sent.length, 1);
});

test("only a decision or advice send can read its own reply, no environment or session creation", () => {
  const src = readFileSync(new URL("../client/research-send.ts", import.meta.url), "utf8");
  for (const re of [/\benv\b/, /\.create\s*\(/, /\.run\s*\(/, /\.queue\b/, /\bsourceAgent/, /activeTurnBehavior:\s*"(?:steer|interrupt)"/]) {
    assert.doesNotMatch(src, re);
  }
  assert.doesNotMatch(src.split("async function sendForAnswer")[0]!, /\.timeline\b/);
  assert.doesNotMatch(src, /export async function sendForAnswer/);
  assert.equal(src.match(/\.timeline\b/g)?.length, 1);
  assert.equal(src.match(/\.send\s*\(/g)?.length, 1);
  assert.match(src, /activeTurnBehavior:\s*"queue"/);
});
