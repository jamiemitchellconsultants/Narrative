import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const cli = resolve("bin/narrative.mjs");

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

// A repository with a default branch and a long-lived release branch cut from it, where the
// release branch has moved on so the two differ.
function scenario() {
  const root = mkdtempSync(join(tmpdir(), "narrative-maintain-"));
  const origin = join(root, "origin.git");
  const work = join(root, "work");
  run(root, "git", ["init", "-q", "--bare", "-b", "main", origin]);
  run(root, "git", ["clone", "-q", origin, work]);
  git(work, "config", "user.name", "test");
  git(work, "config", "user.email", "test@example.com");
  git(work, "switch", "-q", "-c", "main");
  run(work, process.execPath, [cli, "init"]);
  writeFileSync(join(work, "README.md"), "readme\n");
  commitAll(work, "init");
  git(work, "push", "-q", "origin", "main");
  git(work, "switch", "-q", "-c", "release/2.x");
  writeFileSync(join(work, "RELEASE.md"), "release only\n");
  commitAll(work, "release-only change");
  git(work, "push", "-q", "origin", "release/2.x");
  return { root, work };
}

const body = `## Change

Something.

## Narrative Context

A decision was needed.

## Narrative Decision

Choose the managed queue.

## Narrative Consequences

Operations stay pay-per-use.
`;

// Runs the real maintenance action against a checkout of the merged base branch. Only the remote
// API is replaced; it records every request so the proposal's target branch can be asserted.
function maintain(work, { base, existing = [], prBody = body }) {
  const scratch = mkdtempSync(join(tmpdir(), "narrative-maintain-event-"));
  const event = join(scratch, "event.json");
  const api = join(scratch, "api.mjs");
  const log = join(scratch, "requests.json");
  writeFileSync(log, "[]");
  writeFileSync(event, JSON.stringify({
    repository: { default_branch: "main" },
    pull_request: {
      number: 7, title: "Choose a managed queue", body: prBody, merged: true,
      merged_at: "2026-12-01T10:00:00Z", merge_commit_sha: git(work, "rev-parse", "HEAD"),
      html_url: "https://github.com/owner/app/pull/7",
      labels: [{ name: "narrative-required" }], base: { ref: base },
    },
  }));
  writeFileSync(api, `import { readFileSync, writeFileSync } from "node:fs";
    globalThis.fetch = async (url, options = {}) => {
      const log = JSON.parse(readFileSync(process.env.TEST_REQUEST_LOG, "utf8"));
      log.push({ url, method: options.method || "GET", body: options.body && JSON.parse(options.body) });
      writeFileSync(process.env.TEST_REQUEST_LOG, JSON.stringify(log));
      const json = options.method === "POST" ? { number: 8 } : JSON.parse(process.env.TEST_EXISTING);
      return { ok: true, status: 200, json: async () => json };
    };`);
  const result = spawnSync(process.execPath, ["--import", api, resolve("action/github-action.mjs")], {
    cwd: work, encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_PATH: event, GITHUB_REPOSITORY: "owner/app",
      INPUT_GITHUB_TOKEN: "test-fixture", TEST_REQUEST_LOG: log, TEST_EXISTING: JSON.stringify(existing) },
  });
  return { result, requests: JSON.parse(readFileSync(log, "utf8")) };
}

test("opens the proposal against the branch the source PR merged into", () => {
  const { work } = scenario();
  const mergeCommit = git(work, "rev-parse", "HEAD");

  const { result, requests } = maintain(work, { base: "release/2.x" });

  assert.equal(result.status, 0, result.stderr);
  const created = requests.find((request) => request.method === "POST");
  assert.equal(created.body.base, "release/2.x");
  assert.equal(created.body.head, "automation/narrative-pr-7");
  assert.equal(created.body.draft, true);
  git(work, "fetch", "-q", "origin");
  assert.equal(git(work, "rev-parse", "origin/automation/narrative-pr-7^"), mergeCommit);
  assert.ok(existsSync(join(work, "RELEASE.md")), "proposal must be cut from the release branch");
});

test("opens the proposal against the default branch when the source PR merged there", () => {
  const { work } = scenario();
  git(work, "switch", "-q", "main");

  const { result, requests } = maintain(work, { base: "main" });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(requests.find((request) => request.method === "POST").body.base, "main");
});

