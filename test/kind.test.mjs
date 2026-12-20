import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  narrativeKind, loadConfig, agentInstructions, missingNarrativeSections, ensureTemplateSections,
  DEFAULT_CONFIG, NARRATIVE_KINDS, TEMPLATE_NARRATIVE_BLOCK, SCAFFOLD,
} from "../bin/narrative.mjs";

const sections = "\n\n## Narrative Context\n\nc\n\n## Narrative Decision\n\nd\n\n## Narrative Consequences\n\nq\n";
const withKind = (value) => `## Narrative Kind\n\n${value}${sections}`;

test("reads each canonical kind", () => {
  for (const kind of NARRATIVE_KINDS) assert.deepEqual(narrativeKind(withKind(kind)), { kind });
});

test("forgives formatting around a canonical kind", () => {
  const cases = {
    "Architecture": "architecture",
    "ARCHITECTURE": "architecture",
    "`architecture`": "architecture",
    "**operational**": "operational",
    "_governance_": "governance",
    "- architecture": "architecture",
    "* experiment": "experiment",
    "1. correction": "correction",
    "architecture.": "architecture",
    "architecture — a new integration boundary": "architecture",
    "Product: the booking flow changes for customers": "product",
    "  architecture  ": "architecture",
    "<!-- pick one -->\narchitecture": "architecture",
    "architecture\r\n": "architecture",
  };
  for (const [value, kind] of Object.entries(cases)) assert.deepEqual(narrativeKind(withKind(value)), { kind }, value);
});

test("reads the single ticked box of a checklist", () => {
  const list = "- [ ] product\n- [x] Architecture\n- [ ] governance";
  assert.deepEqual(narrativeKind(withKind(list)), { kind: "architecture" });
  assert.deepEqual(narrativeKind(withKind("[X] experiment")), { kind: "experiment" });
  assert.deepEqual(narrativeKind(withKind("- [ ] product\n- [ ] governance")), {}, "nothing ticked means none supplied");
  assert.match(narrativeKind(withKind("- [x] product\n- [X] governance")).error, /more than one ticked box/);
});

test("treats an absent, empty or comment-only Kind as not supplied", () => {
  assert.deepEqual(narrativeKind(sections), {});
  assert.deepEqual(narrativeKind(withKind("")), {});
  assert.deepEqual(narrativeKind(withKind("<!-- Optional. One of: product, architecture.\nLeave empty. -->")), {});
  assert.deepEqual(narrativeKind(TEMPLATE_NARRATIVE_BLOCK), {}, "an untouched template supplies no kind");
  assert.deepEqual(narrativeKind(null), {});
  assert.deepEqual(narrativeKind(""), {});
});

test("is forgiving about formatting but not about vocabulary", () => {
  for (const value of ["architectural", "arch", "experimental", "Kind: product", "I think architecture", "feature", "—"]) {
    assert.match(narrativeKind(withKind(value)).error ?? "", /must start with one of: product, architecture/, value);
  }
});

test("reads the Kind heading as the other sections are read and never quotes the body in an error", () => {
  assert.deepEqual(narrativeKind(`## narrative kind   \r\n\r\ngovernance\r\n${sections}`), { kind: "governance" });
  assert.deepEqual(narrativeKind(`### Narrative Kind\n\narchitecture\n${sections}`), {}, "only an H2 heading counts");
  assert.deepEqual(narrativeKind(`## Narrative Kind\n## Narrative Context\n\narchitecture\n`), {}, "an empty Kind does not swallow the next section");
  const hostile = narrativeKind(withKind("$(touch pwned) ${{ secrets.X }}"));
  assert.doesNotMatch(hostile.error, /touch|secrets/);
});

test("Kind is never a required section", () => {
  assert.deepEqual(missingNarrativeSections(sections), []);
  assert.deepEqual(missingNarrativeSections(withKind("not a kind")), []);
});

test("defaultKind defaults to product and must be canonical when configured", () => {
  const dir = mkdtempSync(join(tmpdir(), "narrative-kind-config-"));
  const path = join(dir, "config.json");
  assert.equal(DEFAULT_CONFIG.defaultKind, "product");
  assert.equal(loadConfig(join(dir, "missing.json")).defaultKind, "product");
  writeFileSync(path, JSON.stringify({ schemaVersion: 1 }));
  assert.equal(loadConfig(path).defaultKind, "product", "an existing config without the key keeps today's behaviour");
  writeFileSync(path, JSON.stringify({ schemaVersion: 1, defaultKind: "architecture" }));
  assert.equal(loadConfig(path).defaultKind, "architecture");
  for (const defaultKind of ["Architecture", "feature", "", null, 3]) {
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, defaultKind }));
    assert.throws(() => loadConfig(path), /defaultKind must be one of product, architecture/, String(defaultKind));
  }
});

test("the template offers an optional Kind that leaves the default in force until filled in", () => {
  assert.match(TEMPLATE_NARRATIVE_BLOCK, /^## Narrative Kind$/m);
  assert.ok(TEMPLATE_NARRATIVE_BLOCK.indexOf("## Narrative Kind") < TEMPLATE_NARRATIVE_BLOCK.indexOf("## Narrative Context"));
  assert.ok(SCAFFOLD[".github/pull_request_template.md"].endsWith(TEMPLATE_NARRATIVE_BLOCK));
});

test("install leaves an existing template that has the three sections but no Kind unchanged and unflagged", () => {
  const cwd = process.cwd();
  process.chdir(mkdtempSync(join(tmpdir(), "narrative-kind-template-")));
  try {
    const original = `## Change\n\nx\n${sections}`;
    writeFileSync("pull_request_template.md", original);
    const result = ensureTemplateSections();
    assert.equal(result.status, "skipped");
    assert.equal(result.followUp, undefined);
  } finally {
    process.chdir(cwd);
  }
});

test("agent instructions describe Kind in one optional rule using the configured default", () => {
  const rules = agentInstructions({ ...DEFAULT_CONFIG, defaultKind: "governance" });
  const lines = rules.split("\n").filter((line) => /Narrative Kind|defaultKind|proposal uses/.test(line));
  assert.match(rules, /`## Narrative Kind` is optional/);
  assert.match(rules, /proposal uses `governance`/);
  for (const kind of NARRATIVE_KINDS) assert.ok(rules.includes(`\`${kind}\``), kind);
  assert.ok(lines.length <= 2, "Kind guidance stays a single short rule");
});
