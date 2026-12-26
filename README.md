# Project Narrative

[![GitHub Marketplace: Narrative Decision Record](https://img.shields.io/badge/Marketplace-Narrative%20Decision%20Record-blue?logo=github)](https://github.com/marketplace/actions/narrative-decision-record)

Project Narrative maintains a reviewable decision history for a GitHub repository. It turns
explicit decision evidence from merged pull requests into proposed narrative fragments, validates
those fragments deterministically, and compiles them into `Narrative.md`.

It is deliberately not an automated changelog. The processor will not invent rationale from a
diff. A pull request must opt in with a label and provide explicit Context, Decision and
Consequences. After that PR merges, the processor opens a separate draft narrative PR so a human
can review the wording before it becomes part of the repository's accepted record.

## How it works

1. A project PR is labelled `narrative-required` and contains three narrative sections, plus an
   optional Narrative Kind.
2. The project PR is reviewed and merged normally.
3. A GitHub Actions workflow runs the external Project Narrative action.
4. The action creates one fragment under `narrative/entries/` and recompiles `Narrative.md`.
5. The action pushes `automation/narrative-pr-<number>` and opens a draft narrative PR against
   the branch the project PR merged into — the default branch or any other, such as a release or
   long-lived feature branch.
6. A human reviews and merges that draft to accept the wording into the project record.
7. When another entry reaches that branch first, a refresh workflow merges each open proposal's own
   base branch into it and recompiles `Narrative.md`, so proposals stay mergeable.

Accepted fragments stay in the target repository. `Narrative.md` is a deterministic projection and
must not be hand-edited. Slugs are durable identities; displayed entry numbers are derived. AI may
help an author draft the PR sections, but no model participates in validation, compilation,
ordering, or merging.

## Quick install

Most adopters do not need the step-by-step guide. There are three ways to install, and they produce
the same files.

### From GitHub, with no local tools

1. Copy [`examples/narrative.yml`](examples/narrative.yml) to `.github/workflows/narrative.yml` in
   your repository and commit it to the default branch. This is the only file you add by hand:
   GitHub does not let a workflow's own token create or change workflow files.
2. In the repository's **Settings**, expand **Actions** in the sidebar and choose **General**.
   Under **Workflow permissions**, select **Read and write permissions**, tick **Allow GitHub
   Actions to create and approve pull requests**, and click **Save**.

   <img src="docs/images/actions-settings-menu.png" alt="Repository settings sidebar with Actions expanded and General selected" width="240">

   <img src="docs/images/actions-workflow-permissions.png" alt="Workflow permissions with Read and write permissions selected and Allow GitHub Actions to create and approve pull requests ticked" width="640">

   If the options are greyed out, an organisation or enterprise policy controls them; ask an
   organisation owner to allow them.
3. Open **Actions → Project Narrative → Run workflow** on the default branch, with `task` left as
   `install`.
4. Review and merge the draft pull request **chore: install Project Narrative** that the run opens.
   Do not label it.

The run scaffolds everything else (configuration, preamble, compiled `Narrative.md`, the PR template
sections and the agent rules described below), checks the result with `narrative check`, creates
the `narrative-required` label, and opens the draft from `automation/narrative-install`. It never
commits to your default branch. If step 2 was skipped, the run pushes the branch, then fails naming
the setting and a link to open the pull request yourself. Running it again is safe: it updates the
same branch and pull request, and does nothing once the installation is merged.

### From a terminal

From the root of your repository, with Node.js 24 or newer:

```bash
npx --yes --package=github:jamiemitchellconsultants/Narrative narrative install
```

`narrative install` is non-destructive and scaffolds the configuration, preamble, compiled
`Narrative.md` and the workflow in one step. It also makes your PR template carry the three
narrative sections and records the narrative rules in your agent instruction file (`AGENTS.md`, else
`CLAUDE.md`, else a new `AGENTS.md`; choose another with `--instructions-file`), appending to existing
files and never overwriting them. It then prints the three manual follow-ups it cannot perform for
you: enabling workflow PR-creation permission, creating the `narrative-required` label, and merging
the scaffolded files to your default branch.

**Re-running on an existing installation:** `install` now appends the narrative block to a single PR
template that has none of the three headings, and appends a marked rules block to `AGENTS.md` or
`CLAUDE.md` unless one of them already mentions `narrative-required`. Review both appends in the
resulting diff before committing. Nothing is rewritten, and a template with only some of the headings
or several templates is reported rather than changed.

### Through a coding agent

If you drive setup through a coding agent — for example *"add jamiemitchellconsultants/narrative to
this repo"* — point it at [`INSTALL.md`](INSTALL.md), which is written for the installing agent and
makes the outcome deterministic across tools.

The step-by-step guide below explains what `narrative install` scaffolds and why, for adopters who
prefer to apply each piece by hand or need custom paths.

## New repository setup — step by step

The instructions below assume that your repository already exists on GitHub and that GitHub Actions
is enabled. Complete the steps on a branch and merge them through your normal review process.

### 1. Check action access

The workflow references the action by its major-version tag:

```yaml
uses: jamiemitchellconsultants/Narrative@v1
```

The consumer repository must be allowed to use public GitHub actions. For a private organisation,
check **Settings → Actions → General → Actions permissions** and ensure public actions are allowed.

Choose how tightly to pin:

| Reference | Receives |
|---|---|
| `@v1` | Every compatible 1.x release. Inputs, configuration, fragment format, section names and automation branch names do not change within a major version. |
| `@v1.0.0` | Exactly that release; move the pin deliberately. |
| A full commit SHA | Exactly that commit; the strongest supply-chain control. |
| `@main` | Unreleased commits as they merge. Not recommended for consumers. |

**Upgrading from `@main`:** installations created before the first release reference `@main`, which
keeps working. Replace `@main` with `@v1` in each workflow file to receive only released versions.

The scaffolded workflow uses `actions/checkout@v5`, which runs on Node.js 24. Self-hosted runners
need runner version 2.327.1 or later.

**Node.js 24.** The CLI requires Node.js 24 or newer; earlier versions are no longer tested. The
action runs on the runner's own Node.js and, when that is older than 24, first installs Node.js 24
with `actions/setup-node` for the rest of the job. A self-hosted runner without Node.js 24 therefore
needs to reach GitHub to download it, or have it in its tool cache.

### 2. Allow the workflow to create narrative pull requests

In the consumer repository, open **Settings**, expand **Actions** in the sidebar and choose
**General**:

<img src="docs/images/actions-settings-menu.png" alt="Repository settings sidebar with Actions expanded and General selected" width="240">

Scroll to **Workflow permissions**, select **Read and write permissions**, tick **Allow GitHub
Actions to create and approve pull requests**, and click **Save**:

<img src="docs/images/actions-workflow-permissions.png" alt="Workflow permissions with Read and write permissions selected and Allow GitHub Actions to create and approve pull requests ticked" width="640">

If the options are greyed out, an organisation or enterprise policy controls them; ask an
organisation owner to allow them.

This repository-level setting is required even though the workflow below declares `contents: write`
and `pull-requests: write`. If it is disabled, the processor can push its automation branch but the
GitHub API rejects creation of the draft PR with HTTP 403.

### 3. Create the trigger label

Create a label named exactly:

```text
narrative-required
```

Suggested description: `Merged PR must produce a reviewed project narrative entry`.

You can create it in **Issues → Labels**, or with GitHub CLI:

```bash
gh label create narrative-required \
  --description "Merged PR must produce a reviewed project narrative entry" \
  --color 1D76DB
```

Only merged PRs carrying this label are captured. Mechanical PRs can remain unlabelled and are
ignored.

### 4. Add the narrative configuration

Create `.project-narrative.json` at the repository root:

```json
{
  "schemaVersion": 1,
  "title": "My Project — Project Narrative",
  "fragments": "narrative/entries",
  "preamble": "narrative/preamble.md",
  "output": "Narrative.md",
  "summaryMaxCharacters": 240,
  "defaultKind": "product"
}
```

Change `title` to your project name. `defaultKind` is the kind a proposal records when its pull
request supplies no recognised `## Narrative Kind`; it is optional and defaults to `product`. Keep the standard paths initially; custom paths work, but the
push path filters in the workflow (step 7) must be changed to match them.

### 5. Add the hand-authored preamble

Create `narrative/preamble.md`:

```markdown
# My Project — Project Narrative

This document records what was asked, what was decided, why, and what followed.
Reviewed fragments are authoritative; this compiled document is their deterministic projection.
```

Create the empty fragment directory too:

```bash
mkdir -p narrative/entries
```

Git does not track an empty directory, so this directory may not appear in the repository until the
first fragment is generated. That is expected.

### 6. Generate the initial `Narrative.md`

The CLI requires Node.js 24 or newer. From the consumer repository root, run:

```bash
npx --yes --package=github:jamiemitchellconsultants/Narrative narrative init
```

This preserves existing configuration and preamble files, creates any missing standard directories,
and deterministically writes the initial `Narrative.md`. Commit that generated file, but do not
hand-edit it later.

If you prefer not to run a GitHub package through `npx`, clone this repository at a reviewed commit
and invoke its `bin/narrative.mjs` with Node:

```bash
node /path/to/Narrative/bin/narrative.mjs init
```

### 7. Add the workflow

Create `.github/workflows/narrative.yml`. This is exactly what `narrative install` writes, and it is
also published as [`examples/narrative.yml`](examples/narrative.yml):

```yaml
name: Project Narrative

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
      - uses: jamiemitchellconsultants/Narrative@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          mode: install
          required-label: narrative-required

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
        uses: jamiemitchellconsultants/Narrative@v1
        with:
          mode: check
      - name: Require narrative sections on a labelled pull request
        if: ${{ !cancelled() }}
        uses: jamiemitchellconsultants/Narrative@v1
        with:
          mode: sections
          required-label: narrative-required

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
      - uses: jamiemitchellconsultants/Narrative@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          required-label: narrative-required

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
          ref: ${{ github.event.repository.default_branch }}
          fetch-depth: 0
      - uses: jamiemitchellconsultants/Narrative@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          mode: refresh
```

One file runs the whole processor. The workflow grants no permissions itself; each job runs only for
its own event and holds only what it needs.

**`install`** runs only when you start the workflow by hand with `task: install` on the default
branch. It runs `narrative install` without writing workflow files, checks the result, creates the
label, force-updates `automation/narrative-install` and opens a draft pull request against the default
branch if none is open. It needs `issues: write` only to create the label. See
[Quick install](#from-github-with-no-local-tools).

**`validate`** runs on every pull-request event except closing. `mode: check` rejects invalid
fragments and a compiled document that no longer matches its fragments. `mode: sections` fails a
pull request that carries `narrative-required` but lacks a non-empty `## Narrative Context`,
`## Narrative Decision` or `## Narrative Consequences` section. It reads the sections with the same
parser maintenance uses after merge, so a missing section is caught while it can still be added —
maintenance reads the body only on the merge event, and labelling or editing a merged pull request
does nothing. The sections step uses no token and no network, and it runs even when the check step
fails, so both problems are reported together.

**`maintain`** runs when a pull request merges. It exits without changing anything when the pull
request does not carry the required label; otherwise it writes the fragment, recompiles, pushes
`automation/narrative-pr-<number>` and opens the draft proposal.

**`refresh`** keeps open proposals mergeable. Each proposal is cut from its own merge commit and
carries a freshly compiled `Narrative.md`. When two proposals are open against the same branch,
whichever merges second conflicts on `Narrative.md` — never on its fragment, because fragment
filenames are unique. The compiled file is a projection, so the correct resolution is always to
merge the proposal's base branch and recompile, never to hand-merge.

`refresh` runs after a narrative push, after a successful `maintain` job in the same run, and on a
manual **Run workflow** with `task: refresh`. It lists open pull requests whose head is this repository's own
`automation/narrative-pr-<number>` branch and merges each one's own base branch into it. A push
refreshes only the proposals targeting the pushed branch; maintenance and manual runs refresh every
proposal. Pushes to proposal branches are ignored. The job always checks out the default branch, so
it runs trusted files rather than a proposal's. A push to a non-default branch runs that branch's
copy of the workflow, so a branch cut before installation needs the workflow merged into it before
its pushes refresh anything. For each proposal:

| Situation | Result |
|---|---|
| The proposal already contains its base branch | Nothing |
| The base branch moved but the merged `Narrative.md` is still fresh | Nothing |
| The only conflict is the compiled output, or the merged output is stale | Merge commit that recompiles the output, pushed without force |
| Any other file conflicts | No change; the run fails naming the files, for a human to resolve |
| The merged fragments do not validate (for example a duplicate slug) | No change; the run fails with the validation error |

Every pushed commit has passed `narrative check` before it is pushed. A push made with
`GITHUB_TOKEN` may not start the validation run on the refreshed commit, or may start one that waits
for a maintainer's approval; the check inside `refresh` stands in for it either way. A push rejected because the branch
moved during the run is reported as a warning and retried on the next push to its base branch.

Running `refresh` after `maintain` in the same run closes a race where a push refresh sees no
proposals while maintenance is still creating one from an older merge commit.

### 7a. Migrating from the three-workflow layout

Earlier versions scaffolded three workflows: `maintain-narrative.yml`, `validate-narrative.yml` and
`refresh-narrative.yml`. That layout keeps working, and every action input it uses is unchanged.
`narrative install` detects it and does not add `narrative.yml` next to it, because both layouts
together would process every event twice.

To migrate, add `narrative.yml` above and delete the three older files in the same pull request.
What changes:

- Validation now runs on every pull request, not only those touching narrative files. A
  pull-request path filter cannot be used, because it would also stop maintenance for merges that
  touch no narrative file.
- The pre-merge sections check becomes part of `validate`. The three-file `validate-narrative.yml`
  that `install` scaffolded did not include one.
- Refresh after maintenance runs as a job in the same run instead of through `workflow_run`, so it no
  longer depends on the maintenance workflow's name.
- Required status checks named after the old jobs must be renamed in branch protection or rulesets.
  The new check names are `validate`, `maintain` and `refresh` under the `Project Narrative` workflow.

If you stay on the three-file layout:

**Refresh race fix:** update the refresh workflow to trigger on `workflow_run` completion of your
maintenance workflow, as `refresh-narrative.yml` in this repository does; `narrative install` never
overwrites an existing file. The completion trigger closes a race where a push refresh sees
no proposals while maintenance is still creating one from an older merge commit. Keep the workflow
name in `workflow_run.workflows` aligned with your maintenance workflow name. The refresh checks out
only the default branch and reads no artifacts or code from the completed run. Existing push-only
workflows remain compatible, but do not receive the race fix until updated.

**Proposals follow the source PR's base branch.** Earlier versions always opened the proposal against
the default branch, even when the labelled PR merged elsewhere, so the proposal's diff carried that
branch's unrelated history. The proposal now targets the branch the PR merged into, and its entry
reaches the default branch when that branch does. Nothing changes for PRs that merge to the default
branch. To keep proposals on other branches refreshed by push, update the refresh workflow as in
this repository's `refresh-narrative.yml`: it triggers on pushes to any branch except
`automation/narrative-pr-*`, and the older default-branch-only condition never refreshes a proposal
on another branch (maintenance completion and manual runs still do, once the action is updated).

### 8. Add the PR-authoring template

Create or extend `.github/pull_request_template.md`:

```markdown
## Change

Describe the repository change.

## Narrative classification

- Apply `narrative-required` when this PR makes a meaningful product, architecture, governance,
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
```

The three required heading names are an interface consumed by the processor and must remain exact. A
labelled PR missing any of them fails visibly instead of receiving invented rationale. `## Narrative
Kind` is optional; see [Narrative Kind](#narrative-kind).

`narrative install` handles this step: it creates the template when you have none, and appends the
classification, the optional Kind and the three sections to a single existing template that lacks
all three. It leaves a
template with only some of the headings, or a set of several templates, unchanged and tells you which
headings to add where.

### 8a. Tell your coding agents the rules

A template is not enough on its own: an agent that opens a pull request with its own body replaces
the template wholesale and never sees it. `narrative install` therefore appends a block between
`<!-- project-narrative:begin -->` and `<!-- project-narrative:end -->` to your canonical agent
instruction file — `AGENTS.md`, else `CLAUDE.md`, else a new `AGENTS.md`, or the file you name with
`--instructions-file`. The block states the label-plus-sections rule, that capture happens on merge
only and cannot be repaired afterwards, and that `Narrative.md` is never hand-edited. It is skipped
when either file already holds the markers or mentions `narrative-required`.

### 9. Optionally protect the accepted record

Add these paths to `.github/CODEOWNERS` if narrative changes require specific human approval:

```text
/Narrative.md              @your-owner-or-team
/narrative/                @your-owner-or-team
/.project-narrative.json  @your-owner-or-team
```

Combine this with branch protection or repository rulesets if explicit review is mandatory. The
processor always opens its proposal as a draft; repository governance decides who may accept it.

### 10. Commit and merge the installation

Your installation PR should contain at least:

```text
.github/
├── pull_request_template.md
└── workflows/
    └── narrative.yml
.project-narrative.json
AGENTS.md            (or CLAUDE.md — the narrative rules block)
Narrative.md
narrative/
└── preamble.md
```

Merge this installation PR before attempting the first decision capture, because workflows only run
from files already present on the default branch.

## Run the first end-to-end test

### 1. Create a small decision-bearing change

Create a normal project branch and make a small, reversible policy or feature decision. Avoid using
a purely mechanical edit: the test should contain a real decision that can be described honestly.

### 2. Open the project PR

Complete `Narrative Context`, `Narrative Decision`, and `Narrative Consequences` in the PR body, and
optionally `Narrative Kind`. Keep the one-line decision clear: it becomes the generated index summary, bounded by
`summaryMaxCharacters` without cutting a sentence or word in half.

### 3. Apply `narrative-required`

Apply the label before merging. The processor reads labels from the merged PR event.

### 4. Review and merge the project PR

Review it as normal. Its merge accepts the project decision. It does not yet accept the wording of
the narrative record.

### 5. Observe the maintenance run

Open **Actions → Project Narrative** and select the run for the merged pull request. A successful
`maintain` job should:

- create `narrative/entries/<YYYYMMDD>-<title-slug>.md`;
- regenerate `Narrative.md`;
- push `automation/narrative-pr-<source-pr-number>`; and
- open `docs: propose narrative for PR #<source-pr-number>` as a draft PR against the branch the
  project PR merged into.

The fragment records the source PR URL and merge commit as evidence. It records the underlying
decision as `accepted` because that decision was already accepted by merging the labelled project
PR. Merging the narrative PR accepts the wording of the record.

### 6. Review the generated narrative PR

Confirm that:

- Context accurately describes why a decision was needed.
- Decision states what was chosen and preserves material rejected alternatives.
- Consequences describe costs, effects, and deliberately open questions.
- Evidence identifies the correct source PR and merge commit.
- The kind fits the decision. The draft PR's description says whether it came from the PR's
  Narrative Kind or from `defaultKind`.
- The index summary is concise and complete.
- `Narrative.md` contains the same entry as the fragment.
- The validation workflow passes.

Edit the fragment on the automation branch if wording needs correction, then rerun the compiler and
commit both the fragment and `Narrative.md`.

### 7. Merge the narrative PR

After review, mark the draft ready if your rules require it and merge it. The repository now owns its
first accepted narrative entry. Future labelled decisions follow the same two-PR cycle.

## Choosing what deserves an entry

Apply `narrative-required` when a PR makes or changes a meaningful:

- product or domain decision;
- architecture or integration decision;
- governance or development-process decision;
- operational policy;
- correction to an earlier recorded decision; or
- experiment whose outcome should affect later work.

Usually omit it for formatting, dependency refreshes with no policy choice, generated-file refreshes,
typo fixes, and mechanical refactors that preserve intent. The objective is a replayable decision
history, not a second commit log.

## Narrative Kind

Every entry has a kind, shown in the index. A pull request may name it in an optional
`## Narrative Kind` section; without one, the proposal uses `defaultKind` from
`.project-narrative.json` (`product` unless configured). The kind is never inferred from the PR's
other content.

| Kind | Use for |
|---|---|
| `product` | a product or domain decision |
| `architecture` | an architecture or integration decision |
| `governance` | a governance or development-process decision |
| `operational` | an operational policy or practice |
| `correction` | a correction to an earlier recorded decision or shipped behaviour |
| `experiment` | an experiment whose outcome should remain in project memory |

Classify by what the decision is about, not by which files changed. When several fit, pick the main
one; the reviewer of the generated proposal can change it.

Formatting is forgiven and vocabulary is not. Case, Markdown emphasis or code, a list marker, HTML
comments, and any explanation after the first word are ignored (`**Architecture** — a new queue
boundary` reads as `architecture`); in a checklist only the ticked box counts. The first word must
be one of the six kinds. An empty section, or a checklist with nothing ticked, counts as not
supplied.

An unrecognised Kind on a labelled PR fails the `validate` job's sections step before merge, while
it can still be fixed. If such a PR is merged anyway, maintenance does not fail. It proposes the
entry with `defaultKind`, logs a warning, and notes the fallback on the draft PR.

**Compatibility.** Consumers need no change. A pull request without the section, a template
without it, and a configuration without `defaultKind` all keep producing `kind: product`, as
before. To adopt the section, add it to your template. `narrative install` does not modify a
template that already has the three required headings.

## Fragment format

Generated fragments use constrained front matter and three ordered sections:

```markdown
---
date: 2026-07-21
slug: choose-a-managed-queue
title: "Choose a managed queue"
summary: "Use a managed queue for delivery buffering."
kind: architecture
status: accepted
sequence: 2026-07-21T09:30:00Z
evidence: "https://github.com/example/project/pull/42; merge commit abc123"
---

## Context

Why a decision was required.

## Decision

What was chosen and the material alternatives.

## Consequences

What follows, including trade-offs and open questions.
```

`date` has day precision and is what readers see. `sequence` is optional, never rendered, and
exists only to order fragments that tie on `date` — routine when several PRs land in one session.
The action populates it automatically from the PR's merge timestamp; a hand-authored fragment can
omit it, and same-day fragments without one fall back to filename order as before.

Supported kinds are `architecture`, `product`, `governance`, `operational`, `correction`, and
`experiment` (see [Narrative Kind](#narrative-kind)). Supported statuses are `proposed`, `accepted`, and `superseded`.

## CLI reference

The CLI requires Node.js 24 or newer and has no runtime dependencies:

```bash
# Create missing standard files and compile the initial document
node bin/narrative.mjs init

# Scaffold everything init does, plus the workflow, PR template sections and agent rules
# (creates or appends only; never overwrites)
node bin/narrative.mjs install

# Record the agent rules in a specific instruction file instead of AGENTS.md / CLAUDE.md
node bin/narrative.mjs install --instructions-file docs/AGENT_RULES.md

# Validate every fragment
node bin/narrative.mjs validate

# Regenerate Narrative.md
node bin/narrative.mjs compile

# Fail if fragments are invalid or Narrative.md is stale
node bin/narrative.mjs check

# Use a non-default configuration file
node bin/narrative.mjs check --config path/to/project-narrative.json
```

When invoking the public repository without a local clone, use (add `#v1.0.0` after the repository
name to run a specific release):

```bash
npx --yes --package=github:jamiemitchellconsultants/Narrative narrative check
```

## Action reference

`uses: jamiemitchellconsultants/Narrative@v1`

The action is listed on the GitHub Marketplace as
[Narrative Decision Record](https://github.com/marketplace/actions/narrative-decision-record). The
Marketplace requires a name unlike any existing account, and the `Project-Narrative` organisation
already exists. Workflows still reference the action by repository, and the scaffolded workflow
still appears as **Project Narrative** in the Actions tab.

| Input | Default | Purpose |
|---|---|---|
| `mode` | `maintain` | Which job to run; see below. |
| `github-token` | — | `secrets.GITHUB_TOKEN`. Needed by `maintain`, `refresh` and `install`; `check` and `sections` use no token. |
| `config` | `.project-narrative.json` | Path to the configuration file. |
| `required-label` | `narrative-required` | The opt-in label. `maintain` captures only merged PRs carrying it, `sections` checks only PRs carrying it, and `install` creates it. Empty means every PR. |
| `instructions-file` | empty | `install` only: the agent instruction file for the narrative rules. Empty means `AGENTS.md`, else `CLAUDE.md`, else a new `AGENTS.md`. |

| Mode | Runs on | Does | Permissions |
|---|---|---|---|
| `check` | Pull requests | Validates fragments and fails if the compiled output is stale. Local and network-free. | `contents: read` |
| `sections` | Pull requests | Fails a labelled PR whose body lacks a non-empty narrative section. Reads the event only. | none |
| `maintain` | Merged pull requests | Writes the fragment and opens the draft proposal on `automation/narrative-pr-<number>`. | `contents: write`, `pull-requests: write` |
| `refresh` | Pushes, manual runs, after `maintain` | Merges each open proposal's base branch into it and recompiles. Never force-pushes. | `contents: write`, `pull-requests: read` |
| `install` | Manual run on the default branch | Proposes the remaining installation files on `automation/narrative-install` and creates the label. | `contents: write`, `pull-requests: write`, `issues: write` |

The scaffolded [`examples/narrative.yml`](examples/narrative.yml) wires every mode to its event.

## Troubleshooting

### The automation branch exists, but no draft PR was opened

The workflow log usually contains:

```text
GitHub Actions is not permitted to create or approve pull requests.
```

Enable **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and
approve pull requests**, then rerun the failed workflow. When the `install` job fails this way, its
error also links to a page where you can open the onboarding pull request from
`automation/narrative-install` yourself.

### The maintenance workflow succeeded but did nothing

Check that the source PR:

- was merged rather than merely closed;
- carried `narrative-required` at merge time; and
- used the configured label spelling exactly.

The job deliberately exits successfully for non-qualifying PRs.

### A labelled PR makes the workflow fail before pushing

Confirm its body contains non-empty `## Narrative Context`, `## Narrative Decision`, and
`## Narrative Consequences` sections. Heading names and levels must be exact. The `validate` job's
sections step reports the same problem before merge; if it did not run, check that your workflow
includes it (the three-file layout's `validate-narrative.yml` scaffolded by earlier versions did
not).

### The sections step rejects the Narrative Kind

The first word of `## Narrative Kind` must be one of `product`, `architecture`, `governance`,
`operational`, `correction`, or `experiment`, and a checklist may have only one ticked box. Fix the
value, or empty the section to use `defaultKind`. The error does not repeat the PR's text, because
PR bodies are untrusted input.

### Validation reports that `Narrative.md` is stale

Edit the fragment, not `Narrative.md`, then run:

```bash
node /path/to/Narrative/bin/narrative.mjs compile
```

Commit the edited fragment and regenerated document together.

### GitHub cannot resolve `jamiemitchellconsultants/Narrative@v1`

Check consumer action permissions and verify that the referenced branch, tag, or SHA exists. A
public consumer cannot use an action stored only in an inaccessible private repository.

### A rerun says the automation branch already exists

Normal reruns use a fresh Actions checkout and force-update the same
`automation/narrative-pr-<number>` remote branch. If someone manually created a conflicting local
branch in a custom runner, remove or rename that local branch before retrying.

### A narrative proposal PR has a merge conflict on `Narrative.md`

Another entry merged first. The refresh workflow repairs this after the next narrative push or
successful maintenance. Use the workflow's **Run workflow** button with `task: refresh` to repair an
existing proposal without waiting for another merge. To resolve it by hand, merge the proposal's base
branch into the proposal branch, take either side of `Narrative.md`, run `narrative compile` and
`narrative check`, and commit. Never reconcile the conflict markers.

If the refresh run fails naming other files, someone edited the proposal branch beyond its
fragment; resolve those files by hand, then recompile as above.

### The generated narrative PR has no checks, or its checks wait for approval

Proposal and onboarding pull requests are opened by `github-actions[bot]` with the repository's own
`GITHUB_TOKEN`. Depending on the repository's settings and history, GitHub either runs their checks,
holds them until a maintainer chooses **Approve and run** on the pull request (common in a new
repository, where the bot counts as a first-time contributor), or does not start them. A later push
to the automation branch by a person also starts the checks. Every proposal and onboarding branch has
already passed `narrative check` before it was pushed. Regardless, review the fragment and compiled
diff before merging and retain branch protection appropriate to your repository.

## Security and governance notes

- The maintenance job needs `contents: write` to push its automation branch and
  `pull-requests: write` to open the proposal.
- The workflow grants no permissions at the top level; each job declares its own.
- The validation job needs only `contents: read`. Its sections step needs no token and makes no
  network request: it reads the pull-request body from the event payload as data.
- The refresh job needs `contents: write` to push merge commits to proposal branches and
  `pull-requests: read` to list open proposals. It never force-pushes and touches only this
  repository's own `automation/narrative-pr-<number>` branches.
- The install job needs `contents: write` to push `automation/narrative-install`,
  `pull-requests: write` to open the onboarding draft and `issues: write` to create the label. It runs
  only from a manual run on the default branch and never pushes to the default branch.
- No PAT, GitHub App secret, model credential, or external API key is required.
- The action treats PR prose as data and does not execute it as shell input.
- Compilation is local, model-free, network-free, and deterministic.
- Human review remains the authority for accepting narrative wording.