test("a rerun with an open proposal force-updates the branch without opening another", () => {
  const { work } = scenario();

  const { result, requests } = maintain(work, {
    base: "release/2.x", existing: [{ number: 8, head: { ref: "automation/narrative-pr-7" } }],
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(requests.filter((request) => request.method === "POST").length, 0);
});

// An empty section directly followed by the next heading used to be read as containing that
// heading and its text, so maintenance captured a malformed entry instead of failing visibly.
test("a merged labelled PR with an empty section fails visibly and proposes nothing", () => {
  const { work } = scenario();
  git(work, "switch", "-q", "main");
  for (const prBody of [
    body.replace("A decision was needed.\n", ""),
    body.replace("\nA decision was needed.\n", ""),
  ]) {
    const { result, requests } = maintain(work, { base: "main", prBody });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /::error::.*Narrative Context/);
    assert.deepEqual(requests, []);
    assert.equal(git(work, "status", "--porcelain"), "");
    assert.equal(spawnSync("git", ["rev-parse", "--verify", "-q", "automation/narrative-pr-7"], { cwd: work }).status, 1);
  }
});

function proposedFragment(work) {
  const [file] = readdirSync(join(work, "narrative/entries"));
  return readFileSync(join(work, "narrative/entries", file), "utf8");
}

test("records the explicit Narrative Kind and says so on the proposal", () => {
  const { work } = scenario();
  git(work, "switch", "-q", "main");

  const { result, requests } = maintain(work, { base: "main", prBody: `## Narrative Kind\n\n**Architecture** — a new queue boundary\n\n${body}` });

  assert.equal(result.status, 0, result.stderr);
  assert.match(proposedFragment(work), /^kind: architecture$/m);
  assert.match(readFileSync(join(work, "Narrative.md"), "utf8"), /\| architecture \|/);
  assert.match(requests.find((request) => request.method === "POST").body.body, /Kind `architecture` was taken from the pull request's Narrative Kind/);
});

test("uses the configured default kind when the pull request supplies none", () => {
  const { work } = scenario();
  git(work, "switch", "-q", "main");
  const config = JSON.parse(readFileSync(join(work, ".project-narrative.json"), "utf8"));
  writeFileSync(join(work, ".project-narrative.json"), `${JSON.stringify({ ...config, defaultKind: "governance" }, null, 2)}\n`);
  commitAll(work, "configure default kind");

  const { result, requests } = maintain(work, { base: "main" });

  assert.equal(result.status, 0, result.stderr);
  assert.match(proposedFragment(work), /^kind: governance$/m);
  const proposal = requests.find((request) => request.method === "POST").body.body;
  assert.match(proposal, /supplied no Narrative Kind, so this proposal uses the configured default kind `governance`/);
  assert.match(proposal, /Change `kind:` in the fragment/);
});

test("keeps today's product kind for a consumer with no defaultKind configured", () => {
  const { work } = scenario();
  git(work, "switch", "-q", "main");
  const { defaultKind, ...existing } = JSON.parse(readFileSync(join(work, ".project-narrative.json"), "utf8"));
  writeFileSync(join(work, ".project-narrative.json"), `${JSON.stringify(existing, null, 2)}\n`);
  commitAll(work, "configuration written before defaultKind existed");

  const { result } = maintain(work, { base: "main" });

  assert.equal(result.status, 0, result.stderr);
  assert.match(proposedFragment(work), /^kind: product$/m);
});

// The sections gate rejects this before merge. If a merge happens anyway (the gate was absent or
// bypassed), the decision record must not be lost over its classification.
test("an unrecognised Kind after merge falls back to the default with a warning instead of failing the capture", () => {
  const { work } = scenario();
  git(work, "switch", "-q", "main");

  const { result, requests } = maintain(work, { base: "main", prBody: `## Narrative Kind\n\n$(touch pwned) architectural\n\n${body}` });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::warning::'## Narrative Kind' must start with one of.*Proposing the configured default kind 'product' instead/);
  assert.doesNotMatch(result.stdout + result.stderr, /touch|architectural/);
  assert.match(proposedFragment(work), /^kind: product$/m);
  assert.match(requests.find((request) => request.method === "POST").body.body, /had an unrecognised Narrative Kind, so this proposal uses the configured default kind `product`/);
  assert.ok(!existsSync(join(work, "pwned")));
});
