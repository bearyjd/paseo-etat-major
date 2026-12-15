import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareReviewPatch } from "../server/review-patch.ts";
import { readTaskReviewDetails } from "../server/task-source.ts";
import { ReviewInput } from "../shared/review-contract.ts";

const task = "paseo-etat-major/0012";
const reviewer = 'Alex "R"';
const day = "2026-12-06";
const approve = { task, reviewer, outcome: "approve" } as const;
const original = await readFile(new URL("../fixtures/task-workspace/tasks/paseo-etat-major/0012-review-trace.md", import.meta.url), "utf8");

async function workspace(t: { after: (callback: () => Promise<void>) => void }, source = original) {
  const root = await mkdtemp(join(tmpdir(), "paseo-review-patch-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "tasks", "paseo-etat-major");
  await mkdir(directory, { recursive: true });
  const file = join(directory, "0012-review trace.md");
  await writeFile(file, source);
  return { root, directory, file };
}

test("an approval patch preserves the task body and applies with Git", async (t) => {
  const source = original.replace("status: ready", 'status: "ready" # keep this comment');
  const { root, file } = await workspace(t, source);
  const patch = (await prepareReviewPatch(root, "paseo-etat-major", approve, day))?.patch;
  assert.ok(patch);
  assert.equal(await readFile(file, "utf8"), source);
  execFileSync("git", ["apply", "--check"], {cwd: root, input: patch});
  execFileSync("git", ["apply"], {cwd: root, input: patch});
  const written = await readFile(file, "utf8");
  assert.equal(written, source.replace("---\n", '---\naccepted_by: "Alex \\"R\\""\naccepted_on: "2026-12-06"\n')
    .replace('status: "ready"', "status: done"));
  assert.equal(await prepareReviewPatch(root, "paseo-etat-major", approve, day), undefined);
});

test("reject and rework append a dated reason and permit Git to apply without a final newline", async (t) => {
  const source = `${original}\nExisting note without a final newline.`;
  const { root, file } = await workspace(t, source);
  for (const outcome of ["reject", "rework"] as const) {
    await writeFile(file, source);
    const patch = (await prepareReviewPatch(root, "paseo-etat-major", { task, reviewer, outcome, reason: "Explain the test.\nKeep <html> literal." }, day))?.patch;
    assert.ok(patch);
    execFileSync("git", ["apply"], { cwd: root, input: patch });
    const next = await readFile(file, "utf8");
    assert.ok(next.startsWith(source));
    assert.match(next, outcome === "reject" ? /Review · Rejected · 2026-12-06/ : /Review · Rework requested · 2026-12-06/);
    assert.ok(next.includes("> Keep &#60;html&#62; literal."));
  }
});

test("review rejects mismatched task IDs, duplicate or symlink files, and missing reasons", async (t) => {
  const { root, directory, file } = await workspace(t, original.replace("id: 0012", "id: 0013"));
  assert.equal(await prepareReviewPatch(root, "paseo-etat-major", approve, day), undefined);
  await writeFile(file, original);
  const second = join(directory, "0012-duplicate.md");
  await writeFile(second, original);
  assert.equal(await prepareReviewPatch(root, "paseo-etat-major", approve, day), undefined);
  await rm(file);
  await rm(second);
  const external = join(root, "record.md");
  await writeFile(external, original);
  await symlink(external, file);
  assert.equal(await prepareReviewPatch(root, "paseo-etat-major", approve, day), undefined);
  assert.equal(ReviewInput.safeParse({ task, reviewer, outcome: "reject", reason: "   " }).success, false);
});

test("review details expose authored criteria and only independently verified acceptance", async (t) => {
  const { root, file } = await workspace(t);
  const read = (verified: boolean) => readTaskReviewDetails(root, "paseo-etat-major", task, verified);
  const reviewDetails = await read(false);
  assert.ok(reviewDetails.kind === "available");
  assert.deepEqual(reviewDetails.criteria, ["A reviewer opens the cited finding and follows Delivery back to this task."]);
  assert.equal(reviewDetails.accepted, undefined);
  const approval = await prepareReviewPatch(root, "paseo-etat-major", approve, day);
  assert.ok(approval);
  await writeFile(file, approval.proposed);
  const unverified = await read(false);
  assert.ok(unverified.kind === "available");
  assert.equal(unverified.accepted, undefined);
  const done = await read(true);
  assert.ok(done.kind === "available");
  assert.deepEqual(done.accepted, { by: reviewer, on: day });
});

test("review details distinguish an empty checklist from invalid data and bound untrusted text", async (t) => {
  const source = original.split("acceptance:")[0]!;
  const { root, file } = await workspace(t, source + "---\n");
  const read = () => readTaskReviewDetails(root, "paseo-etat-major", task, false);
  assert.deepEqual(await read(), { kind: "available", criteria: [], omitted: 0, accepted: undefined });
  await writeFile(file, source + "acceptance: broken\n---\n");
  assert.deepEqual(await read(), { kind: "unavailable" });
  const many = Array.from({ length: 21 }, (_, index) => index ? `  - Item ${index}` : `  - "Start\u202E ${"x".repeat(500)}"`).join("\n");
  await writeFile(file, source + "acceptance:\n" + many + "\n---\n");
  const details = await read();
  assert.ok(details.kind === "available");
  assert.equal(details.criteria.length, 20);
  assert.equal(details.omitted, 1);
  assert.equal(details.criteria[0]?.length, 400);
  assert.ok(details.criteria[0]?.endsWith("…") && !details.criteria[0]?.includes("\u202E"));
});
