import { test } from "node:test";
import assert from "node:assert/strict";
import * as handoff from "../client/session-handoff.ts";
import { makeStyles } from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts } from "./ui-harness.ts";

const TASK = "harbor/0003";
const existing = { id: "existing-id", labels: { "etat-major-task": TASK } };
const fromHost = (sessions: readonly unknown[], hasMore = false) => ({
  entries: sessions.map((session) => ({ agent: session })),
  pageInfo: { hasMore },
});

test("task session lookup uses an exact label and rejects missing, hidden or ambiguous matches", async () => {
  let options: unknown;
  let reply = fromHost([existing]);
  const lookup = { list: async (input: unknown) => { options = input; return reply; } } as never;
  assert.deepEqual(await handoff.findTaskSession(lookup, TASK), { kind: "found", agentId: existing.id });
  assert.deepEqual(options, {
    filter: { labels: { "etat-major-task": TASK }, includeArchived: false, includeInternal: false, includeBackground: false },
    page: { limit: 2 },
  });
  for (const entries of [[], [{ ...existing, archivedAt: "2026-12-06" }], [{ ...existing, internal: true }],
    [{ ...existing, background: true }], [{ ...existing, labels: { "etat-major-task": "other/0003" } }]]) {
    reply = fromHost(entries);
    assert.equal((await handoff.findTaskSession(lookup, TASK)).kind, "missing");
  }
  for (const response of [fromHost([existing, { ...existing, id: "duplicate" }]), fromHost([existing], true)]) {
    reply = response;
    assert.equal((await handoff.findTaskSession(lookup, TASK)).kind, "ambiguous");
  }
});

test("the action stays on the task after a failed lookup and remembers a return only after opening", async (t) => {
  const rt = hookRuntime();
  const hostId = "test-host";
  const opens: Record<string, string>[] = [];
  let reply = fromHost([]);
  const { TaskSessionAction } = load("TaskSessionAction.tsx", {
    react: rt.react,
    "@getpaseo/plugin/client": { usePaseo: () => ({ agents: { list: async () => reply } }) },
    "./controls.tsx": load("controls.tsx"),
    "./session-handoff.ts": handoff,
  });
  const props = { hostId, taskId: TASK, styles: makeStyles(sentinelTheme, { compact: true }), openAgent: (input: Record<string, string>) => opens.push(input) };
  t.after(() => handoff.setSessionReturn(hostId, null));
  press(rt.render(TaskSessionAction, props), "Open linked session");
  assert.ok(texts(await rt.settle(TaskSessionAction, props)).includes("No accessible session is linked to this task."));
  assert.equal(opens.length, 0);
  assert.equal(handoff.getSessionReturn(hostId), null);

  reply = fromHost([existing]);
  press(rt.render(TaskSessionAction, props), "Open linked session");
  await rt.settle(TaskSessionAction, props);
  assert.equal(opens.length, 1);
  assert.equal(opens[0]?.agentId, existing.id);
  assert.equal(opens[0]?.serverId, hostId);
  assert.equal(handoff.getSessionReturn(hostId), TASK);
  assert.equal(handoff.getSessionReturn("another-host"), null);
});
