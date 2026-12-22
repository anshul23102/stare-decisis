# Stare Decisis privacy policy

*Last updated: 22 December 2026*

Stare Decisis is an Atlassian Forge app built by an independent developer for Atlassian's Codegeist 2026 hackathon. This policy explains what data the app handles and where it goes.

## Summary

- Stare Decisis runs entirely on Atlassian Forge. **No data leaves Atlassian's cloud.** The app makes no calls to external servers and uses no third-party services or AI models outside Atlassian.
- The developer has no access to your content. Data is stored only in the app's Forge storage inside your Atlassian site's environment.

## What the app stores

In Forge SQL and Forge key-value storage, scoped to your site's installation:

| Data | Why |
|---|---|
| Sentences recognised as decisions in your Confluence pages, Jira issues and comments, with what was chosen or ruled out | To build the Decision Ledger |
| Title and link of the page or issue each decision came from | To show where a decision was made |
| Atlassian account IDs of decision owners and of users who acknowledge or supersede decisions | To show who decided, and for the audit history |
| Detected conflicts: the conflicting sentence, a score and a reason | To show warnings in Confluence and Jira |
| An audit log of changes to decisions and conflicts (action, account ID, time) | Accountability |
| A content hash per page or issue | To skip re-processing unchanged content |
| A numeric vector (384 numbers) for each stored decision and statement, produced by a small language model that is bundled inside the app | To find statements that mean the same thing in different words |
| When a person changes something through the app: the affected sentences before and after, kept for 7 days (one sentence) or 30 days (a changed decision) | So the change can be undone |
| For a Jira ticket the app has commented on: the comment's id and the reporter's account ID | To keep that one comment up to date |
| Short-lived caches: per-user visibility results (5 minutes), one-time confirmation codes (15 minutes) | Performance and safe confirmations |

The app does not store names, email addresses, passwords, or full page or issue bodies.

## Machine learning

Stare Decisis uses two small machine-learning models. Both files ship inside the app package and run inside the Forge function (ONNX Runtime Web), so no request is sent to any outside model or service. Neither generates text.

1. **all-MiniLM-L6-v2** (Apache 2.0) turns a sentence into a vector, so that similar statements can be found.
2. **A classifier trained by the developer** reads two sentences and estimates whether they contradict each other. It was trained on public data and on examples written for this purpose, never on customer content.

Neither model is trained or changed by your data, and nothing is learned across customers. Each site's own answers ("Both, keep them", "Not a conflict") adjust a small per-site scoring model that is stored only in that site's installation. Third-party notices are in `THIRD_PARTY_NOTICES.md`.

## Who can see the data

Users only see decisions and conflicts from pages and issues they already have permission to open in Confluence or Jira. This applies in the app's screens, the Rovo agent and MCP tools. The exception is a decision somebody records by hand through the agent: it has no source page, so everyone who can use the app on that site can see it.

## Retention and deletion

Data stays in your site's Forge storage while the app is installed. A decision removed from its source page is marked as removed, so the audit history stays intact. When an administrator uninstalls the app, its Forge storage is handled by Atlassian according to Atlassian's Forge data retention policies.

## Your rights and contact

Questions, or a request about data in your installation: open an issue at https://github.com/anshul23102/stare-decisis/issues.

Atlassian's own processing of your data is covered by the Atlassian Privacy Policy: https://www.atlassian.com/legal/privacy-policy.
