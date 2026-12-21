import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const SKIP_DIRS = new Set(["node_modules", ".git", "tests", "fixtures"]);
const SOURCE = /\.(m?[jt]s|cjs|tsx?)$/;
const RUNNER = "server/runner.ts";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : sources(p);
    return SOURCE.test(e.name) ? [p] : [];
  });
}

const files = sources(root).map((p) => ({ rel: relative(root, p), text: readFileSync(p, "utf8") }));

// The only files allowed to hold a pattern that is otherwise forbidden everywhere.
const SEND_MODULE = "client/research-send.ts";
const ALLOWED: Readonly<Record<string, string>> = {
  "network fetch outside the GitHub review adapter": "server/github-review.ts",
  "timeline outside the decision send module": SEND_MODULE,
  "message send outside the research send module": SEND_MODULE,
  "session handle outside the research send module": SEND_MODULE,
};

const CHILD = /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'](?:node:)?child_process["']/;

// [name, pattern, sample that must match]
const FORBIDDEN: ReadonlyArray<readonly [string, RegExp, string]> = [
  ["node:http", /["'](?:node:)?http["']/, 'import h from "node:http"'],
  ["node:https", /["'](?:node:)?https["']/, 'import h from "https"'],
  ["node:http2", /["'](?:node:)?http2["']/, 'import h from "node:http2"'],
  ["node:net", /["'](?:node:)?net["']/, 'import n from "node:net"'],
  ["node:tls", /["'](?:node:)?tls["']/, 'import t from "node:tls"'],
  ["node:dns", /["'](?:node:)?dns(?:\/promises)?["']/, 'import d from "node:dns/promises"'],
  ["node:dgram", /["'](?:node:)?dgram["']/, 'import d from "node:dgram"'],
  ["node:worker_threads", /["'](?:node:)?worker_threads["']/, 'import w from "node:worker_threads"'],
  ["network fetch outside the GitHub review adapter", /\bfetch\s*\(|\bglobalThis\.fetch\b/, "await fetch(url)"],
  ["timeline outside the decision send module", /\.timeline\b/, "handle.timeline.refetch()"],
  ["message send outside the research send module", /\.send\s*\(/, "agents.ref(id).send(text)"],
  ["session handle outside the research send module", /\bagents\.ref\s*\(/, "agents.ref(id)"],
  ["WebSocket", /\bWebSocket\b/, "new WebSocket(u)"],
  ["XMLHttpRequest", /\bXMLHttpRequest\b/, "new XMLHttpRequest()"],
  ["process.binding", /\bprocess\.binding\b/, "process.binding('tcp_wrap')"],
  ["eval(", /\beval\s*\(/, "eval(x)"],
  ["new Function", /\bnew\s+Function\b/, "new Function('a')"],
  ["dynamic import(", /\bimport\s*\(/, "await import(x)"],
  ["agent. hook", /\bagent\./, "ctx.agent.send()"],
  [".createAgent", /\.createAgent\b/, "api.createAgent({})"],
  ["runAgent", /\brunAgent\b/, "runAgent()"],
  [".claude", /\.claude/, 'join(home, ".claude")'],
  [".codex", /\.codex/, '"~/.codex"'],
  ["zerosub", /zerosub/i, "zerosub"],
];

test("guard scans at least the entry files", () => {
  const rels = files.map((f) => f.rel);
  assert.ok(rels.includes("index.server.ts"));
  assert.ok(rels.includes("index.client.tsx"));
});

test("child_process is imported only from server/runner.ts", () => {
  const offenders = files.filter((f) => f.rel !== RUNNER && CHILD.test(f.text)).map((f) => f.rel);
  assert.deepEqual(offenders, []);
});

for (const [name, re] of FORBIDDEN) {
  test(`no source uses ${name}`, () => {
    const allowed = ALLOWED[name] ?? null;
    const offenders = files.filter((f) => f.rel !== allowed && re.test(f.text)).map((f) => f.rel);
    assert.deepEqual(offenders, []);
  });
}

test("every forbidden pattern matches its own violation sample", () => {
  for (const [name, re, sample] of FORBIDDEN) assert.ok(re.test(sample), `pattern for ${name} missed its sample`);
});

test("child_process pattern catches ESM, CJS and .mjs-style requires", () => {
  assert.ok(CHILD.test('import { execFile } from "node:child_process";'));
  assert.ok(CHILD.test("const c = require('child_process')"));
  assert.ok(CHILD.test('const { spawn } = require("node:child_process");'));
  assert.ok(SOURCE.test("evil.mjs") && SOURCE.test("evil.cjs") && SOURCE.test("evil.js"));
});

test("the research send module is the one allowed place that sends, and it only queues", () => {
  const module = files.find((f) => f.rel === SEND_MODULE);
  assert.ok(module, "the send module must exist at its allow-listed path");
  assert.equal(module.text.match(/\.send\s*\(/g)?.length, 1, "exactly one send call");
  assert.equal(module.text.match(/\bagents\.ref\s*\(/g)?.length, 1, "exactly one session handle");
  assert.match(module.text, /\.send\(text, \{ activeTurnBehavior: "queue", \.\.\.\(messageId \? \{ messageId \} : \{\}\) \}\)/);
  assert.doesNotMatch(module.text, /\bsteer\b|\binterrupt\b|\benv\b|\.create\s*\(|\.run\s*\(/);
});

test("the allow-list names exactly the send module, and its patterns still catch a send elsewhere", () => {
  assert.deepEqual([...new Set(Object.values(ALLOWED))].sort(), ["client/research-send.ts", "server/github-review.ts"]);
  for (const sample of ["await agents.ref(id).send(text)", "handle.send(text, { activeTurnBehavior: \"queue\" })", "agents.ref (id)"]) {
    assert.ok(FORBIDDEN.some(([name, re]) => ALLOWED[name] === SEND_MODULE && re.test(sample)), sample);
  }
  // A copy of the module under any other path would be reported.
  const elsewhere = files.filter((f) => f.rel !== SEND_MODULE && /\.send\s*\(/.test(f.text));
  assert.deepEqual(elsewhere, []);
});
