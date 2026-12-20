# Devpost submission: Precedent

**Project name:** Precedent

**Tagline (≤ 200 chars):** Decision memory for Confluence and Jira. Precedent remembers what your teams decided and flags new work that contradicts it, right under the page title and in the issue panel.

**Category:** Apps for Software Teams

**Why this category:** the failure Precedent prevents is a software-team failure. Architecture decisions (ADRs, RFCs, design docs) get silently reversed by a later design doc, ticket or plan from another squad. The guardrail runs where engineers already work (Confluence design pages, the Jira issue panel), and through Rovo MCP it reaches coding agents such as Claude Code and Cursor before code is written. That is the category's "deployment awareness" and "issue triage that understands what matters", applied to decisions.

**Bonus prizes:** Best Agents (Rovo), Best app with Atlassian MCP, Best apps with Teamwork Graph integration, Best Marketplace published app *(only if the listing or review ticket is submitted)*

**App ID:** `ari:cloud:ecosystem::app/381760a4-be77-4c7b-97ba-4db29d17040d`

**Installation link:** [Install Precedent](https://developer.atlassian.com/console/install/381760a4-be77-4c7b-97ba-4db29d17040d?signature=AYABeNAarBhbi2RNN0F1qAEamCwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQfXg1d%2FeK1ZR2hNBHn2qIAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDF1IZhIqLPO1UW6C5QIBEIA77rN7tUJrJ9vOQ7K%2Fq97qeUCerMoaSTtDa7bStINErQDmrzt3E%2FVxcjvmV%2FhFbxyaEz%2FrHI9wFXnMjCgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgENcxGqnt%2FeYJ2XgxYe3NHuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMBgblo5hZvVkNLZ1eAgEQgDtqYAppa2LlQoRGh1Qs2vQ9BbHcpW2hlchHOtef4lOUpIsQacv4yrOxL29Xe8JigyrgR%2BEb4cUWxutmdwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWi7n6KbaZZN9l8gzSw9U4YAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz9gx65aSgNnj%2FAXDACARCAOwkMhgJ%2BNxBOeuhruQgoepjy97sx1y1h%2Ff2BdFBLIaIGVF%2FAVJk5dKc51CcLJ7VfJDTmOZld8waC8JEPAgAAAAAMAAAQAAAAAAAAAAAAAAAAACorGFXPecF5mn6qg4Xyvpb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLHB%2FjJ5%2F6TKy80vSOouhJBHwF1wJAU4i%2F5fhGUn2hNsjXjfK%2FCBIp48QF%2FJ3uDc6fPAThTR1Y3P8LRlNw4RUyNV2g%3D&product=confluence&product=jira)

**Demo video:** `<YouTube link>`

**Source code:** https://github.com/anshul23102/precedent-forge

---

## Inspiration

Every software team has a story like this. An ADR says *"PostgreSQL over MongoDB for billing."* Three months later, a new design doc from another squad proposes MongoDB for invoices. It gets halfway through review before someone remembers the ADR. Or a ticket rolls out Azure AD for a partner portal, while the security page says Azure AD was ruled out.

The decision was written down. It just wasn't in front of the person writing the conflicting change, at the moment they wrote it.

Codegeist 2026 frames the challenge as context: *who's doing what, what's already been decided, and what needs to happen next.* Search tools answer "what did we decide?" when you think to ask. We wanted something that tells you **before you ask**, inside the page or ticket you're already editing.

## What it does

Precedent turns the decisions scattered across Confluence and Jira into a live **Decision Ledger**, and guards new work against it.

- **Capture.** Confluence decision items (`/decision`), statements under a "Decisions" heading, and decision sentences in pages, Jira issues and comments ("We chose Okta; Azure AD was ruled out") become ledger entries with owner, date, source, what was chosen and what was ruled out. Removing a decision from its page retracts it; nothing is hard-deleted.
- **Guard.** Every page or work item that is created or edited is checked against active decisions:
  - **Confluence:** "Precedent: 2 conflicts" appears under the page title. Click it to see each conflict: this page's sentence, the earlier decision, a link to its source, the owner, and the reason ("Chooses mongo, which an earlier decision ruled out").
  - **Jira:** the same view in the issue panel.
  - **Decision Ledger page:** search and filter every decision, open one to see its Teamwork Graph context (owner's teams, page contributors, linked goals), open conflicts and full history. "Check a draft" tests a plan before you publish it.
- **Resolve.** Acknowledge a conflict, or mark the old decision superseded. Every change is audited.
- **Ask.** The **Precedent Rovo agent** answers "what have we decided about X?" with quoted, linked decisions, and checks plans against the ledger. The same six tools are exposed through **Rovo MCP**, so Claude Code or Cursor can check a plan before writing code. Agents can't quietly rewrite history: changing the ledger needs a dry-run preview, then explicit confirmation with a one-time code bound to the user who asked.

On a fresh site, **Load sample decisions** creates five realistic pages and three work items and detects five conflicts in about 30 seconds, so anyone can see it work without setup.

## How we built it

Precedent is a single Forge app compatible with Confluence (required) and Jira (optional).

- **Event-driven pipeline.** Confluence page events and Jira issue and comment events go to an Async Events queue with one concurrency key per item. A 900-second consumer fetches the content as Atlassian Document Format (all comment pages included), extracts decisions, reconciles them with the ledger using stable ids, and checks every statement against active decisions elsewhere. Content hashes make it idempotent, so duplicate events and retries are nearly free. Install triggers schema migrations and a paginated backfill; an hourly job retries migrations and recovers a missed backfill.
- **Forge SQL** holds the ledger, an inverted term index, findings, an audit log and content hashes. Conflict candidates come from SQL, then BM25 reranks them in memory, so memory stays flat as the ledger grows.
- **A deterministic decision engine**, written from scratch with no dependencies. It walks ADF, trusts native decision nodes, and parses free text with a cue grammar covering actors, passive voice, labels, replacements, migrations, negations and reversals. It normalises product synonyms and option families, extracts quantities, and classifies each pair as reversal, conflict, duplicate or related. No LLM calls and no egress: the app is eligible for **Runs on Atlassian**, costs nothing per check, and every flag can be explained.
- **Rovo** handles the judgement the rules can't. The agent prompt tells it to run the rule check, then compare the plan with the ledger itself and label its own assessment.
- **Teamwork Graph** curated queries, run as the user, add who is behind a decision: the owner's teams, page contributors and goals linked to the work item.
- **UI Kit** for all three surfaces, so the app looks and behaves like Confluence and Jira, including `dynamicProperties` for the live byline title.
- **Permission-aware by design.** Indexing runs as the app, but everything a person sees (UI, Rovo, MCP) is filtered to pages and issues they can open, checked as them in batched API calls and cached briefly.

## Challenges we ran into

- **Honest accuracy.** Our first engine scored 100% on test sentences we wrote ourselves. We then had two separate agents write 270 held-out sentences without seeing the code. First look: decision recall 38–52%, conflict recall 14–22%. That forced the real design insight: most recorded decisions are plain statements ("Backups are retained for 35 days") that are decisions because of **where** they're written. The engine now uses document structure (decision items, Decisions sections) as well as phrasing. On the second held-out set: extraction 100% precision / 98% recall, conflicts 91% precision / 45% recall. We kept it precision-first, because a guardrail that cries wolf gets ignored, and we're upfront about recall in [EVAL.md](../EVAL.md).
- **Install-time failures.** A module-format mismatch crashed our first deploy and meant the install event never created the database. We made the schema self-healing: any resolver, consumer or action creates missing tables before running, so a judge's install can't get stuck.
- **Agents that act safely.** Most Rovo agents only read. We wanted ours to change state, but never silently. Splitting writes into a GET dry run and an UPDATE confirmation with a per-user, expiring code made that safe from Rovo and MCP alike.

## Accomplishments that we're proud of

- A guardrail inside the existing workflow: the warning appears on the page and the ticket, not in a separate tool.
- One ledger, three ways in: Confluence and Jira UI, Rovo chat, and any MCP client.
- Zero external dependencies and zero LLM cost per check, eligible for Runs on Atlassian.
- A real evaluation with blind held-out data, reported honestly.

## What we learned

- Context is structural. Where a sentence lives (a decision item, a Decisions section, an ADR) matters as much as how it's phrased.
- Precision beats recall for anything that interrupts people.
- Forge's queues, SQL and event triggers are enough for a serious indexing pipeline without any external infrastructure.

## What's next for Precedent

- A Jira workflow validator that blocks a transition while an unacknowledged conflict is open.
- A Teamwork Graph connector that publishes decisions as first-class graph objects for every Rovo agent.
- Bitbucket pull request checks against architecture decisions.
- Decision staleness alerts when an owner moves teams or a linked goal closes.

## Built with

Atlassian Forge · UI Kit · Forge SQL · Forge KVS · Async Events API · Product event triggers · Scheduled triggers · Rovo agents and actions · Rovo MCP · Teamwork Graph API · Confluence REST v2 · Jira REST v3 · JavaScript · Node.js 24

---

## How Precedent meets the technology requirement

A Forge app (manifest with 10+ module types) integrating **Confluence, Jira, Rovo and Teamwork Graph**: content byline item, issue panel and global page (UI Kit), Rovo agent with six actions, Rovo MCP module, product event triggers, scheduled trigger, three async event consumers, Forge SQL and KVS, and Teamwork Graph curated queries.

## Bonus prize details

- **Best Agents (Rovo):** `rovo:agent` "Precedent" with six `action` modules (GET search/check/get/propose, UPDATE confirm, CREATE record). Writes use a dry-run → explicit confirmation flow with one-time codes bound to the user. Shown in the video at `<timestamp>`.
- **Best app with Atlassian MCP:** `rovo:mcp` module exposing all six actions. Endpoint `https://mcp.atlassian.com/forge/381760a4-be77-4c7b-97ba-4db29d17040d`. Verified from Claude Code: `check-statement` on "We will move the billing service to MongoDB next sprint" returns a REVERSAL of ADR-012 (score 0.84), and `search-decisions` for "single sign-on" returns the Okta and Azure AD decisions with sources. Video shows this at `<timestamp>`.
- **Best apps with Teamwork Graph integration:** curated queries `atlassianUserInTeams`, `confluencePageContributors` and `jiraWorkItemGoals`, run as the user, power the decision context in the ledger. Video at `<timestamp>`.
- **Best Marketplace published app:** `<listing link or Marketplace review ticket>`.

## Testing instructions

See the README's "Testing instructions for judges". Summary:
1. Install via the link (Confluence, then Jira).
2. Confluence → Apps → **Decision Ledger** → **Load sample decisions**.
3. Open **Invoicing v2: technical design** and click **Precedent: 2 conflicts** under the title.
4. In Jira, open **Set up Azure AD SSO for the partner portal** and open the **Precedent** panel.
5. In Rovo chat, pick the **Precedent** agent: "What have we decided about single sign-on?"
6. MCP: enable tools in admin.atlassian.com → Connected apps → Precedent, then connect the endpoint above from any MCP client.
