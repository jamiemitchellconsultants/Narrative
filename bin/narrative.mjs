#!/usr/bin/env node

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_CONFIG = {
  schemaVersion: 1,
  title: "Project Narrative",
  fragments: "narrative/entries",
  preamble: "narrative/preamble.md",
  output: "Narrative.md",
  summaryMaxCharacters: 240,
  // The kind a proposal records when its pull request supplies no recognised `## Narrative Kind`.
  defaultKind: "product",
};

const REQUIRED_META = ["date", "slug", "title", "summary", "kind", "status"];
// Display order for guidance and error messages; validation uses the set.
export const NARRATIVE_KINDS = ["product", "architecture", "governance", "operational", "correction", "experiment"];
const ALLOWED_KINDS = new Set(NARRATIVE_KINDS);
const KIND_LIST = NARRATIVE_KINDS.join(", ");
const ALLOWED_STATUS = new Set(["proposed", "accepted", "superseded"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SECTION_RE = /^## (Context|Decision|Consequences)\s*$/gm;
// A full-precision UTC instant. `date` is a display value with day precision, deliberately too
// coarse to order same-day entries; `sequence` breaks that tie without appearing anywhere rendered.
const SEQUENCE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export function loadConfig(path = ".project-narrative.json") {
  if (!existsSync(path)) return { ...DEFAULT_CONFIG };
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.schemaVersion !== 1) throw new Error(`${path}: schemaVersion must be 1`);
  const config = { ...DEFAULT_CONFIG, ...parsed };
  if (!ALLOWED_KINDS.has(config.defaultKind)) throw new Error(`${path}: defaultKind must be one of ${KIND_LIST}`);
  return config;
}

function quote(value) {
  return JSON.stringify(String(value));
}

function unquote(value) {
  const text = value.trim();
  if (!text.startsWith('"') || !text.endsWith('"')) return text;
  return JSON.parse(text);
}

function realDate(value) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function parseFragment(file, raw, config = DEFAULT_CONFIG) {
  const text = raw.replace(/\r\n?/g, "\n");
  const match = text.match(/^---\n([\s\S]*?)\n---\n+([\s\S]+)$/);
  if (!match) throw new Error(`${file}: missing front matter or body`);

  const meta = {};
  for (const line of match[1].split("\n")) {
    if (!line.trim()) continue;
    const pair = line.match(/^([a-zA-Z][a-zA-Z0-9_-]*):\s*(.*)$/);
    if (!pair) throw new Error(`${file}: invalid front-matter line '${line}'`);
    if (Object.hasOwn(meta, pair[1])) throw new Error(`${file}: duplicate '${pair[1]}'`);
    meta[pair[1]] = unquote(pair[2]);
  }
  for (const key of REQUIRED_META) {
    if (!meta[key]) throw new Error(`${file}: '${key}' is required`);
  }
  if (!realDate(meta.date)) throw new Error(`${file}: date must be a real YYYY-MM-DD date`);
  if (meta.sequence !== undefined && !SEQUENCE_RE.test(meta.sequence)) {
    throw new Error(`${file}: sequence must be a UTC instant like 2026-07-21T09:30:00Z`);
  }
  if (!SLUG_RE.test(meta.slug)) throw new Error(`${file}: slug must be lower-case kebab-case`);
  if (!ALLOWED_KINDS.has(meta.kind)) throw new Error(`${file}: unsupported kind '${meta.kind}'`);
  if (!ALLOWED_STATUS.has(meta.status)) throw new Error(`${file}: unsupported status '${meta.status}'`);
  if (meta.summary.length > config.summaryMaxCharacters) {
    throw new Error(`${file}: summary exceeds ${config.summaryMaxCharacters} characters`);
  }
  const fileSlug = basename(file, ".md").replace(/^\d+-/, "");
  if (fileSlug !== meta.slug) throw new Error(`${file}: filename slug must match '${meta.slug}'`);

  const headings = [...match[2].matchAll(SECTION_RE)].map((item) => item[1]);
  if (headings.join(",") !== "Context,Decision,Consequences") {
    throw new Error(`${file}: body must contain ## Context, ## Decision, ## Consequences in that order`);
  }
  for (const heading of headings) {
    const section = match[2].match(new RegExp(`## ${heading}\\s*\\n+([\\s\\S]*?)(?=\\n## |$)`));
    if (!section?.[1].trim()) throw new Error(`${file}: ${heading} section is empty`);
  }
  return { file, ...meta, body: match[2].trim() };
}

export function loadFragments(config) {
  if (!existsSync(config.fragments)) return [];
  const fragments = readdirSync(config.fragments)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => parseFragment(file, readFileSync(join(config.fragments, file), "utf8"), config));
  const slugs = new Set();
  for (const fragment of fragments) {
    if (slugs.has(fragment.slug)) throw new Error(`duplicate slug '${fragment.slug}'`);
    slugs.add(fragment.slug);
  }
  // Same-day fragments (routine when several PRs land in one session) tie on `date`, which only
  // has day precision. `sequence`, an ISO instant, breaks that tie in true merge order; a fragment
  // without one (hand-authored, or predating this field) falls back to filename order as before.
  return fragments.sort((a, b) =>
    a.date.localeCompare(b.date) || (a.sequence ?? a.file).localeCompare(b.sequence ?? b.file));
}

