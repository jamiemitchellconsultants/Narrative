import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made = [];

function deleteMade() {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      console.error(`could not delete the temporary folder ${dir}: ${error.message}`);
    }
  }
}

/**
 * Makes a folder under the system temporary folder and deletes it when this process ends, whether
 * it passed, failed or crashed. `node --test` runs each test file in a process of its own.
 * @param {string} prefix - The start of the folder's name.
 * @returns {string} The new folder's path.
 */
export function makeTempDir(prefix) {
  if (made.length === 0) process.once("exit", deleteMade);
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
