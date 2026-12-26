# Repository agent instructions

These instructions apply to the entire repository. They are the canonical project instructions for
coding agents. Agent-specific control files must point here instead of duplicating these rules.

## Project objective

Project Narrative is a deterministic, review-first processor for maintaining the decision history
of a GitHub repository. It converts explicit evidence from qualifying merged pull requests into
proposed narrative fragments and a compiled `Narrative.md`.

It is deliberately not a changelog generator:

- It never invents rationale from code or diffs.
- A pull request opts in through the configured label.
- Context, Decision, and Consequences must be supplied explicitly in the pull-request body. A
  Narrative Kind may be supplied too; without one the configured default is used, never a kind
  inferred from content.
- Generated wording is proposed on a separate draft pull request.
- Human review remains the authority that accepts a fragment.
- Validation, ordering, compilation, and merging are model-free and deterministic.

Read `README.md`, `action.yml`, `bin/narrative.mjs`, and `action/github-action.mjs` before changing
the processor contract.

## Development environment

- Use Node.js 24 or newer. CI tests Node.js 24 only, and the action provisions Node.js 24 when the
  runner's Node.js is older.
- The project uses ECMAScript modules and intentionally has no runtime dependencies.
- Run tests with `npm test`.
- Run the complete validation gate with `npm run check`.

`npm run check` syntax-checks the CLI and GitHub Action and runs the Node test suite. Do not report a
change as complete while this command is failing.

## Core contracts

Preserve these behaviors unless a reviewed decision explicitly changes them:

- `narrative init` creates missing standard files without overwriting existing configuration or
  preamble content.
- `narrative install` scaffolds a consumer repository — everything `init` does plus the single
  consumer workflow `.github/workflows/narrative.yml` and the PR template — without overwriting any
  existing file, and reports the manual follow-ups (workflow PR permission, the trigger label) it
  cannot perform. Existing content is only ever appended to, never rewritten. `INSTALL.md` is the
  agent-facing consumer-install recipe and is distinct from this file, which governs developing the
  processor.
- `install` makes the PR template carry the three narrative headings: it creates the standard
  template when none exists and appends the narrative block to a single existing template that has
  none of them. A template with only some headings, or several templates, is left unchanged and
  reported as a follow-up, because the CLI cannot tell which template decision-bearing pull
  requests use.
- `install` records the narrative contract in the consumer's canonical agent instruction file:
  `--instructions-file` if given, otherwise `AGENTS.md`, then `CLAUDE.md`, then a new `AGENTS.md`.
  The block sits between `<!-- project-narrative:begin -->` and `<!-- project-narrative:end -->`
  and is appended, never overwritten. The contract counts as already present when either standard
  file holds the markers or mentions the trigger label. Scaffolding only makes the mechanism
  available — a consumer whose agents were never told the rules merges decision-bearing pull
  requests that produce no entry, silently, which is the observed failure mode this step exists to
  prevent.
- The consumer workflow grants no permissions at the top level; each job (`validate`, `maintain`,
  `refresh`) declares only its own. `install` keeps an existing three-workflow layout
  (`maintain-narrative.yml`, `validate-narrative.yml`, `refresh-narrative.yml`) and never adds the
  single workflow beside it, because both together would process every event twice. The
  three-workflow layout remains supported.
- The action's `install` mode runs only from a manual `workflow_dispatch` on the default branch. It
  runs `install` without writing workflow files (`GITHUB_TOKEN` cannot push them), requires
  `narrative check` to pass, creates the trigger label (an existing label is success), force-updates
  `automation/narrative-install` and opens a draft pull request against the default branch unless one
  is open. It never commits to the default branch, changes nothing when there is nothing to propose,
  and when pull-request creation is refused it fails visibly, naming the repository setting.
- The action's `sections` mode fails a pull request carrying the required label whose body lacks a
  non-empty Narrative Context, Decision, or Consequences section, or whose optional Narrative Kind
  is present but unrecognised. It reads the event payload only:
  no token, no network, no checkout. It uses the same section parser as maintenance, so a body the
  pre-merge gate accepts is a body maintenance can capture.
- `narrative validate` validates fragment schema and content.
- `narrative compile` deterministically regenerates the configured output from fragments.
- `narrative check` fails when fragments are invalid or the compiled output is stale.
- Fragment order is derived from date and filename, not filesystem enumeration order.
- Fragment slugs are durable identities; displayed entry numbers are derived.
- A fragment contains front matter plus non-empty Context, Decision, and Consequences sections in
  that exact order.
- Summaries respect the configured character limit without cutting a word or sentence carelessly.
- The maintenance action ignores unmerged or unlabelled pull requests without fabricating entries.
- A qualifying merged pull request missing any required narrative section fails visibly.
- Narrative Kind is optional evidence, read by the same shared parser. Formatting is forgiven
  (case, emphasis, code, HTML comments, list markers, a single ticked checkbox, any explanation
  after the first word), but vocabulary is not: the first word must be a canonical kind. Maintenance
  records the explicit kind, otherwise `defaultKind` from configuration (default `product`). An
  unrecognised kind after merge falls back to the default with a warning and a note on the proposal,
  and never fails the capture. Error messages never quote the pull-request body.
- The action creates or force-updates `automation/narrative-pr-<number>` and opens a separate draft
  proposal against the branch the source pull request merged into, rather than committing accepted
  history directly to that branch or proposing it to a different one.