function escapeCell(value) {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

export function render(config, fragments) {
  const preamble = existsSync(config.preamble)
    ? readFileSync(config.preamble, "utf8").trim()
    : `# ${config.title}\n\nThis is the reviewed decision narrative for this project.`;
  const rows = fragments.map((fragment, index) =>
    `| [${index + 1}](#entry-${fragment.slug}) | ${fragment.date} | ${escapeCell(fragment.title)} | ${fragment.kind} | ${escapeCell(fragment.summary)} |`,
  ).join("\n");
  const entries = fragments.map((fragment, index) =>
    `<a id="entry-${fragment.slug}"></a>\n\n## Entry ${index + 1} — ${fragment.date} — ${fragment.title}\n\n` +
    `*Kind: ${fragment.kind}. Status: ${fragment.status}.*\n\n${fragment.body}`,
  ).join("\n\n---\n\n");
  return `<!-- GENERATED BY PROJECT NARRATIVE. Edit fragments, not this file. -->\n\n${preamble}\n\n## Index\n\n` +
    `| # | Date | Title | Kind | Decision summary |\n|---|---|---|---|---|\n${rows}\n\n---\n\n${entries}${entries ? "\n" : ""}`;
}

export function compile(configPath = ".project-narrative.json", check = false) {
  const config = loadConfig(configPath);
  const output = render(config, loadFragments(config));
  if (check) {
    if (!existsSync(config.output) || readFileSync(config.output, "utf8").replace(/\r\n?/g, "\n") !== output) {
      throw new Error(`${config.output} is stale; run narrative compile`);
    }
    return output;
  }
  mkdirSync(dirname(config.output), { recursive: true });
  writeFileSync(config.output, output);
  return output;
}

// Cut to the length limit before trimming hyphens: trimming first lets the cut land just after a
// hyphen, and createFragment rejects a slug that ends in one.
export function slugify(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 72).replace(/^-+|-+$/g, "");
}

export function createFragment(config, entry) {
  let slug = entry.slug;
  if (!SLUG_RE.test(slug)) throw new Error("entry slug must be lower-case kebab-case");
  mkdirSync(config.fragments, { recursive: true });
  const prefix = entry.date.replaceAll("-", "");
  let path = join(config.fragments, `${prefix}-${slug}.md`);
  let suffix = 2;
  while (existsSync(path)) {
    slug = `${entry.slug}-${suffix++}`;
    path = join(config.fragments, `${prefix}-${slug}.md`);
  }
  const evidence = entry.evidence ? `\nevidence: ${quote(entry.evidence)}` : "";
  const status = entry.status ?? "proposed";
  if (!ALLOWED_STATUS.has(status)) throw new Error(`unsupported entry status '${status}'`);
  if (entry.sequence !== undefined && !SEQUENCE_RE.test(entry.sequence)) {
    throw new Error("entry sequence must be a UTC instant like 2026-07-21T09:30:00Z");
  }
  const sequence = entry.sequence ? `\nsequence: ${entry.sequence}` : "";
  const contents = `---\ndate: ${entry.date}\nslug: ${slug}\ntitle: ${quote(entry.title)}\n` +
    `summary: ${quote(entry.summary)}\nkind: ${entry.kind}\nstatus: ${status}${sequence}${evidence}\n---\n\n` +
    `## Context\n\n${entry.context.trim()}\n\n## Decision\n\n${entry.decision.trim()}\n\n` +
    `## Consequences\n\n${entry.consequences.trim()}\n`;
  writeFileSync(path, contents);
  return path;
}

