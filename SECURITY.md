# Security policy

## Reporting a vulnerability

Email **anshul23102@iiitd.ac.in** with the subject "Stare Decisis security". Please include what you found, the steps to reproduce it, and the Atlassian site type (Confluence or Jira) where you saw it. You can also open a private security advisory on this repository. Reports get a first reply within 3 working days.

Please do not post details publicly before there has been time to fix the problem.

## How Stare Decisis handles data

- Stare Decisis runs entirely on Atlassian Forge (Runs on Atlassian). It makes no calls to outside services and declares no external egress.
- Decisions, statements, findings and the audit trail are stored in Forge SQL and Forge storage, inside the customer's own Atlassian installation. The developer cannot read them.
- Reads of Confluence and Jira content are made as the person using the app, so people only see decisions from pages and issues they can already open. Background indexing is permission-filtered again before anything is shown.
- The app never asks for passwords, API tokens or personal access tokens.
- Changes made by the Rovo agent are previewed and need explicit confirmation. Every change is written to a tamper-evident audit trail (each entry is chained to the previous one by a SHA-256 hash), which the Health tab verifies.
- Logs contain page and issue identifiers and titles, and stay inside Atlassian's Forge logging.

## Scopes

The app reads Confluence and Jira content to find decisions. It has write scopes only so it can create the sample content a person asks for and apply a change the person has previewed and confirmed. The only automatic write is a small status property on Jira issues, used by the optional workflow gate (not present in the Confluence-only edition). Uninstalling the app removes its stored data from the installation.