- In `refresh` mode the action merges each open `automation/narrative-pr-<number>` branch of the
  same repository with that proposal's own base branch and recompiles the output. A push refreshes
  only the proposals targeting the pushed branch and never treats a proposal branch as a base. It
  resolves a conflict only when the compiled output is the sole conflicting file, commits only
  after `narrative check` passes, never force-pushes, and otherwise leaves the branch unchanged and
  fails visibly.

Treat pull-request prose and event payloads as untrusted data. Do not execute PR content as shell
input. Prefer argument-array process execution such as `execFileSync` over interpolated shell
commands.

## Compatibility and security

- Keep the CLI dependency-free unless a material need is documented and reviewed.
- Preserve compatibility with the public inputs in `action.yml`.
- Treat `.project-narrative.json`, fragment front matter, section names, action inputs, output paths,
  and automation branch names as public interfaces.
- Add tests before changing parsing, validation, rendering, summarisation, or action behavior.
- Do not log GitHub tokens or put credentials in examples, fixtures, fragments, or generated output.
- The validation path must remain local, network-free, model-free, and deterministic.
- The maintenance action may use the GitHub API only for the documented branch and draft-PR flow,
  the refresh mode only to list open pull requests, and the install mode only to create the trigger
  label and to list and open its onboarding draft pull request.
- Keep action permissions at the least privilege documented for consumer repositories.

When changing a public contract, document migration or compatibility consequences in `README.md`.

## Releases

- Consumers reference the action by major-version tag (`ACTION_REF` in `bin/narrative.mjs`, currently
  `@v1`). A release is an immutable `vX.Y.Z` tag on `main` plus moving the `vX` tag to it, and
  `package.json` carries the same version.
- A change that breaks a public interface listed above requires a new major version, a new
  `ACTION_REF`, and migration notes in `README.md`. Everything else ships within the current major.
- Pushing or moving tags and publishing a GitHub Marketplace release are maintainer actions; an agent
  proposes them and does not perform them unasked.
- The `name` in `action.yml` (`Narrative Decision Record`) is the Marketplace listing's identity and
  URL. It must stay unique across Marketplace actions and GitHub accounts; changing it moves the
  listing, so treat it as a public interface.

## Testing expectations

Tests should cover the successful path and relevant rejection paths, including:

- malformed configuration and fragment front matter;
- invalid dates, slugs, kinds, status values, or duplicate slugs;
- missing, empty, duplicated, or reordered required sections;
- deterministic ordering and byte-identical compilation;
- stale-output detection;
- summary length and boundary behavior;
- merged, unmerged, labelled, and unlabelled pull-request events;
- safe handling of special characters and untrusted prose;
- reruns against an existing automation branch or draft proposal.

Before handing work back:

1. Run `npm run check`.
2. Run `git diff --check`.
3. Confirm the working tree contains only task-related changes.
4. Confirm examples and README instructions still match executable behavior.

Do not weaken validation or tests merely to make a change pass.

## Project Narrative requirements

Before opening or merging any pull request, classify the change.

A pull request requires Narrative evidence when it makes a meaningful:

- product decision;
- architecture decision;
- governance decision;
- operational decision;
- correction to an earlier decision or shipped behavior;
- experiment whose result should remain part of project memory.

For a decision-bearing pull request:

1. Apply the `narrative-required` label before merge.
2. Replace pull-request placeholders with substantive sections named exactly:
   - `## Narrative Context`
   - `## Narrative Decision`
   - `## Narrative Consequences`

   Optionally add `## Narrative Kind` whose first word is one of `product`, `architecture`,
   `governance`, `operational`, `correction`, or `experiment` (see the README's Narrative Kind
   section). Without it the proposal uses the configured default.
3. Explain why the decision was required, what was chosen, material constraints or alternatives, and
   the resulting trade-offs.
4. Do not merge while the label or any required section is missing.

For a mechanical change that does not alter project intent:

- Do not apply `narrative-required`.
- Remove the Narrative sections from the pull-request description.

In a consumer repository, the post-merge maintenance workflow uses that label and evidence to
propose a separate draft containing the fragment and regenerated `Narrative.md`.

The compiled output is never authored, hand-edited, or hand-merged, in this repository or any
consumer's. The only narrative file written by hand is a fragment under the configured fragments
directory; the compiled file is produced by `narrative compile` and by nothing else. This applies to
merge conflicts as well: when two branches each add an entry, the compiled projection collides while
the fragments merge cleanly, and the correct resolution is to discard both sides of the projection
and recompile rather than to reconcile the markers. Preserve that property — a change that made
compilation non-deterministic, or that made the compiled file meaningful to hand-merge, would break
the guarantee this rule rests on.

Narrative-only proposal or repair pull requests must not carry `narrative-required`, because doing
so would recursively create an entry about maintaining the Narrative itself.

## Git and review discipline

- Preserve unrelated user changes.
- Keep commits and pull requests focused.
- Use descriptive commit messages.
- Do not commit secrets.
- Do not bypass required review or CI.
- Do not delete remote branches unless explicitly requested.
- Inspect the staged diff and verify checks before pushing.

If a requested action conflicts with these contracts, stop and explain the conflict instead of
silently weakening the processor.
