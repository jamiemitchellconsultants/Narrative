import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "./helpers/temp-dir.mjs";

const TESTS = dirname(fileURLToPath(import.meta.url));
const HELPER = new URL("./helpers/temp-dir.mjs", import.meta.url).href;

function makeAndEnd(ending) {
  const script = `import { writeFileSync } from "node:fs";
import { makeTempDir } from ${JSON.stringify(HELPER)};
const dir = makeTempDir("narrative-temp-dir-");
writeFileSync(dir + "/file.txt", "x");
process.stdout.write(dir);
${ending}`;
  const { stdout, status } = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  return { dir: stdout, status };
}

for (const [how, ending, expected] of [
  ["ends normally", "", 0],
  ["calls process.exit", "process.exit(3);", 3],
  ["crashes", 'throw new Error("crash");', 1],
]) {
  test(`a temporary folder is deleted when its process ${how}`, () => {
    const { dir, status } = makeAndEnd(ending);
    assert.equal(status, expected);
    assert.match(dir, /narrative-temp-dir-/);
    assert.equal(existsSync(dir), false);
  });
}

test("a process deletes only the folders it made", () => {
  const other = join(makeTempDir("narrative-temp-dir-"), "other");
  mkdirSync(other);
  makeAndEnd("");
  assert.equal(existsSync(other), true);
});

test("every test file makes its temporary folders with makeTempDir", () => {
  const direct = "mkdtemp" + "Sync(";
  const files = readdirSync(TESTS).filter((name) => name.endsWith(".test.mjs"));
  const offenders = files.filter((name) => readFileSync(join(TESTS, name), "utf8").includes(direct));
  assert.deepEqual(offenders, []);
});
