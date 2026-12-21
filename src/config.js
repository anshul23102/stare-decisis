// Build-time switch for the Confluence-only Marketplace edition.
// The main app (Confluence + Jira) keeps this true; the Marketplace copy sets it to false,
// which skips Jira backfill and creates the sample conflicts as a Confluence page instead of Jira work items.
export const JIRA_ENABLED = true;
