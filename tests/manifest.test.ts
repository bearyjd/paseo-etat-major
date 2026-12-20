import { test } from "node:test";
import assert from "node:assert/strict";
import { VERSION } from "../shared/version.ts";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const manifest = read("paseo-plugin.json");
const pkg = read("package.json");

test("manifest identity and requirements", () => {
  assert.equal(manifest.id, "etat-major");
  assert.equal(manifest.name, "État-major");
  assert.equal(manifest.requirements.paseo, ">=0.17.4 <0.23.0");
});

test("manifest has no entries key (raw TS entry files by convention)", () => {
  assert.equal("entries" in manifest, false);
});

test("build step is exactly npm ci --omit=dev --ignore-scripts", () => {
  assert.deepEqual(manifest.build, [["npm", "ci", "--omit=dev", "--ignore-scripts"]]);
});

test("build step only present with zod in dependencies and a lockfile", () => {
  assert.ok(pkg.dependencies?.zod, "zod must be in dependencies");
  assert.ok(existsSync(new URL("../package-lock.json", import.meta.url)), "lockfile required");
});

test("SDK packages present in devDependencies are pinned exactly", () => {
  const names = ["@getpaseo/plugin", "@getpaseo/client", "@getpaseo/protocol"];
  assert.equal(pkg.devDependencies["@getpaseo/plugin"], "0.22.1");
  for (const n of names) {
    if (n in pkg.devDependencies) assert.equal(pkg.devDependencies[n], "0.22.1", n);
  }
});

test("shared VERSION equals package.json version", () => {
  assert.equal(VERSION, pkg.version);
});

test("package.json files and engines", () => {
  assert.deepEqual(
    [...pkg.files].sort(),
    ["CHANGELOG.md", "LICENSE", "README.md", "SECURITY.md", "client", "index.client.tsx", "index.server.ts", "paseo-plugin.json", "server", "shared"],
  );
  assert.equal(pkg.engines.node, ">=22.6");
});

test("the three @getpaseo SDK packages are pinned to one identical version", () => {
  const names = ["@getpaseo/plugin", "@getpaseo/client", "@getpaseo/protocol"];
  const versions = names.map((n) => pkg.devDependencies[n]);
  assert.ok(versions.every((v) => /^\d+\.\d+\.\d+$/.test(v)), `pinned exactly: ${versions}`);
  assert.equal(new Set(versions).size, 1, `versions differ: ${versions}`);
  const lock = read("package-lock.json");
  for (const n of names) assert.equal(lock.packages[`node_modules/${n}`].version, versions[0], `lockfile ${n}`);
});

test("README and the newest released CHANGELOG entry state the manifest's Paseo range and SDK version", () => {
  const range: string = manifest.requirements.paseo;
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  assert.ok(readme.includes(`The plugin supports Paseo \`${range}\``), "README range sentence");
  assert.ok(readme.includes(`uses SDK ${pkg.devDependencies["@getpaseo/plugin"]}.`), "README SDK version");
  const newest = changelog.split(/^## /m).find((s) => /^\d+\.\d+\.\d+ \(/.test(s))!;
  assert.ok(newest.startsWith(`${pkg.version} (`), "newest CHANGELOG entry is the package version");
  const mentionsRange = newest.includes(`\`${range}\``) || !/Paseo `>=/.test(newest);
  assert.ok(mentionsRange, "if the newest CHANGELOG entry states a Paseo range it equals the manifest's");
});
