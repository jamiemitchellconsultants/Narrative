import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { parseFragment, render, loadFragments, createFragment, summariseDecision, slugify, install, SCAFFOLD } from "../bin/narrative.mjs";

const repoRoot = process.cwd();

const valid = `---
date: 2026-07-21
slug: choose-a-queue
title: "Choose a queue"
summary: "Use a managed queue."
kind: architecture
status: proposed
---

## Context

Delivery needs buffering.

## Decision

Use a managed queue.

## Consequences

Operations remain pay-per-use.
`;

test("parses a governed Context/Decision/Consequences fragment", () => {
  const fragment = parseFragment("20260721-choose-a-queue.md", valid);
  assert.equal(fragment.slug, "choose-a-queue");
  assert.equal(fragment.kind, "architecture");
});

test("rejects an entry without the required decision structure", () => {
  assert.throws(() => parseFragment("20260721-choose-a-queue.md", valid.replace("## Decision", "## Result")), /Context, ## Decision/);
});

test("sorts deterministically and renders durable slug anchors", () => {
  const root = mkdtempSync(join(tmpdir(), "narrative-"));
  const fragments = join(root, "entries");
  mkdirSync(fragments);
  writeFileSync(join(fragments, "20260721-choose-a-queue.md"), valid);
  const config = { fragments, preamble: join(root, "missing.md"), output: join(root, "Narrative.md"), title: "Test", summaryMaxCharacters: 240 };
  const loaded = loadFragments(config);
  const output = render(config, loaded);
  assert.match(output, /entry-choose-a-queue/);
  assert.match(output, /Use a managed queue\./);
});

test("breaks a same-day tie by sequence rather than alphabetic filename", () => {
  const root = mkdtempSync(join(tmpdir(), "narrative-"));
  const fragments = join(root, "entries");
  mkdirSync(fragments);
  // "remodel-treasury" merged first but sorts after "migrate-the-model" alphabetically; only the
  // sequence timestamp can put them back in true merge order.
  writeFileSync(join(fragments, "20260727-migrate-the-model.md"), valid
    .replace("date: 2026-07-21", "date: 2026-07-27\nsequence: 2026-07-27T18:51:30Z")
    .replace("slug: choose-a-queue", "slug: migrate-the-model"));
  writeFileSync(join(fragments, "20260727-remodel-treasury.md"), valid
    .replace("date: 2026-07-21", "date: 2026-07-27\nsequence: 2026-07-27T10:15:00Z")
    .replace("slug: choose-a-queue", "slug: remodel-treasury"));
  const config = { fragments, preamble: join(root, "missing.md"), output: join(root, "Narrative.md"), title: "Test", summaryMaxCharacters: 240 };
  const loaded = loadFragments(config);
  assert.deepEqual(loaded.map((fragment) => fragment.slug), ["remodel-treasury", "migrate-the-model"]);
});

test("falls back to filename order when no fragment on the tied date carries a sequence", () => {
  const root = mkdtempSync(join(tmpdir(), "narrative-"));
  const fragments = join(root, "entries");
  mkdirSync(fragments);
  writeFileSync(join(fragments, "20260727-b-second.md"), valid
    .replace("date: 2026-07-21", "date: 2026-07-27").replace("slug: choose-a-queue", "slug: b-second"));
  writeFileSync(join(fragments, "20260727-a-first.md"), valid
    .replace("date: 2026-07-21", "date: 2026-07-27").replace("slug: choose-a-queue", "slug: a-first"));
  const config = { fragments, preamble: join(root, "missing.md"), output: join(root, "Narrative.md"), title: "Test", summaryMaxCharacters: 240 };
  const loaded = loadFragments(config);
  assert.deepEqual(loaded.map((fragment) => fragment.slug), ["a-first", "b-second"]);
});

test("rejects a malformed sequence and never renders the field", () => {
  assert.throws(
    () => parseFragment("20260721-choose-a-queue.md", valid.replace("status: proposed", "status: proposed\nsequence: 2026-07-21")),
    /sequence must be a UTC instant/,
  );
  const root = mkdtempSync(join(tmpdir(), "narrative-"));
  const fragments = join(root, "entries");
  mkdirSync(fragments);
  writeFileSync(join(fragments, "20260721-choose-a-queue.md"), valid.replace("status: proposed", "status: proposed\nsequence: 2026-07-21T09:30:00Z"));
  const config = { fragments, preamble: join(root, "missing.md"), output: join(root, "Narrative.md"), title: "Test", summaryMaxCharacters: 240 };
  const output = render(config, loadFragments(config));
  // "sequence" alone would also match "Con[sequence]s" in the rendered Consequences heading.
  assert.doesNotMatch(output, /sequence:/i);
  assert.doesNotMatch(output, /\b2026-07-21T09:30:00Z\b/);
});

test("createFragment writes a valid sequence and rejects a malformed one", () => {
  const root = mkdtempSync(join(tmpdir(), "narrative-"));
  const config = { fragments: join(root, "entries"), summaryMaxCharacters: 240 };
  const entry = { date: "2026-07-27", slug: "with-sequence", title: "With sequence", summary: "Summary", kind: "product", context: "Context", decision: "Decision", consequences: "Consequences", sequence: "2026-07-27T18:51:30Z" };
  const path = createFragment(config, entry);
  assert.match(readFileSync(path, "utf8"), /sequence: 2026-07-27T18:51:30Z/);
  assert.throws(() => createFragment(config, { ...entry, slug: "bad-sequence", sequence: "not-a-timestamp" }), /sequence must be a UTC instant/);
});

test("makes repeated proposed slugs unique without corrupting metadata", () => {
  const root = mkdtempSync(join(tmpdir(), "narrative-"));
  const config = { fragments: join(root, "entries"), summaryMaxCharacters: 240 };
  const entry = { date: "2026-07-21", slug: "same-decision", title: "Same", summary: "Same", kind: "product", context: "Context", decision: "Decision", consequences: "Consequences" };
  createFragment(config, entry);
  const second = createFragment(config, entry);
  assert.match(second, /same-decision-2\.md$/);
  assert.match(readFileSync(second, "utf8"), /slug: same-decision-2/);
});

test("uses the last complete sentence within the summary limit", () => {
  const decision = "Enable the welcome message. Use the existing feature-flag artifact because this intentionally long second sentence exceeds the configured summary limit.";
  assert.equal(summariseDecision(decision, 80), "Enable the welcome message.");
});

test("falls back to a word-safe ellipsis when no complete sentence fits", () => {
  assert.equal(summariseDecision("A deliberately long sentence with no early punctuation", 31), "A deliberately long sentence…");
});

function inTempRepo(fn) {
  const root = mkdtempSync(join(tmpdir(), "narrative-install-"));
  const previous = process.cwd();
  process.chdir(root);
  try {
    return fn(root);
  } finally {
    process.chdir(previous);
  }
}

const NARRATIVE_HEADINGS = ["## Narrative Context", "## Narrative Decision", "## Narrative Consequences"];
const hasHeading = (text, heading) => new RegExp(`^${heading}\\s*$`, "m").test(text);

test("install scaffolds workflows, template, instructions, and the compiled document without overwriting", () => {
  inTempRepo(() => {
    const first = install();
    for (const path of Object.keys(SCAFFOLD)) assert.ok(existsSync(path), `missing ${path}`);
    assert.ok(existsSync("Narrative.md"));
    assert.deepEqual(first.created.sort(), [...Object.keys(SCAFFOLD), "AGENTS.md"].sort());
    assert.deepEqual(first.skipped, []);
    assert.deepEqual(first.appended, []);
    assert.ok(first.followUps.some((step) => /narrative-required/.test(step)));

    const snapshot = Object.fromEntries(
      [...Object.keys(SCAFFOLD), "AGENTS.md"].map((path) => [path, readFileSync(path, "utf8")]),
    );
    const second = install();
    assert.deepEqual(second.created, []);
    assert.deepEqual(second.appended, []);
    assert.deepEqual(second.skipped.sort(), Object.keys(snapshot).sort());
    for (const [path, contents] of Object.entries(snapshot)) assert.equal(readFileSync(path, "utf8"), contents, path);
  });
});

test("install appends the narrative sections to an existing template that has none, preserving it byte for byte", () => {
  inTempRepo(() => {
    const original = "## Summary\n\nRun `$(rm -rf /)` never; keep \"quotes\", ${braces} and émoji ✓ intact.\n";
    mkdirSync(".github");
    writeFileSync(".github/pull_request_template.md", original);
    const result = install();
    const updated = readFileSync(".github/pull_request_template.md", "utf8");
    assert.ok(updated.startsWith(original), "existing template content must be preserved as a prefix");
    for (const heading of NARRATIVE_HEADINGS) assert.ok(hasHeading(updated, heading), `missing ${heading}`);
    assert.match(updated, /narrative-required/);
    assert.ok(result.appended.includes(".github/pull_request_template.md"));
    assert.ok(!result.created.includes(".github/pull_request_template.md"));

    const rerun = install();
    assert.ok(rerun.skipped.includes(".github/pull_request_template.md"));
    assert.equal(readFileSync(".github/pull_request_template.md", "utf8"), updated);
  });
});

test("install separates the appended sections from a template without a trailing newline and keeps CRLF endings", () => {
  inTempRepo(() => {
    mkdirSync(".github");
    writeFileSync(".github/pull_request_template.md", "## Summary\r\n\r\nDescribe it.");
    install();
    const updated = readFileSync(".github/pull_request_template.md", "utf8");
    assert.ok(updated.startsWith("## Summary\r\n\r\nDescribe it.\r\n\r\n"));
    assert.doesNotMatch(updated, /[^\r]\n/, "appended text must use the template's CRLF line endings");
    for (const heading of NARRATIVE_HEADINGS) assert.ok(hasHeading(updated, heading), `missing ${heading}`);
  });
});

test("install finds a single template outside .github and does not create a second one", () => {
  inTempRepo(() => {
    writeFileSync("PULL_REQUEST_TEMPLATE.md", "Describe the change.\n");
    const result = install();
    assert.ok(!existsSync(".github/pull_request_template.md"));
    assert.ok(result.appended.includes("PULL_REQUEST_TEMPLATE.md"));
    const updated = readFileSync("PULL_REQUEST_TEMPLATE.md", "utf8");
    for (const heading of NARRATIVE_HEADINGS) assert.ok(hasHeading(updated, heading), `missing ${heading}`);
  });
});

test("install keeps a template that already carries all three sections", () => {
  inTempRepo(() => {
    const original = "## What\n\n## narrative context\n\nx\n\n## Narrative Decision\n\ny\n\n## Narrative Consequences  \n\nz\n";
    mkdirSync("docs");
    writeFileSync("docs/pull_request_template.md", original);
    const result = install();
    assert.ok(result.skipped.includes("docs/pull_request_template.md"));
    assert.equal(readFileSync("docs/pull_request_template.md", "utf8"), original);
    assert.ok(!result.followUps.some((step) => /template/i.test(step)));
  });
});

test("install leaves a template with only some sections unchanged and names the missing ones", () => {
  inTempRepo(() => {
    const original = "## Narrative Context\n\nx\n\n## Narrative Decision\n\ny\n";
    mkdirSync(".github");
    writeFileSync(".github/pull_request_template.md", original);
    const result = install();
    assert.equal(readFileSync(".github/pull_request_template.md", "utf8"), original);
    assert.ok(result.skipped.includes(".github/pull_request_template.md"));
    const followUp = result.followUps.find((step) => /pull_request_template\.md/.test(step));
    assert.ok(followUp, "expected a follow-up naming the template");
    assert.match(followUp, /## Narrative Consequences/);
    assert.doesNotMatch(followUp, /## Narrative Context/);
  });
});

test("install does not guess between several templates", () => {
  inTempRepo(() => {
    mkdirSync(".github/PULL_REQUEST_TEMPLATE", { recursive: true });
    writeFileSync(".github/PULL_REQUEST_TEMPLATE/feature.md", "feature\n");
    const directory = install();
    assert.ok(!existsSync(".github/pull_request_template.md"));
    assert.equal(readFileSync(".github/PULL_REQUEST_TEMPLATE/feature.md", "utf8"), "feature\n");
    assert.ok(directory.followUps.some((step) => /\.github\/PULL_REQUEST_TEMPLATE/.test(step)));
  });
  inTempRepo(() => {
    mkdirSync(".github");
    writeFileSync(".github/pull_request_template.md", "one\n");
    writeFileSync("pull_request_template.md", "two\n");
    const several = install();
    assert.equal(readFileSync(".github/pull_request_template.md", "utf8"), "one\n");
    assert.equal(readFileSync("pull_request_template.md", "utf8"), "two\n");
    const followUp = several.followUps.find((step) => /several pull-request templates/i.test(step));
    assert.ok(followUp);
    assert.match(followUp, /\.github\/pull_request_template\.md/);
    assert.match(followUp, /(^|[ (,])pull_request_template\.md/);
  });
});

test("install records the narrative contract in a new AGENTS.md using the configured paths", () => {
  inTempRepo(() => {
    writeFileSync(".project-narrative.json", `${JSON.stringify({ schemaVersion: 1, fragments: "docs/decisions", output: "DECISIONS.md" })}\n`);
    install();
    assert.ok(!existsSync("CLAUDE.md"));
    const agents = readFileSync("AGENTS.md", "utf8");
    assert.match(agents, /<!-- project-narrative:begin -->[\s\S]*<!-- project-narrative:end -->/);
    assert.match(agents, /`DECISIONS\.md` is generated/);
    assert.match(agents, /`docs\/decisions\/`/);
    assert.match(agents, /`narrative-required`/);
    for (const heading of NARRATIVE_HEADINGS) assert.ok(agents.includes(`\`${heading}\``), `missing ${heading}`);
    assert.match(agents, /replaces the repository template wholesale/);
    assert.match(agents, /correction/);
  });
});

test("install appends the contract to the existing canonical instruction file without overwriting it", () => {
  inTempRepo(() => {
    const claude = "# Claude rules\n\nUse `$(danger)` never.";
    writeFileSync("CLAUDE.md", claude);
    const result = install();
    assert.ok(!existsSync("AGENTS.md"), "must not create AGENTS.md when CLAUDE.md is the existing instruction file");
    const updated = readFileSync("CLAUDE.md", "utf8");
    assert.ok(updated.startsWith(`${claude}\n\n<!-- project-narrative:begin -->`));
    assert.ok(result.appended.includes("CLAUDE.md"));
    const rerun = install();
    assert.ok(rerun.skipped.includes("CLAUDE.md"));
    assert.equal(readFileSync("CLAUDE.md", "utf8"), updated);
  });
  inTempRepo(() => {
    writeFileSync("AGENTS.md", "# Agents\n");
    writeFileSync("CLAUDE.md", "Read AGENTS.md.\n");
    install();
    assert.match(readFileSync("AGENTS.md", "utf8"), /project-narrative:begin/);
    assert.equal(readFileSync("CLAUDE.md", "utf8"), "Read AGENTS.md.\n");
  });
});

test("install treats a contract already recorded in either instruction file as present", () => {
  inTempRepo(() => {
    writeFileSync("AGENTS.md", "# Agents\n");
    writeFileSync("CLAUDE.md", "x\n<!-- project-narrative:begin -->\nrules\n<!-- project-narrative:end -->\n");
    const result = install();
    assert.equal(readFileSync("AGENTS.md", "utf8"), "# Agents\n");
    assert.ok(result.skipped.includes("CLAUDE.md"));
  });
  inTempRepo(() => {
    // An earlier agent-driven install recorded the rules without markers.
    const agents = "# Agents\n\nApply the `narrative-required` label to decision-bearing PRs.\n";
    writeFileSync("AGENTS.md", agents);
    const result = install();
    assert.equal(readFileSync("AGENTS.md", "utf8"), agents);
    assert.ok(result.skipped.includes("AGENTS.md"));
  });
});

test("install writes the contract to an explicitly chosen instruction file", () => {
  inTempRepo(() => {
    writeFileSync("AGENTS.md", "# Agents\n");
    const result = install(".project-narrative.json", { instructionsFile: "docs/AI.md" });
    assert.equal(readFileSync("AGENTS.md", "utf8"), "# Agents\n");
    assert.ok(result.created.includes("docs/AI.md"));
    assert.match(readFileSync("docs/AI.md", "utf8"), /project-narrative:begin/);
  });
});

test("the install command reports appended files and honours --instructions-file", () => {
  inTempRepo((root) => {
    mkdirSync(".github");
    writeFileSync(".github/pull_request_template.md", "Describe it.\n");
    const result = spawnSync(process.execPath, [resolve(repoRoot, "bin/narrative.mjs"), "install", "--instructions-file", "RULES.md"], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /appended\s+\.github\/pull_request_template\.md/);
    assert.match(result.stdout, /created\s+RULES\.md/);
    assert.ok(!existsSync("AGENTS.md"));
  });
});

test("scaffolded workflows reference the action and the required label", () => {
  const maintain = SCAFFOLD[".github/workflows/maintain-narrative.yml"];
  assert.match(maintain, /uses: jamiemitchellconsultants\/Narrative@/);
  assert.match(maintain, /required-label: narrative-required/);
  assert.match(SCAFFOLD[".github/workflows/validate-narrative.yml"], /mode: check/);
  const refresh = SCAFFOLD[".github/workflows/refresh-narrative.yml"];
  assert.match(refresh, /uses: jamiemitchellconsultants\/Narrative@/);
  assert.match(refresh, /mode: refresh/);
  assert.match(refresh, /github-token: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(refresh, /fetch-depth: 0/);
  // Proposals target their source PR's base, so pushes to any branch refresh; proposal branches never do.
  assert.match(refresh, /branches:\n\s+- "\*\*"\n\s+- "!automation\/narrative-pr-\*"/);
  assert.match(refresh, /github\.event_name == 'push' \|\|/);
  assert.doesNotMatch(refresh, /github\.ref_name == github\.event\.repository\.default_branch/);
});

test("runs the CLI through an npm-style executable symlink", () => {
  const root = mkdtempSync(join(tmpdir(), "narrative-cli-"));
  const bin = join(root, "node_modules", ".bin");
  const project = join(root, "project");
  mkdirSync(bin, { recursive: true });
  mkdirSync(project);
  const link = join(bin, "narrative");
  symlinkSync(resolve("bin/narrative.mjs"), link);
  const result = spawnSync(process.execPath, [link, "init"], { cwd: project, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /narrative init: OK/);
  assert.match(readFileSync(join(project, "Narrative.md"), "utf8"), /GENERATED BY PROJECT NARRATIVE/);
});

test("slugify trims a hyphen left by the length cut", () => {
  // The cut at 72 characters lands right after a hyphen; createFragment rejects a trailing hyphen.
  const slug = slugify("feat(lifecycle): architect baseline and deployment questions derived from behaviours");
  assert.equal(slug, "feat-lifecycle-architect-baseline-and-deployment-questions-derived-from");
  assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test("slugify keeps titles to 72 kebab-case characters", () => {
  assert.equal(slugify("  Fix: the Thing!  "), "fix-the-thing");
  assert.equal(slugify("!!!"), "");
  const long = slugify("a".repeat(100));
  assert.equal(long.length, 72);
});

test("the install command rejects --instructions-file without a path", () => {
  inTempRepo((root) => {
    const result = spawnSync(process.execPath, [resolve(repoRoot, "bin/narrative.mjs"), "install", "--instructions-file"], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--instructions-file requires a path/);
    assert.ok(!existsSync("AGENTS.md"));
  });
});
