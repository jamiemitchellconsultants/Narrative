import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { SCAFFOLD, WORKFLOW_PATH } from "../bin/narrative.mjs";

const TOKEN = "test-fixture-token-must-never-be-logged";
const BRANCH = "automation/narrative-install";

function run(cwd, command, args) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}

const git = (cwd, ...args) => run(cwd, "git", args);

function commitAll(cwd, message) {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", message);
}

// A consumer repository whose default branch holds only its own files and the one workflow file the
// adopter committed by hand, which is all the install job needs to be dispatched.
function consumer(setup = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "narrative-install-action-"));
  const origin = join(root, "origin.git");
  const work = join(root, "work");
  run(root, "git", ["init", "-q", "--bare", "-b", "main", origin]);
  run(root, "git", ["clone", "-q", origin, work]);
  git(work, "config", "user.name", "test");
  git(work, "config", "user.email", "test@example.com");
  git(work, "switch", "-q", "-c", "main");
  writeFileSync(join(work, "README.md"), "consumer readme\n");
  mkdirSync(join(work, ".github/workflows"), { recursive: true });
  writeFileSync(join(work, WORKFLOW_PATH), SCAFFOLD[WORKFLOW_PATH]);
  setup(work);
  commitAll(work, "consumer");
  git(work, "push", "-q", "origin", "main");
  return { root, work };
}

// Runs the real install action. Git, the CLI and the push are real; only the GitHub API is replaced,
// and every request is recorded so the label and pull-request calls can be asserted.
function installAction(work, {
  eventName = "workflow_dispatch", ref = "refs/heads/main", existing = [], labelStatus = 201,
  labelCode = "already_exists", prStatus = 201, requiredLabel, instructionsFile,
} = {}) {
  const scratch = mkdtempSync(join(tmpdir(), "narrative-install-event-"));
  const event = join(scratch, "event.json");
  const api = join(scratch, "api.mjs");
  const log = join(scratch, "requests.json");
  writeFileSync(log, "[]");
  writeFileSync(event, JSON.stringify({ repository: { default_branch: "main" }, inputs: { task: "install" } }));
  writeFileSync(api, `import { readFileSync, writeFileSync } from "node:fs";
    const respond = (status, json) => ({ ok: status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
    globalThis.fetch = async (url, options = {}) => {
      const method = options.method || "GET";
      const log = JSON.parse(readFileSync(process.env.TEST_REQUEST_LOG, "utf8"));
      log.push({ url, method, body: options.body && JSON.parse(options.body), authorization: options.headers?.Authorization });
      writeFileSync(process.env.TEST_REQUEST_LOG, JSON.stringify(log));
      const base = "https://api.github.com/repos/owner/app";
      if (method === "POST" && url === base + "/labels") {
        const status = Number(process.env.TEST_LABEL_STATUS);
        return respond(status, status === 422 ? { message: "Validation Failed", errors: [{ code: process.env.TEST_LABEL_CODE }] } : { name: "label" });
      }
      if (method === "GET" && url === base + "/pulls?state=open&head=owner:" + encodeURIComponent("${BRANCH}")) {
        return respond(200, JSON.parse(process.env.TEST_EXISTING));
      }
      if (method === "POST" && url === base + "/pulls") {
        const status = Number(process.env.TEST_PR_STATUS);
        return respond(status, status === 403
          ? { message: "GitHub Actions is not permitted to create or approve pull requests." }
          : { number: 9, html_url: "https://github.com/owner/app/pull/9" });
      }
      throw new Error("Unexpected API request: " + method + " " + url);
    };`);
  const env = {
    ...process.env, GITHUB_EVENT_PATH: event, GITHUB_EVENT_NAME: eventName, GITHUB_REF: ref,
    GITHUB_REPOSITORY: "owner/app", GITHUB_SERVER_URL: "https://github.com", INPUT_GITHUB_TOKEN: TOKEN,
    TEST_REQUEST_LOG: log, TEST_EXISTING: JSON.stringify(existing), TEST_LABEL_STATUS: String(labelStatus),
    TEST_LABEL_CODE: labelCode, TEST_PR_STATUS: String(prStatus),
  };
  delete env.INPUT_REQUIRED_LABEL;
  delete env.INPUT_INSTRUCTIONS_FILE;
  if (requiredLabel !== undefined) env.INPUT_REQUIRED_LABEL = requiredLabel;
  if (instructionsFile !== undefined) env.INPUT_INSTRUCTIONS_FILE = instructionsFile;
  const result = spawnSync(process.execPath, ["--import", api, resolve("action/github-install.mjs")], { cwd: work, encoding: "utf8", env });
  const requests = JSON.parse(readFileSync(log, "utf8"));
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(TOKEN), "the token must never be logged");
  return { result, requests };
}

