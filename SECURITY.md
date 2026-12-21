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

## Dependencies

Dependencies are audited with `npm audit` before each release, and the Forge Dependency Scanner results on the Marketplace listing are treated as release blockers. On 22 December 2026 the scanner flagged a high-severity XSS advisory in `prosemirror-view` (a transitive dependency of Atlassian's UI packages); it is pinned to a patched version with an npm override and `npm audit` reports 0 vulnerabilities. Lint, a 148-test suite, a hostile-input fuzz harness and a regular-expression backtracking probe run before every deployment.

## Incident response

If a vulnerability or incident affecting customers is found or reported: (1) contain it, by disabling the affected feature or deploying a fix, and by revoking any exposed access; (2) assess what data and which installations could be affected, using the in-app audit trail and Forge logs; (3) notify Atlassian and affected customers following the Atlassian Marketplace security incident and vulnerability notification guidelines, without waiting for a full root cause for a critical issue; (4) fix, release and verify; (5) publish a short write-up and add a regression test. The maintainer is the security contact (address above). Because the app stores no credentials and makes no external calls, the data at risk is limited to what is described in the privacy policy.

## Machine learning

One small embedding model (all-MiniLM-L6-v2) is bundled and runs inside Forge. It is not trained on customer data and makes no outside calls. See the privacy policy.
