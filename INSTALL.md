# Installing Project Narrative (agent instructions)

This file is written for a **coding agent installing Project Narrative into a consumer repository**
on a user's behalf — the typical trigger is a user saying *"add jamiemitchellconsultants/narrative to
this repo."* It is deliberately distinct from `AGENTS.md`, which governs developing this processor
itself. Follow the steps here in order and do not improvise the processor contract.

Project Narrative is a deterministic, review-first decision-history processor. It never invents
rationale from code or diffs. Your job is to scaffold the integration, not to author narrative
content.

## What one command does

From the root of the consumer repository, with Node.js 20 or newer:

```bash
npx --yes --package=github:jamiemitchellconsultants/Narrative narrative install
```

`narrative install` is non-destructive — it never overwrites an existing file, and where it touches
an existing file it only appends — and it deterministically scaffolds:

- `.project-narrative.json` — configuration (only if missing)
- `narrative/preamble.md` — hand-authored preamble (only if missing)
- `Narrative.md` — the compiled projection (do not hand-edit afterwards)
- `.github/workflows/narrative.yml` — one workflow with three jobs: `validate` (deterministic PR
  validation, plus the narrative sections on labelled PRs), `maintain` (post-merge capture on
  labelled, merged PRs) and `refresh` (recompiles open proposals after their base branch moves and
  after maintenance, with a manual run for existing conflicts in `Narrative.md`)

If the repository already has the older three-workflow layout (`maintain-narrative.yml`,
`validate-narrative.yml`, `refresh-narrative.yml`), the command keeps it, does not add
`narrative.yml`, and prints a follow-up. Relay it; do not migrate the workflows unless the user asks,
and never leave both layouts in place — every event would be processed twice.
- the pull-request template's three narrative sections — see below
- the narrative contract in the repository's agent instruction file — see below

The command prints each path as `created`, `appended` or `kept`, followed by the manual follow-ups
below. Relay those follow-ups to the user verbatim — they are the only steps the CLI cannot perform.

### The pull-request template

- No template anywhere: it creates `.github/pull_request_template.md`.
- One template (in `.github/`, the root or `docs/`) with none of the three headings: it appends
  the narrative classification, an optional `## Narrative Kind` and the headings
  `## Narrative Context`, `## Narrative Decision`, `## Narrative Consequences`, leaving the
  existing content untouched.
- One template that already has all three headings: it keeps it, with or without
  `## Narrative Kind`. The Kind section is optional, so its absence needs no follow-up.
- One template with only some of the headings, or several templates (a `PULL_REQUEST_TEMPLATE/`
  directory or more than one location): it changes nothing and prints a follow-up. Surface it — the
  user decides which template gains the missing headings, or labelled PRs will fail visibly. Do not
  edit their templates on a guess.

## Manual follow-ups you must surface (the CLI cannot do these)

These require repository-admin actions through the GitHub UI or API; the scaffolding cannot perform
them and must not be reported as done:

1. **Enable workflow PR creation.** Settings → Actions → General → Workflow permissions: select
   **Read and write permissions** and enable **Allow GitHub Actions to create and approve pull
   requests**. Without this the maintenance run pushes its branch but the draft-PR call returns
   HTTP 403.
2. **Create the trigger label** named exactly `narrative-required`. Only merged PRs carrying it are
   captured; mechanical PRs stay unlabelled and are ignored.
3. **Commit and merge the scaffolded files to the default branch** before the first decision
   capture. Workflows only run from files already present on the default branch.

## Record the contract in the consumer's agent instructions (do not skip)

Scaffolding makes the mechanism *available*. Nothing in it makes an agent working in this repository
months from now aware that it exists — and an agent that does not know the rules will merge
decision-bearing pull requests that produce no entry, silently.

This is the most common way an installation decays, and it is not hypothetical: a repository
installed this way lost entries on four consecutive pull requests. Its template documented the label
rule the whole time. The agent never read it, because creating a pull request with a supplied body
replaces the template wholesale.

`narrative install` records the contract for you. It writes a marked block —
`<!-- project-narrative:begin -->` to `<!-- project-narrative:end -->` — to the repository's canonical
agent instruction file: `AGENTS.md` if it exists, otherwise `CLAUDE.md`, otherwise a new `AGENTS.md`.
It appends to an existing file and never overwrites it. If this repository treats a different file
as authoritative, pass it explicitly:

```bash
npx --yes --package=github:jamiemitchellconsultants/Narrative narrative install --instructions-file CLAUDE.md
```

The block states that `Narrative.md` is generated and never hand-edited, the label-plus-three-headings
rule, that the maintenance workflow fires on merge only and that neither omission is repairable after
merge, that a supplied PR body replaces the template, that narrative-only PRs carry no label, and that
a reversal is a new `correction` entry rather than a rewrite.

If the output reports the instruction file as `kept`, it already held the markers or mentioned
`narrative-required` — typically from an earlier install. Read that existing section and tell the user
about any of the rules above it does not cover; do not rewrite it yourself.

If the repository has no pointer files for the other tier-one agents, offer to add them:
`.github/copilot-instructions.md`, `GEMINI.md`, `.cursor/rules/` (`alwaysApply: true`),
`.windsurf/rules/` (`trigger: always_on`), `.clinerules/`, and whichever of `CLAUDE.md` or
`AGENTS.md` is not the canonical one. Pointers reference the canonical file and restate none of its
rules — a stale copy is worse than no copy, because an agent cannot tell which is current. Do not
cite a location the repository does not contain.

This step is scaffolding, not a decision. It belongs in the same unlabelled installation pull
request.

## Verification

After scaffolding, run the deterministic gate to confirm a valid initial state:

```bash
npx --yes --package=github:jamiemitchellconsultants/Narrative narrative check
```

A zero exit code means fragments are valid and `Narrative.md` is not stale. Report the result
honestly; do not weaken validation to make it pass.

## What you must NOT do

- Do not hand-edit `Narrative.md`; it is a projection of the fragments under `narrative/entries/`.
  To change wording, edit the fragment and run `narrative compile`.
- Do not add the `narrative-required` label to the installation PR itself. Installing the processor
  is a mechanical change; labelling it would recursively create an entry about the tooling.
- Do not invent Context, Decision, or Consequences content. Those are authored by a human in the PR
  body; the processor only captures explicit evidence. `## Narrative Kind` is optional; when it is
  left out, the proposal uses the configured `defaultKind` and its reviewer can change it.
- Do not change the narrative section heading names or the label spelling — they are public
  interfaces.

## If the user has no terminal

A user who cannot run Node or `npx` can install from GitHub instead: commit
`examples/narrative.yml` from this repository as `.github/workflows/narrative.yml`, then start
**Actions → Project Narrative → Run workflow** with `task: install`. The run opens a draft
onboarding pull request with the same files `narrative install` produces, apart from the workflow.
The README's Quick install section has the steps. When you have a terminal, prefer `narrative
install`: it writes the workflow too, so the whole installation lands in one pull request.

## Pinning

The scaffolded workflow references `jamiemitchellconsultants/Narrative@v1`, which moves only to
compatible 1.x releases. For stricter supply-chain control, offer to replace `@v1` with an exact
release tag such as `@v1.0.0` or a full commit SHA in `.github/workflows/narrative.yml`. If the
repository has the older three-file layout pinned to `@main`, offer to change those references to
`@v1`.
