import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS_ID, SETTINGS_VERSION, SettingsSchema } from "../server/settings.ts";
import { clientSettings } from "../client/settings-def.ts";
import { getSummary, publishSummary, subscribeSummary } from "../client/summary-store.ts";

test("client settings definition matches the server registration", () => {
  assert.equal(clientSettings.id, SETTINGS_ID);
  assert.equal(clientSettings.version, SETTINGS_VERSION);
  assert.equal(clientSettings.scope, "host");
  assert.deepEqual(Object.keys(clientSettings.schema.shape).sort(), ["decider", "editorRepository", "editorWorkspacePath", "executable", "project", "prs", "releases", "remembered", "repository", "understand", "workspace"]);
  assert.deepEqual(Object.keys(SettingsSchema.shape).sort(), Object.keys(clientSettings.schema.shape).sort());
});

test("the browser editor accepts a repository and an optional repository-relative folder", () => {
  assert.equal(SettingsSchema.safeParse({ editorRepository: "owner/repo", editorWorkspacePath: "platform/pilot" }).success, true);
  assert.equal(SettingsSchema.safeParse({ editorRepository: "" }).success, true);
  assert.equal(SettingsSchema.safeParse({ editorRepository: "https://github.com/owner/repo" }).success, false);
  assert.equal(SettingsSchema.safeParse({ editorWorkspacePath: "../pilot" }).success, false);
});

test("summary store: empty at first, notifies subscribers, unsubscribe stops notifications", () => {
  assert.equal(getSummary("host", "netlens"), null);
  let calls = 0;
  const off = subscribeSummary(() => void (calls += 1));
  publishSummary("host", "netlens", { short: "7 tasks", label: "x" });
  assert.equal(calls, 1);
  assert.deepEqual(getSummary("host", "netlens"), { short: "7 tasks", label: "x" });
  assert.equal(getSummary("another-host", "netlens"), null);
  assert.equal(getSummary("host", "another-project"), null);
  off();
  publishSummary("host", null, null);
  assert.equal(calls, 1);
  assert.equal(getSummary("host", "netlens"), null);
});
