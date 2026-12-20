import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createFragment, loadConfig, compile, summariseDecision, slugify, pullRequestSection, narrativeKind } from "../bin/narrative.mjs";

const token = process.env.INPUT_GITHUB_TOKEN;
const configPath = process.env.INPUT_CONFIG || ".project-narrative.json";
const requiredLabel = process.env.INPUT_REQUIRED_LABEL ?? "narrative-required";
const eventPath = process.env.GITHUB_EVENT_PATH;
const repository = process.env.GITHUB_REPOSITORY;
const apiUrl = process.env.GITHUB_API_URL || "https://api.github.com";

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

async function request(path, options = {}) {
  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", ...options.headers },
  });
  if (!response.ok) fail(`GitHub API ${response.status}: ${await response.text()}`);
  return response.status === 204 ? undefined : response.json();
}

if (!token || !eventPath || !repository) fail("github-token, GITHUB_EVENT_PATH and GITHUB_REPOSITORY are required");
const event = JSON.parse(readFileSync(eventPath, "utf8"));
const pr = event.pull_request;
if (!pr?.merged) {
  console.log("Pull request was not merged; no narrative proposal required.");
  process.exit(0);
}
if (requiredLabel && !pr.labels.some((label) => label.name === requiredLabel)) {
  console.log(`Merged PR does not carry '${requiredLabel}'; no narrative proposal required.`);
  process.exit(0);
}

const body = pr.body || "";
const context = pullRequestSection(body, "Narrative Context");
const decision = pullRequestSection(body, "Narrative Decision");
const consequences = pullRequestSection(body, "Narrative Consequences");
if (!context || !decision || !consequences) {
  fail("A narrative-required PR must contain Narrative Context, Narrative Decision and Narrative Consequences headings");
}

const config = loadConfig(configPath);
// Kind is optional evidence. The sections gate rejects an unrecognised value before merge; here,
// after merge, the capture must not be lost over a classification, so it falls back to the
// configured default and says so on the proposal, where a reviewer can correct it.
const supplied = narrativeKind(body);
const kind = supplied.kind ?? config.defaultKind;
let kindNote = `Kind \`${kind}\` was taken from the pull request's Narrative Kind.`;
if (!supplied.kind) {
  const reason = supplied.error ? "had an unrecognised Narrative Kind" : "supplied no Narrative Kind";
  kindNote = `The pull request ${reason}, so this proposal uses the configured default kind \`${kind}\`. ` +
    "Change `kind:` in the fragment and run `narrative compile` if another kind fits better.";
  if (supplied.error) console.log(`::warning::${supplied.error} Proposing the configured default kind '${kind}' instead.`);
}
const mergedAt = new Date(pr.merged_at).toISOString();
const date = mergedAt.slice(0, 10);
const slug = slugify(pr.title) || `pull-request-${pr.number}`;
const summary = summariseDecision(decision, config.summaryMaxCharacters);
createFragment(config, {
  date,
  slug,
  title: pr.title,
  summary,
  kind,
  context,
  decision,
  consequences,
  evidence: `${pr.html_url}; merge commit ${pr.merge_commit_sha}`,
  status: "accepted",
  // Orders same-day entries by true merge order. `date` alone cannot: two PRs merged hours apart
  // on the same calendar day would otherwise tie and fall back to alphabetic filename order.
  sequence: mergedAt,
});
compile(configPath);

const branch = `automation/narrative-pr-${pr.number}`;
execFileSync("git", ["config", "user.name", "github-actions[bot]"]);
execFileSync("git", ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
execFileSync("git", ["switch", "-c", branch]);
execFileSync("git", ["add", config.fragments, config.output]);
execFileSync("git", ["commit", "-m", `docs: propose narrative for PR #${pr.number}`]);
execFileSync("git", ["push", "--force", "origin", branch], { stdio: "inherit" });

const [owner, repo] = repository.split("/");
// Propose against the branch the decision merged into. The proposal is cut from that merge commit,
// so any other base would carry that branch's unrelated history into the review diff.
const base = pr.base?.ref || event.repository.default_branch;
const existing = await request(`/repos/${owner}/${repo}/pulls?state=open&head=${owner}:${encodeURIComponent(branch)}`);
if (!existing.length) {
  await request(`/repos/${owner}/${repo}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: `docs: propose narrative for PR #${pr.number}`,
      head: branch,
      base,
      body: `Generated from the evidence and explicit narrative sections in #${pr.number}. Review the fragment as an interpretation before merging.\n\n${kindNote}`,
      draft: true,
    }),
  });
}
console.log(`Created reviewed narrative proposal on ${branch} targeting ${base}`);