const remoteBranch = (work) => spawnSync("git", ["rev-parse", "--verify", "-q", `origin/${BRANCH}`], { cwd: work, encoding: "utf8" });
const changedOnBranch = (work) => git(work, "diff", "--name-only", "origin/main", `origin/${BRANCH}`).split("\n").filter(Boolean).sort();

test("opens a draft onboarding pull request with everything except workflows", () => {
  const { work } = consumer();
  const mainBefore = git(work, "rev-parse", "origin/main");
  const { result, requests } = installAction(work);

  assert.equal(result.status, 0, result.stderr);
  git(work, "fetch", "-q", "origin");
  assert.equal(git(work, "rev-parse", "origin/main"), mainBefore, "install must never commit to the default branch");
  assert.equal(git(work, "rev-parse", `origin/${BRANCH}^`), mainBefore);
  assert.deepEqual(changedOnBranch(work), [
    ".github/pull_request_template.md", ".project-narrative.json", "AGENTS.md", "Narrative.md", "narrative/preamble.md",
  ]);
  git(work, "switch", "-q", "--detach", `origin/${BRANCH}`);
  run(work, process.execPath, [resolve("bin/narrative.mjs"), "check"]);

  const label = requests.find((request) => request.method === "POST" && request.url.endsWith("/labels"));
  assert.equal(label.body.name, "narrative-required");
  assert.equal(label.authorization, `Bearer ${TOKEN}`);
  const pr = requests.find((request) => request.method === "POST" && request.url.endsWith("/pulls"));
  assert.equal(pr.body.head, BRANCH);
  assert.equal(pr.body.base, "main");
  assert.equal(pr.body.draft, true);
  assert.match(pr.body.body, /`AGENTS\.md`/);
  assert.match(pr.body.body, /`\.github\/pull_request_template\.md`/);
  assert.match(pr.body.body, /narrative check/);
  // GitHub may hold a bot-authored pull request's checks for approval; it does not skip them.
  assert.match(pr.body.body, /Approve and run/);
  assert.doesNotMatch(pr.body.body, /do not start workflows/);
  assert.match(pr.body.body, /Do not add the `narrative-required` label/);
  assert.doesNotMatch(pr.body.body, /Create a repository label/, "the label is created, not a follow-up");
  assert.match(result.stdout, /https:\/\/github\.com\/owner\/app\/pull\/9/);
});

test("appends to the consumer's existing template and instructions and lists them as appended", () => {
  const { work } = consumer((dir) => {
    writeFileSync(join(dir, ".github/pull_request_template.md"), "## Summary\n\nDescribe it.\n");
    writeFileSync(join(dir, "CLAUDE.md"), "# Claude\n");
  });
  const { result, requests } = installAction(work);
  assert.equal(result.status, 0, result.stderr);
  git(work, "fetch", "-q", "origin");
  assert.ok(git(work, "show", `origin/${BRANCH}:CLAUDE.md`).startsWith("# Claude\n\n<!-- project-narrative:begin -->"));
  assert.ok(git(work, "show", `origin/${BRANCH}:.github/pull_request_template.md`).startsWith("## Summary\n\nDescribe it.\n\n## Narrative classification"));
  assert.ok(!changedOnBranch(work).includes("AGENTS.md"));
  const body = requests.find((request) => request.method === "POST" && request.url.endsWith("/pulls")).body.body;
  assert.match(body, /Appended[\s\S]*`CLAUDE\.md`/);
});

