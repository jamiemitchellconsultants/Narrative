import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the supported Node.js runtime is 24 or newer everywhere it is declared or tested", () => {
  assert.equal(JSON.parse(read("package.json")).engines.node, ">=24");
  assert.match(read(".github/workflows/test.yml"), /^\s+node: \[24\]$/m);
  for (const path of ["README.md", "INSTALL.md", "AGENTS.md", "site/index.html"]) {
    assert.doesNotMatch(read(path), /Node(?:\.js)? 2[02] or newer/, `${path} still promises an older Node.js`);
  }
});

test("the action provisions Node.js 24 before any step when the runner's Node is older", () => {
  const action = read("action.yml");
  const steps = action.split(/^    - name: /m).slice(1);
  assert.match(steps[0], /^Check the Node\.js version\n/);
  assert.match(steps[0], /id: node\n/);
  assert.match(steps[1], /^Set up Node\.js 24\n/);
  assert.match(steps[1], /if: fromJSON\(steps\.node\.outputs\.major\) < 24\n/);
  assert.match(steps[1], /uses: actions\/setup-node@v5\n/);
  assert.match(steps[1], /node-version: 24\n/);
  // A consumer's package.json may name a package manager; the action must not try to cache for it.
  assert.match(steps[1], /package-manager-cache: false\n/);
});
