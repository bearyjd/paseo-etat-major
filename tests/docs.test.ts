import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VERSION } from "../shared/version.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const readme = read("README.md");
const security = read("SECURITY.md");
const changelog = read("CHANGELOG.md");
const docs: ReadonlyArray<readonly [string, string]> = [["README.md", readme], ["SECURITY.md", security], ["CHANGELOG.md", changelog]];

test("the release version matches the package and lockfile", () => {
  const lock = JSON.parse(read("package-lock.json"));
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(JSON.parse(read("package.json")).version, VERSION);
  assert.equal(lock.version, VERSION);
  assert.equal(lock.packages[""].version, VERSION);
  assert.ok(changelog.split("\n").some((line) => line.startsWith(`## ${VERSION} (`)));
});

test("CHANGELOG has a 0.1.0 entry", () => {
  assert.match(changelog, /^## 0\.1\.0\b/m);
});

test("README has the release sections", () => {
  for (const h of ["## Install, update and uninstall", "## Deployment host", "## Manual acceptance", "## Unproven"]) {
    assert.ok(readme.includes(h), h);
  }
});

test("README installs and updates by tag with --ref", () => {
  assert.match(readme, /paseo plugin install git:bearyjd\/paseo-etat-major --ref v\d+\.\d+\.\d+/);
  assert.match(readme, /paseo plugin update etat-major --ref v\d+\.\d+\.\d+/);
  assert.match(readme, /paseo plugin remove etat-major\b/);
  assert.match(readme, /never a branch/i);
});

test("README documents the env -i version check and a read-only workspace clone", () => {
  assert.match(readme, /env -i PATH=\/usr\/bin:\/bin LANG=C\.UTF-8 HOME="\$\(mktemp -d\)" PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1 .*--version/);
  assert.match(readme, /read-only clone/i);
});

test("no install instruction pins a branch ref", () => {
  for (const [name, text] of docs) {
    for (const m of text.matchAll(/--ref\s+(\S+)/g)) {
      assert.match(m[1]!, /^v(\d|X)|^<tag>/, `${name}: ${m[0]}`);
    }
  }
});

test("docs carry no personal paths, emails or hostnames", () => {
  for (const [name, text] of docs) {
    assert.doesNotMatch(text, /\/home\/|\/var\/home\/|\/Users\//, `${name}: personal path`);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, `${name}: email`);
    assert.doesNotMatch(text, /\bssh\s|\.local\b|\.lan\b|\bAlto\b/, `${name}: host`);
  }
});

test("README states every executable rule and scopes the unproven claims honestly", () => {
  assert.match(readme, /owned by the user the Paseo daemon runs as/);
  assert.match(readme, /Every ancestor directory must be\s+owned by that user or root/);
  assert.match(readme, /outside the workspace/);
  assert.match(readme, /Create the venv as the daemon user/);
  assert.match(readme, /full native acceptance checklist beyond the tested Android pilot flow/);
  assert.match(readme, /export run by the plugin's runner on the deployment host/);
  assert.doesNotMatch(readme, /resolves @getpaseo\/plugin \(a devDependency\) at runtime on the host that was tested/);
});

test("SECURITY.md states the final trust points", () => {
  assert.match(security, /unsandboxed/i);
  assert.match(security, /execution pointer/i);
  assert.match(security, /git:bearyjd\/paseo-etat-major --ref vX\.Y\.Z/);
  assert.match(security, /read-only/i);
  assert.doesNotMatch(security, /\bplanned\b/i);
});

test("README says what fills In progress and Review, and that the repository is only passed when it is set", () => {
  assert.match(readme, /`In progress` and `Review` stay empty unless the `prs` setting/);
  assert.match(readme, /`repository`: off by default/);
  assert.match(readme, /--repo=<abs>/);
  assert.match(security, /\*\*Repository folder\*\* is optional and off by default/);
  assert.match(readme, /--releases=<abs>/);
  assert.match(readme, /`shipped` stays `unverified` until `repository` is set/);
  assert.doesNotMatch(readme, /no releases setting/i);
  assert.match(readme, /--prs=<abs>/);
  assert.match(readme, /never fetches/i);
});

test("CHANGELOG records the prs and releases settings in the first release", () => {
  const release = changelog.split(/^## /m).find((section) => section.startsWith("0.1.0")) ?? "";
  assert.match(release, /`prs`[\s\S]*`releases`/);
  assert.doesNotMatch(changelog, /no releases setting/i);
});

test("README documents the Discover view, its command and the old-exporter hint", () => {
  assert.ok(readme.includes("## Discover view"));
  assert.match(readme, /export discover --json --workspace=<abs> --project=<id>/);
  assert.match(readme, /`DISCOVER_UNSUPPORTED`/);
  assert.match(readme, /etat-major\.discover\.get/);
  assert.match(readme, /etat-major\.discover\.refresh/);
  assert.doesNotMatch(readme, /three RPCs|three handlers/);
});

test("CHANGELOG records the Discover view in the first release", () => {
  const release = changelog.split(/^## /m).find((section) => section.startsWith("0.1.0")) ?? "";
  assert.match(release, /Discover view[\s\S]*`DISCOVER_UNSUPPORTED`/);
});

test("both guides scope the new read to the open decision draft and preserve brief privacy", () => {
  for (const doc of [readme, security]) {
    for (const phrase of ["Draft decision", "Check for the answer", "etat-major-research=<project>", "open form",
      "at most 8", "message ID", "turn", "65,536", "raw reply", "The project brief never reads a reply"]) {
      assert.ok(doc.includes(phrase), phrase);
    }
  }
});
