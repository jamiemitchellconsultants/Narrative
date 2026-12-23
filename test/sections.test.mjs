import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { missingNarrativeSections, pullRequestSection } from "../bin/narrative.mjs";

const script = resolve("action/github-sections.mjs");

const complete = `## Change

Something.

## Narrative Context

A decision was needed.

## Narrative Decision

Choose the managed queue.

## Narrative Consequences

Operations stay pay-per-use.
`;

// Runs the real sections gate against a pull_request event payload. It needs no token and makes
// no network request; a fetch that is ever called fails the run.
function sections(payload, { eventName = "pull_request", requiredLabel } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "narrative-sections-"));
  const event = join(cwd, "event.json");
  const guard = join(cwd, "no-network.mjs");
  writeFileSync(event, JSON.stringify(payload));
  writeFileSync(guard, `globalThis.fetch = async () => { throw new Error("sections mode must not use the network"); };`);
  const env = { ...process.env, GITHUB_EVENT_PATH: event, GITHUB_EVENT_NAME: eventName };
  delete env.INPUT_GITHUB_TOKEN;
  if (requiredLabel === undefined) delete env.INPUT_REQUIRED_LABEL;
  else env.INPUT_REQUIRED_LABEL = requiredLabel;
  const result = spawnSync(process.execPath, ["--import", guard, script], { cwd, encoding: "utf8", env });
  return { ...result, cwd };
}

const pr = (body, labels = ["narrative-required"]) => ({
  action: "edited",
  pull_request: { number: 7, body, labels: labels.map((name) => ({ name })) },
});

test("passes a labelled pull request carrying all three sections", () => {
  const result = sections(pr(complete), { requiredLabel: "narrative-required" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /All required narrative sections are present/);
});

test("fails a labelled pull request for each missing or empty section and names it", () => {
  for (const heading of ["Narrative Context", "Narrative Decision", "Narrative Consequences"]) {
    const missing = complete.replace(new RegExp(`## ${heading}\\n\\n[^\\n]+\\n`), "");
    const empty = complete.replace(new RegExp(`(## ${heading}\\n)\\n[^\\n]+\\n`), "$1   \n");
    for (const body of [missing, empty]) {
      const result = sections(pr(body));
      assert.equal(result.status, 1, `${heading} should be required`);
      assert.match(result.stderr, new RegExp(`::error::.*${heading}`));
      for (const other of ["Narrative Context", "Narrative Decision", "Narrative Consequences"].filter((h) => h !== heading)) {
        assert.doesNotMatch(result.stderr, new RegExp(other));
      }
    }
  }
});

test("fails a labelled pull request with no body", () => {
  const result = sections(pr(null));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Narrative Context, Narrative Decision, Narrative Consequences/);
});

test("skips an unlabelled pull request without reading its body", () => {
  const result = sections(pr("", ["documentation"]));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /does not carry 'narrative-required'/);
});

test("honours a custom label, and an empty label requires the sections on every pull request", () => {
  const custom = sections(pr("", ["decision"]), { requiredLabel: "decision" });
  assert.equal(custom.status, 1);
  const otherLabel = sections(pr("", ["narrative-required"]), { requiredLabel: "decision" });
  assert.equal(otherLabel.status, 0, otherLabel.stderr);
  const every = sections(pr("", []), { requiredLabel: "" });
  assert.equal(every.status, 1);
  assert.match(every.stderr, /pull request body must contain/);
});

test("ignores events that carry no pull request", () => {
  const result = sections({ ref: "refs/heads/main" }, { eventName: "push" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Not a pull request event/);
});

test("treats hostile pull-request prose as data and never echoes it", () => {
  const hostile = "## Narrative Context\n\n$(touch pwned) `touch pwned2` ${{ secrets.X }}\n\n## Narrative Decision\n\n\"; rm -rf / #\n";
  const result = sections(pr(hostile));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Narrative Consequences/);
  assert.doesNotMatch(result.stdout + result.stderr, /touch|rm -rf|secrets/);
  assert.deepEqual(readdirSync(result.cwd).sort(), ["event.json", "no-network.mjs"]);
});

test("reads sections exactly as the maintenance action does", () => {
  assert.equal(pullRequestSection(complete, "Narrative Decision"), "Choose the managed queue.");
  assert.equal(pullRequestSection("## narrative decision\n\nLower case.\n", "Narrative Decision"), "Lower case.");
  assert.equal(pullRequestSection("## Narrative Decision\n\n## Narrative Consequences\n\nx\n", "Narrative Decision"), "");
  assert.equal(pullRequestSection("## Narrative Decision\n## Narrative Consequences\nx\n", "Narrative Decision"), "");
  assert.equal(pullRequestSection("## Narrative Decision   \r\n\r\nWindows line endings.\r\n## Next\r\n", "Narrative Decision"), "Windows line endings.");
  assert.equal(pullRequestSection("## Narrative Decision\n\nKeep ### subheadings.\n### Detail\nmore\n", "Narrative Decision"), "Keep ### subheadings.\n### Detail\nmore");
  assert.equal(pullRequestSection("##\nNarrative Decision\n\nNot a heading.\n", "Narrative Decision"), undefined);
  assert.deepEqual(missingNarrativeSections(complete), []);
  assert.deepEqual(missingNarrativeSections("## Narrative Decision\n\nOnly this.\n"), ["Narrative Context", "Narrative Consequences"]);
});

test("passes a labelled pull request without a Narrative Kind and names the default as the fallback", () => {
  const result = sections(pr(complete));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No Narrative Kind supplied; the proposal will use the repository's configured default kind/);
});

test("passes a labelled pull request with a recognised Narrative Kind in any common formatting", () => {
  for (const value of ["architecture", "`Architecture`", "- [ ] product\n- [x] architecture", "architecture — new boundary"]) {
    const result = sections(pr(`## Narrative Kind\n\n${value}\n\n${complete}`));
    assert.equal(result.status, 0, `${value}\n${result.stderr}`);
    assert.match(result.stdout, /Narrative Kind: architecture\./);
  }
});

test("fails a labelled pull request with an unrecognised Narrative Kind before merge without echoing it", () => {
  const result = sections(pr(`## Narrative Kind\n\n$(touch pwned) architectural\n\n${complete}`));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /::error::'## Narrative Kind' must start with one of: product, architecture/);
  assert.doesNotMatch(result.stdout + result.stderr, /touch|architectural/);
  assert.deepEqual(readdirSync(result.cwd).sort(), ["event.json", "no-network.mjs"]);
});

test("reports a missing section and an unrecognised Kind together", () => {
  const body = `## Narrative Kind\n\n- [x] product\n- [x] governance\n\n${complete.replace(/## Narrative Decision\n\n[^\n]+\n/, "")}`;
  const result = sections(pr(body));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /::error::.*Narrative Decision/);
  assert.match(result.stderr, /::error::'## Narrative Kind' has more than one ticked box/);
});

test("ignores an invalid Narrative Kind on an unlabelled pull request", () => {
  const result = sections(pr("## Narrative Kind\n\nnonsense\n", ["documentation"]));
  assert.equal(result.status, 0, result.stderr);
});