test("honours the instructions-file input", () => {
  const { work } = consumer();
  const { result } = installAction(work, { instructionsFile: "docs/AGENT_RULES.md" });
  assert.equal(result.status, 0, result.stderr);
  git(work, "fetch", "-q", "origin");
  assert.ok(changedOnBranch(work).includes("docs/AGENT_RULES.md"));
  assert.ok(!changedOnBranch(work).includes("AGENTS.md"));
});

test("treats an existing label as success but fails on any other label error", () => {
  const exists = installAction(consumer().work, { labelStatus: 422, labelCode: "already_exists" });
  assert.equal(exists.result.status, 0, exists.result.stderr);

  const { work } = consumer();
  const invalid = installAction(work, { labelStatus: 422, labelCode: "invalid" });
  assert.equal(invalid.result.status, 1);
  assert.match(invalid.result.stderr, /::error::.*label/i);
  git(work, "fetch", "-q", "origin");
  assert.equal(remoteBranch(work).status, 1, "nothing is pushed when the label cannot be created");
});

test("skips label creation when every pull request is captured", () => {
  const { result, requests } = installAction(consumer().work, { requiredLabel: "" });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!requests.some((request) => request.url.endsWith("/labels")));
});

test("fails visibly naming the setting when Actions may not create pull requests, leaving the branch pushed", () => {
  const { work } = consumer();
  const { result } = installAction(work, { prStatus: 403 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /::error::.*Allow GitHub Actions to create and approve pull requests/);
  assert.match(result.stderr, /https:\/\/github\.com\/owner\/app\/compare\/main\.\.\.automation\/narrative-install/);
  git(work, "fetch", "-q", "origin");
  assert.equal(remoteBranch(work).status, 0);
});

test("a rerun with an open onboarding pull request force-updates the branch without opening another", () => {
  const { work } = consumer();
  installAction(work);
  git(work, "switch", "-q", "main");
  writeFileSync(join(work, "CHANGELOG.md"), "main moved\n");
  commitAll(work, "main moved");
  git(work, "push", "-q", "origin", "main");
  const { result, requests } = installAction(work, { existing: [{ number: 9, head: { ref: BRANCH } }] });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(!requests.some((request) => request.method === "POST" && request.url.endsWith("/pulls")));
  git(work, "fetch", "-q", "origin");
  assert.equal(git(work, "rev-parse", `origin/${BRANCH}^`), git(work, "rev-parse", "origin/main"));
  assert.match(result.stdout, /#9/);
});

test("does nothing when the repository is already installed", () => {
  const { work } = consumer();
  installAction(work);
  git(work, "fetch", "-q", "origin");
  git(work, "switch", "-q", "main");
  git(work, "merge", "-q", "--ff-only", `origin/${BRANCH}`);
  git(work, "push", "-q", "origin", "main");
  git(work, "push", "-q", "origin", "--delete", BRANCH);
  git(work, "fetch", "-q", "--prune", "origin");

  const { result, requests } = installAction(work);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /already installed/i);
  assert.ok(!requests.some((request) => request.url.includes("/pulls")));
  assert.equal(remoteBranch(work).status, 1);
});

test("refuses to run outside a manual run on the default branch", () => {
  for (const options of [{ eventName: "push" }, { eventName: "pull_request" }, { ref: "refs/heads/feature" }]) {
    const { work } = consumer();
    const { result, requests } = installAction(work, options);
    assert.equal(result.status, 1, JSON.stringify(options));
    assert.match(result.stderr, /::error::/);
    assert.deepEqual(requests, []);
    assert.equal(git(work, "status", "--porcelain"), "", "nothing is scaffolded");
  }
});

test("refuses to propose an installation whose narrative does not validate", () => {
  const { work } = consumer((dir) => {
    mkdirSync(join(dir, "narrative/entries"), { recursive: true });
    writeFileSync(join(dir, "narrative/entries/20260101-broken.md"), "---\ndate: nope\n---\n");
  });
  const { result, requests } = installAction(work);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /::error::/);
  assert.ok(!requests.some((request) => request.url.includes("/pulls")));
  git(work, "fetch", "-q", "origin");
  assert.equal(remoteBranch(work).status, 1);
});