/** Produce a compact index summary without cutting a sentence or word in half. */
export function summariseDecision(decision, maxCharacters = DEFAULT_CONFIG.summaryMaxCharacters) {
  const text = String(decision).replace(/\s+/g, " ").trim();
  if (text.length <= maxCharacters) return text;

  const candidate = text.slice(0, maxCharacters);
  const sentences = [...candidate.matchAll(/[.!?](?=\s|$)/g)];
  if (sentences.length) return candidate.slice(0, sentences.at(-1).index + 1);

  const ellipsis = "…";
  const clipped = text.slice(0, Math.max(0, maxCharacters - ellipsis.length));
  const wordBoundary = clipped.lastIndexOf(" ");
  const safe = wordBoundary > 0 ? clipped.slice(0, wordBoundary) : clipped;
  return `${safe.replace(/[\s,;:—-]+$/g, "")}${ellipsis}`;
}

export function init(configPath = ".project-narrative.json") {
  if (!existsSync(configPath)) writeFileSync(configPath, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
  const config = loadConfig(configPath);
  mkdirSync(config.fragments, { recursive: true });
  mkdirSync(dirname(config.preamble), { recursive: true });
  if (!existsSync(config.preamble)) {
    writeFileSync(config.preamble, `# ${config.title}\n\nThis document records what was asked, what was decided, why, and what followed.\n`);
  }
  compile(configPath);
}

// The consumer action reference: the major-version tag, which moves only to compatible 1.x releases.
// Consumers wanting a fixed version can pin vX.Y.Z or a commit SHA. Keep this in one place so a single
// edit repoints every scaffolded workflow; a breaking change to a public interface needs a new major.
export const ACTION_REF = "jamiemitchellconsultants/Narrative@v1";
export const REQUIRED_LABEL = "narrative-required";
export const LABEL_DESCRIPTION = "Merged PR must produce a reviewed project narrative entry";
export const LABEL_COLOR = "1D76DB";

// The part of the PR template the processor depends on. A fresh install writes it beneath a generic
// "Change" section; an existing template that lacks all three headings gets it appended verbatim.
export const TEMPLATE_NARRATIVE_BLOCK = `## Narrative classification

- Apply \`${REQUIRED_LABEL}\` when this PR makes a meaningful product, architecture, governance,
  operational, correction, or experimental decision.
- Leave the label off for mechanical changes that do not alter project intent.

Delete the narrative sections below when the PR does not require a narrative entry.

## Narrative Kind

<!-- Optional. One of: product, architecture, governance, operational, correction, experiment.
Leave empty to use the repository's configured default. -->

## Narrative Context

Why was a decision needed, and what evidence or constraints shaped it?

## Narrative Decision

What was chosen? Include material rejected alternatives where they aid future understanding.

## Narrative Consequences

What changes, what trade-offs result, and what remains deliberately open?
`;

export const NARRATIVE_HEADINGS = ["Narrative Context", "Narrative Decision", "Narrative Consequences"];

/**
 * Read a `## ` section from a pull-request body. Maintenance (after merge) and the sections gate
 * (before merge) both use this, so a body the gate accepts is a body maintenance can capture.
 */
export function pullRequestSection(body, heading) {
  // Horizontal whitespace only, and the heading's own line break is left for the boundary check:
  // otherwise an empty section swallows the following heading and its text as its own content.
  const pattern = `(?:^|\\n)##[ \\t]+${escapeRegExp(heading)}[ \\t]*(?=\\r?\\n|$)([\\s\\S]*?)(?=\\r?\\n##[ \\t]|$)`;
  return body.match(new RegExp(pattern, "i"))?.[1]?.trim();
}

export const KIND_HEADING = "Narrative Kind";

const LIST_MARKER = String.raw`(?:[-*+]|\d+[.)])\s+`;
const CHECKBOX_RE = new RegExp(`^(?:${LIST_MARKER})?\\[([ xX])\\]\\s*(.*)$`);
const LIST_MARKER_RE = new RegExp(`^${LIST_MARKER}`);

/**
 * Read the optional `## Narrative Kind` section. Formatting is forgiven, vocabulary is not: case,
 * HTML comments, Markdown emphasis or code, a list marker and any explanation after the first word
 * are ignored, and in a checklist only the ticked box counts — but that first word must be one of
 * the canonical kinds. Nothing is inferred from any other part of the body.
 *
 * Returns `{ kind }` for a recognised value, `{}` when no value is supplied (absent, empty, or a
 * checklist with nothing ticked), and `{ error }` otherwise. Errors never quote the body: it is
 * untrusted prose.
 */
export function narrativeKind(body) {
  const section = pullRequestSection(String(body ?? ""), KIND_HEADING);
  if (section === undefined) return {};
  const lines = section.replace(/<!--[\s\S]*?(?:-->|$)/g, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const boxes = lines.map((line) => line.match(CHECKBOX_RE));
  let values = lines.slice(0, 1);
  if (boxes.some(Boolean)) {
    values = boxes.filter((box) => box && box[1] !== " ").map((box) => box[2]);
    if (values.length > 1) {
      return { error: `'## ${KIND_HEADING}' has more than one ticked box; tick one, or none to use the configured default.` };
    }
  }
  if (!values.length) return {};
  const word = values[0].replace(LIST_MARKER_RE, "").replace(/[`*_~]/g, "").trim().toLowerCase().match(/^[a-z]+/)?.[0];
  if (!ALLOWED_KINDS.has(word)) {
    return { error: `'## ${KIND_HEADING}' must start with one of: ${KIND_LIST}. Leave it empty to use the configured default.` };
  }
  return { kind: word };
}

/** The required narrative headings that are absent or empty in a pull-request body. */
export function missingNarrativeSections(body) {
  return NARRATIVE_HEADINGS.filter((heading) => !pullRequestSection(body, heading));
}

export const WORKFLOW_PATH = ".github/workflows/narrative.yml";

// The three-file layout scaffolded before the single workflow. Still supported; install keeps it
// rather than adding a second workflow that would process every event twice.
export const LEGACY_WORKFLOW_PATHS = [
  ".github/workflows/maintain-narrative.yml",
  ".github/workflows/validate-narrative.yml",
  ".github/workflows/refresh-narrative.yml",
];

export const SCAFFOLD = {
  [WORKFLOW_PATH]: `name: Project Narrative

# One workflow for the whole processor. Each job runs only for its own event and is granted only
# the permissions that job needs; the workflow itself grants nothing.
on:
  pull_request:
    # Unfiltered by file: maintenance must run for every merged pull request, whatever it changed.
    types: [opened, edited, reopened, synchronize, labeled, unlabeled, closed]
  push:
    branches:
      - "**"
      - "!automation/narrative-pr-*"
    paths:
      - ".project-narrative.json"
      - "narrative/**"
      - "Narrative.md"
  workflow_dispatch:
    inputs:
      task:
        description: "install proposes the remaining files on a draft pull request; refresh repairs open proposals"
        type: choice
        options: [install, refresh]
        default: install

permissions: {}

jobs:
  # Manual, once: scaffold everything except this workflow, create the trigger label, and open a
  # draft onboarding pull request. Safe to rerun; it changes nothing on an installed repository.
  install:
    if: github.event_name == 'workflow_dispatch' && inputs.task == 'install'
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      issues: write
    steps:
      - uses: actions/checkout@v5
      - uses: ${ACTION_REF}
        with:
          github-token: \${{ secrets.GITHUB_TOKEN }}
          mode: install
          required-label: ${REQUIRED_LABEL}

  # Before merge: fragments must validate, the compiled output must be fresh, and a labelled pull
  # request must carry the three sections maintenance reads after merge, which cannot be added later.
  validate:
    if: github.event_name == 'pull_request' && github.event.action != 'closed'
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v5
      - name: Validate fragments and compiled narrative
        uses: ${ACTION_REF}
        with:
          mode: check
      - name: Require narrative sections on a labelled pull request
        if: \${{ !cancelled() }}
        uses: ${ACTION_REF}
        with:
          mode: sections
          required-label: ${REQUIRED_LABEL}

  # After merge: propose an entry for a labelled pull request on a separate draft pull request.
  maintain:
    if: github.event_name == 'pull_request' && github.event.action == 'closed' && github.event.pull_request.merged == true
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: ${ACTION_REF}
        with:
          github-token: \${{ secrets.GITHUB_TOKEN }}
          required-label: ${REQUIRED_LABEL}

  # Keep open proposals mergeable: merge each proposal's own base branch into it and recompile.
  # Runs after a narrative push, a manual refresh, or a successful maintenance run, so a proposal
  # created from an older merge commit is repaired without waiting for the next push.
  refresh:
    needs: maintain
    if: >-
      !cancelled() && (
        github.event_name == 'push' ||
        (github.event_name == 'workflow_dispatch' && inputs.task == 'refresh') ||
        needs.maintain.result == 'success'
      )
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: read
    concurrency:
      group: narrative-refresh
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v5
        with:
          # Always execute the trusted default-branch files, not a proposal's checkout.
          ref: \${{ github.event.repository.default_branch }}
          fetch-depth: 0
      - uses: ${ACTION_REF}
        with:
          github-token: \${{ secrets.GITHUB_TOKEN }}
          mode: refresh
`,
  ".github/pull_request_template.md": `## Change

Describe the repository change.

${TEMPLATE_NARRATIVE_BLOCK}`,
};

// GitHub reads a single pull-request template from these directories, matching the name
// case-insensitively, and a directory of that name holds several templates.
const TEMPLATE_DIRECTORIES = [".github", ".", "docs"];
const TEMPLATE_FILE_NAMES = new Set(["pull_request_template.md", "pull_request_template.txt", "pull_request_template"]);
const TEMPLATE_DIRECTORY_NAME = "pull_request_template";
const STANDARD_TEMPLATE = ".github/pull_request_template.md";

/** Locate every pull-request template, in a stable order independent of filesystem enumeration. */
export function findPullRequestTemplates() {
  const files = [];
  const directories = [];
  for (const directory of TEMPLATE_DIRECTORIES) {
    if (!existsSync(directory) || !statSync(directory).isDirectory()) continue;
    for (const name of readdirSync(directory)) {
      const path = directory === "." ? name : `${directory}/${name}`;
      const stats = statSync(path, { throwIfNoEntry: false });
      if (!stats) continue;
      if (stats.isFile() && TEMPLATE_FILE_NAMES.has(name.toLowerCase())) files.push(path);
      else if (stats.isDirectory() && name.toLowerCase() === TEMPLATE_DIRECTORY_NAME) directories.push(path);
    }
  }
  return { files: files.sort(), directories: directories.sort() };
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matches an H2 heading the way the maintenance action reads it: case-insensitive, own line. */
function hasHeading(text, heading) {
  return new RegExp(`^##\\s+${escapeRegExp(heading)}\\s*$`, "im").test(text);
}

/**
 * Append `block` to existing text without altering a byte of it: keep the file's line endings and
 * separate the addition with exactly one blank line, whether or not the file ended with a newline.
 */
function appendPreserving(existing, block) {
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const addition = eol === "\n" ? block : block.replace(/\n/g, "\r\n");
  if (!existing) return addition;
  const terminated = existing.endsWith("\n") ? existing : `${existing}${eol}`;
  return `${terminated}${eol}${addition}`;
}

/**
 * Make the repository's pull-request template carry the three narrative headings. Creates the
 * standard template when none exists, appends the narrative block to a single template that has
 * none of the headings, and otherwise changes nothing: a partial or multi-template setup reflects
 * choices the CLI cannot read, so it is reported as a follow-up rather than guessed at.
 */
export function ensureTemplateSections() {
  const { files, directories } = findPullRequestTemplates();
  if (!files.length && !directories.length) {
    mkdirSync(dirname(STANDARD_TEMPLATE), { recursive: true });
    writeFileSync(STANDARD_TEMPLATE, SCAFFOLD[STANDARD_TEMPLATE]);
    return { status: "created", path: STANDARD_TEMPLATE };
  }
  const headings = NARRATIVE_HEADINGS.map((heading) => `'## ${heading}'`).join(", ");
  if (directories.length || files.length > 1) {
    return {
      status: "skipped",
      paths: [...files, ...directories],
      followUp: `Found several pull-request templates (${[...files, ...directories].join(", ")}); add ${headings} ` +
        "to each template used for decision-bearing pull requests.",
    };
  }
  const [path] = files;
  const existing = readFileSync(path, "utf8");
  const missing = NARRATIVE_HEADINGS.filter((heading) => !hasHeading(existing, heading));
  if (!missing.length) return { status: "skipped", path };
  if (missing.length < NARRATIVE_HEADINGS.length) {
    return {
      status: "skipped",
      path,
      followUp: `${path} carries only some narrative sections; add ${missing.map((heading) => `'## ${heading}'`).join(", ")} ` +
        "or labelled pull requests will fail visibly.",
    };
  }
  writeFileSync(path, appendPreserving(existing, TEMPLATE_NARRATIVE_BLOCK));
  return { status: "appended", path };
}

export const INSTRUCTIONS_BEGIN = "<!-- project-narrative:begin -->";
export const INSTRUCTIONS_END = "<!-- project-narrative:end -->";

/** The narrative contract recorded in a consumer's agent instruction file, for a given config. */
export function agentInstructions(config = DEFAULT_CONFIG) {
  const fragments = `${config.fragments.replace(/\/+$/, "")}/`;
  const headings = NARRATIVE_HEADINGS.map((heading) => `  - \`## ${heading}\``).join("\n");
  return `${INSTRUCTIONS_BEGIN}
## Project Narrative

This repository records its decision history with Project Narrative
(https://github.com/jamiemitchellconsultants/Narrative). Follow these rules for every pull request.

- \`${config.output}\` is generated. Never hand-edit it or hand-merge it, including in a merge
  conflict: edit or add a fragment under \`${fragments}\` and run \`narrative compile\`.
- Classify every pull request before opening it. A pull request that makes a meaningful product,
  architecture, governance, operational, correction, or experiment decision is decision-bearing.
- A decision-bearing pull request needs **both** the \`${REQUIRED_LABEL}\` label, applied before
  merge, **and** three non-empty body sections spelled exactly:
${headings}
- \`## ${KIND_HEADING}\` is optional. If given, start it with one of
  ${NARRATIVE_KINDS.map((kind) => `\`${kind}\``).join(", ")}.
  Without one the proposal uses \`${config.defaultKind}\`; a reviewer can change it on the proposal.
- The maintenance workflow fires on the merge event only. A missing label makes it exit silently;
  missing sections with the label present make it fail visibly. Neither is repairable after merge:
  labelling a merged pull request does nothing, and a missed entry has to be written by hand as a
  fragment.
- Supplying a pull-request body replaces the repository template wholesale. If you pass a body,
  carry the three sections in it yourself.
- A mechanical pull request carries no label; delete the narrative sections from its body.
- A narrative-only pull request (a generated proposal or a repair) never carries the label, or it
  would recursively generate an entry about maintaining the narrative.
- Never rewrite an accepted entry to read as though a later framing had been there all along. A
  reversal is a new entry of kind \`correction\` that cites the original by slug.
${INSTRUCTIONS_END}
`;
}

const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"];

/**
 * Record the narrative contract in the repository's canonical agent instruction file. An explicit
 * file wins; otherwise AGENTS.md, then CLAUDE.md, then a new AGENTS.md. The contract counts as
 * present when either standard file already holds the markers or mentions the label — the latter
 * covers rules an agent-driven install wrote before markers existed. Never overwrites.
 */
export function ensureAgentInstructions(config, instructionsFile) {
  const candidates = instructionsFile ? [instructionsFile] : INSTRUCTION_FILES;
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    if (text.includes(INSTRUCTIONS_BEGIN) || text.includes(REQUIRED_LABEL)) return { status: "skipped", path };
  }
  const block = agentInstructions(config);
  const path = instructionsFile ?? INSTRUCTION_FILES.find((file) => existsSync(file)) ?? "AGENTS.md";
  if (existsSync(path)) {
    writeFileSync(path, appendPreserving(readFileSync(path, "utf8"), block));
    return { status: "appended", path };
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `# Repository agent instructions\n\n${block}`);
  return { status: "created", path };
}

export const FOLLOW_UP_WORKFLOW_PERMISSIONS = "Settings > Actions > General > Workflow permissions: select " +
  "'Read and write permissions' and enable 'Allow GitHub Actions to create and approve pull requests'.";
export const FOLLOW_UP_LABEL = `Create a repository label named exactly '${REQUIRED_LABEL}'.`;
export const FOLLOW_UP_MERGE = "Commit and merge these files to the default branch before the first decision capture; " +
  "workflows only run from files already on the default branch.";

/**
 * Scaffold a consumer repository: run init, write the workflow, make the PR template carry the
 * narrative sections, and record the narrative contract in the agent instruction file. Never
 * overwrites existing content; it only creates missing files or appends to existing ones. Returns
 * the created, skipped and appended paths plus the manual follow-ups the CLI cannot perform, so a
 * human or an installing agent receives one deterministic, machine-readable result. With
 * `workflows: false` it writes no workflow file, for the install action: GITHUB_TOKEN cannot push one.
 */
export function install(configPath = ".project-narrative.json", { instructionsFile, workflows = true } = {}) {
  const standard = loadConfig(configPath);
  const initFiles = [configPath, standard.preamble, standard.output].map((path) => [path, existsSync(path)]);
  init(configPath);
  const config = loadConfig(configPath);
  const result = { created: [], skipped: [], appended: [] };
  for (const [path, existed] of initFiles) result[existed ? "skipped" : "created"].push(path);
  const record = ({ status, path, paths }) => result[status].push(...(paths ?? [path]));
  const legacy = LEGACY_WORKFLOW_PATHS.filter((path) => existsSync(path));
  const layoutFollowUps = [];
  if (legacy.length && existsSync(WORKFLOW_PATH)) {
    layoutFollowUps.push(`Both ${WORKFLOW_PATH} and the three-workflow layout (${legacy.join(", ")}) are present, ` +
      "so every event is processed twice; delete one layout.");
  } else if (legacy.length) {
    layoutFollowUps.push(`Kept the three-workflow layout (${legacy.join(", ")}); it keeps working. To move to the ` +
      `single ${WORKFLOW_PATH}, follow 'Migrating from the three-workflow layout' in the README.`);
  }
  result.skipped.push(...legacy);
  for (const [path, contents] of Object.entries(SCAFFOLD)) {
    if (path === STANDARD_TEMPLATE) continue; // handled by ensureTemplateSections
    if (path === WORKFLOW_PATH && (!workflows || (legacy.length && !existsSync(path)))) continue;
    if (existsSync(path)) {
      result.skipped.push(path);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
    result.created.push(path);
  }
  const template = ensureTemplateSections();
  record(template);
  record(ensureAgentInstructions(config, instructionsFile));
  const followUps = [FOLLOW_UP_WORKFLOW_PERMISSIONS, FOLLOW_UP_LABEL, FOLLOW_UP_MERGE];
  followUps.push(...layoutFollowUps);
  if (template.followUp) followUps.push(template.followUp);
  return { ...result, followUps };
}

function usage() {
  console.log("Usage: narrative <init|install|validate|compile|check> [--config path] [--instructions-file path]");
}

function reportInstall(result) {
  for (const path of result.created) console.log(`  created  ${path}`);
  for (const path of result.appended) console.log(`  appended ${path} (existing content kept)`);
  for (const path of result.skipped) console.log(`  kept     ${path} (already present)`);
  console.log("Manual follow-ups the CLI cannot perform:");
  for (const step of result.followUps) console.log(`  - ${step}`);
}

function optionValue(argv, name) {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a path`);
  return value;
}

function main(argv) {
  const command = argv[0];
  const configPath = optionValue(argv, "--config") ?? ".project-narrative.json";
  if (command === "init") init(configPath);
  else if (command === "install") reportInstall(install(configPath, { instructionsFile: optionValue(argv, "--instructions-file") }));
  else if (command === "validate") loadFragments(loadConfig(configPath));
  else if (command === "compile") compile(configPath);
  else if (command === "check") compile(configPath, true);
  else { usage(); process.exitCode = 2; return; }
  console.log(`narrative ${command}: OK`);
}

// npm/npx expose package bins through a symlink. Compare real paths so the CLI still enters main()
// when process.argv[1] is that symlink rather than the package file's physical path.
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`narrative: ${error.message}`); process.exitCode = 1; }
}
