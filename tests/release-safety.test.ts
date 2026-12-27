import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { scripts: Record<string, string> };
const branchGuard = readFileSync(
  new URL("../scripts/check-deploy-branch.mjs", import.meta.url),
  "utf8",
);

test("production deploy and remote D1 migrations both require the reviewed release branch", () => {
  assert.match(packageJson.scripts.deploy, /^node scripts\/check-deploy-branch\.mjs && /);
  assert.match(packageJson.scripts["db:migrate:remote"], /^node scripts\/check-deploy-branch\.mjs && /);
  assert.match(branchGuard, /const allowedBranch = "release\/kids-world-workforce"/);
  assert.match(branchGuard, /currentBranch !== allowedBranch/);
});

test("remote migration command explicitly targets the named remote D1 database", () => {
  assert.match(
    packageJson.scripts["db:migrate:remote"],
    /wrangler d1 migrations apply kids-world-workforce --remote$/,
  );
});

test("local migration command remains isolated from the remote release guard", () => {
  assert.match(packageJson.scripts["db:migrate:local"], /wrangler d1 migrations apply kids-world-workforce --local$/);
  assert.doesNotMatch(packageJson.scripts["db:migrate:local"], /--remote/);
});
