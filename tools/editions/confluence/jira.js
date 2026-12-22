// Confluence-only edition: same exports as src/jira.js, but no Jira API calls (see the header of src/jira.js).
export const JIRA_ENABLED = false;
export const GATE_PROPERTY = 'stare-decisis-status';

export async function fetchJiraIssue() { return null; }
export async function listJiraIssues() { return { keys: [], next: null }; }
export async function visibleIssues() { return new Set(); }
export async function setGateProperty() {}
export async function writeAppComment() { return null; }
export async function prepareSampleProject() { return null; }
export async function createSampleIssue() { return null; }
export async function findIssueBySummary() { return null; }
export async function deleteIssue() { return false; }
export async function readIssueForEdit() { return { ok: false, status: 404 }; }
export async function writeIssueFields() { return 404; }
