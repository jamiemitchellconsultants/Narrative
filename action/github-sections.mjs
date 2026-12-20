import { readFileSync } from "node:fs";
import { missingNarrativeSections } from "../bin/narrative.mjs";

// Pre-merge mirror of the maintenance gate. Maintenance reads the three sections only on the merge
// event and cannot be repaired afterwards, so a labelled pull request missing one must fail review
// instead. Reads only the event payload: no token, no network, no repository checkout. The body is
// untrusted prose: it is matched as data and never echoed or executed.
const requiredLabel = process.env.INPUT_REQUIRED_LABEL ?? "narrative-required";
const eventPath = process.env.GITHUB_EVENT_PATH;

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

if (!eventPath) fail("GITHUB_EVENT_PATH is required");
const pr = JSON.parse(readFileSync(eventPath, "utf8")).pull_request;
if (!pr) {
  console.log("Not a pull request event; no narrative sections to require.");
  process.exit(0);
}
if (requiredLabel && !(pr.labels ?? []).some((label) => label.name === requiredLabel)) {
  console.log(`Pull request does not carry '${requiredLabel}'; no narrative sections required.`);
  process.exit(0);
}
const missing = missingNarrativeSections(pr.body || "");
if (missing.length) {
  const subject = requiredLabel ? `A '${requiredLabel}' pull request body` : "Every pull request body";
  fail(`${subject} must contain non-empty '## ' sections: ${missing.join(", ")}`);
}
console.log("All required narrative sections are present.");
