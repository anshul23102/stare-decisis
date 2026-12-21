# Stare Decisis

**Decision memory for Confluence and Jira.** Stare Decisis remembers what your teams decided, and warns the moment new work contradicts it.

> Built on Atlassian Forge for Codegeist 2026 · Category: **Apps for Software Teams** · Eligible for **Runs on Atlassian**

---

## The problem

Teams decide things in ADRs, meeting notes, Jira comments and Confluence pages. Weeks later, someone in another team writes a design doc that quietly reverses one of those decisions. Nobody notices until review, or until production.

- The billing team chose PostgreSQL over MongoDB in an ADR. Three months later, an invoicing design proposes MongoDB.
- Security standardised on Okta. A partner-portal ticket rolls out Azure AD.
- Leadership capped Enterprise trials at 14 days. Sales extends them to 30.

The decision existed. It was written down. It just wasn't **in front of the person** making the conflicting change, at the moment they made it.

That is the Codegeist 2026 challenge in one sentence: *"knowing what to do takes context: who's doing what, **what's already been decided**, and what needs to happen next."*

## What Stare Decisis does

1. **Captures decisions automatically.** Confluence decision items (`/decision`), statements under a "Decisions" heading, and sentences like *"We chose Postgres over Mongo"* or *"Azure AD was ruled out"* in pages, Jira issues and comments become entries in a **Decision Ledger**. Each entry records who decided, when, where, what was chosen and what was ruled out.
2. **Guards new work where it happens.** Every page or work item that is created or edited is checked against active decisions. Conflicts appear:
   - under the Confluence page title: **Stare Decisis: 2 conflicts**
   - in the **Jira issue panel**
   - in the **Decision Ledger** page with search, history and context

   Each conflict shows both sides quoted, the source link, the owner and the reason, for example *"Chooses azure-ad, which an earlier decision ruled out."*
3. **Resolves with an audit trail.** Judge a conflict (**Known, keep it** or **Not a conflict**), or mark the old decision superseded. Every change is logged with actor and time, and the log is tamper-evident.
4. **Works with agents.** The **Stare Decisis Rovo agent** answers "what did we decide about X?" and checks plans before work starts. The same tools are exposed through **Rovo MCP**, so Claude Code, Cursor or any MCP client can ask *"does this plan contradict a decision?"* before writing code. Agents can't silently change the ledger: writes need a **dry-run preview, then explicit user confirmation with a one-time code**.

Judges said this year that gates built into existing workflows beat chat windows. Stare Decisis's main interface is the place you already work: the page byline and the issue panel. Chat is the second way in, not the first.

## Built for real sites

| Mechanism | What it does |
|---|---|
| **Two-way checking** | New content is checked against existing decisions, and every *new* decision is checked against existing content (an indexed store of checkable statements), so the order in which things were written never matters. |
| **Jira workflow gate** | The `No open decision conflicts (Stare Decisis)` validator (a Jira expression over the `stare-decisis-status` issue property the app keeps current) blocks a transition, e.g. to Done, until conflicts are acknowledged or the old decision is superseded. No app call happens at transition time. |
| **Content lifecycle** | Trashed, archived or deleted pages and deleted issues retract their decisions and resolve their conflicts; restored or unarchived content is re-indexed. |
| **Scope-aware conflicts** | Decisions from another space or project are down-weighted by default; admins can require same-scope matches or treat decisions as site-wide. |
| **Admin settings** | Confluence administration → Stare Decisis: sensitivity (strict / balanced / broad), cross-scope policy, and spaces to exclude (help-centre, archive). |
| **Self-healing indexing** | Content-hash idempotency, per-item concurrency keys, retries on 429/5xx, schema created on first use, versioned re-index, and a **Re-scan site** button. |
| **Health view** | Ledger → Health: coverage (tracked, current, retracted, statements, indexing errors with messages), quality of the warnings (open / known / false-alarm share) and audit-trail verification. |
| **Needs attention inbox** | One site-wide queue of open conflicts, strongest first, with one-click **Known, keep it** or **Not a conflict**. "Not a conflict" hides a false alarm for good (it is never re-raised for the same text) and feeds a false-alarm rate on the Health tab, so accuracy on *your* content is visible and tunable. |
| **Comments count** | Decisions made in Confluence page comments (footer and inline) and Jira comments are captured with the commenter and date; comment events re-check the page. |
| **Tamper-evident audit trail** | Every audit entry is signed with a SHA-256 hash chained to the previous entry about the same decision. Editing or deleting history is detected, shown as a "verified" badge per entry and as an integrity check on the Health tab. |
| **Edit-storm coalescing and caps** | Autosave events are coalesced (one job per item per quiet window), and each page or issue is capped (200 decisions, 400 statements), so one huge document cannot flood the ledger or the queue. |
| **Safe upgrades** | Database migrations run only in the background consumer (up to 15 minutes), never inside a 25-second user call; DDL is idempotent, so an interrupted migration can simply run again. While it runs, every screen and agent action answers "setting up" and retries instead of failing. |
| **Housekeeping** | An hourly job prunes resolved findings older than 90 days and orphaned index rows; false-alarm judgments and the audit trail are kept. |
| **Short calls, real progress** | Sample content is created one step per call (each far below the 25 s resolver limit) with a progress bar, instead of one long request. |

## Architecture

```
 Confluence / Jira product events ──► trigger ──► Async Events queue ──► index consumer (900 s)
   (page created/updated,                         one job per page/issue,     │
    issue created/updated/commented)              concurrency 1 per item      ▼
                                                                  fetch ADF (asApp, paginated comments)
 Install / upgrade ──► migrations + backfill                       │
 Hourly ──► migration retry + missed-backfill recovery              ▼
                                                     extract decisions (deterministic engine)
                                                                    │
                                                     reconcile with ledger (stable ids, retract removed)
                                                                    │
                                                     check every statement ─► SQL inverted index (candidates)
                                                                    │            ─► BM25 rerank ─► relation judge
                                                                    ▼
                                                              Forge SQL: decisions, decision_terms,
                                                              findings, audit_log, indexed_sources
                                                                    ▲
 UI (byline popup, issue panel, ledger page) ── resolvers ─────────┤  results filtered AS THE USER
 Rovo agent + MCP tools ─────────────── actions ───────────────────┘  (batched Confluence/Jira permission checks)
 Teamwork Graph (curated queries, as user) ──► owner teams, page contributors, linked goals
```

### Forge modules

| Module | Use |
|---|---|
| `confluence:contentBylineItem` (UI Kit, `dynamicProperties`) | "Stare Decisis: N conflicts" under every page title, popup with conflicts and decisions |
| `jira:issuePanel` (UI Kit) | Conflicts and decisions for a work item |
| `confluence:globalPage` (UI Kit) | Decision Ledger: search, filters, detail modal, "Check a draft", one-click sample content |
| `rovo:agent` + 6 `action`s | Search, check, explain, propose/confirm supersede, record |
| `rovo:mcp` | The same six actions as MCP tools for external AI clients |
| `trigger` | Install/upgrade, Confluence page events, Jira issue and comment events |
| `consumer` ×3 + Async Events | Indexing, schema migrations, backfill |
| `scheduledTrigger` | Hourly migration retry and backfill recovery |
| `sql` (Forge SQL) | Ledger, inverted term index, findings, audit log, content hashes |
| Forge KVS | Per-user permission cache, one-time confirmation codes (TTL) |
| Teamwork Graph API | Owner teams, page contributors, goals linked to work items |

Compatibility: Confluence (required) + Jira (optional), one installation.

### The engine (no LLM, no egress)

Detection is deterministic and runs inside Forge, so it costs nothing per check, gives the same answer every time, and can explain every flag.

- **Extraction:** walks Atlassian Document Format (Confluence pages and Jira comments share it). Native `decisionItem` nodes are trusted most. Free text is matched by a cue grammar (actors, passive voice, labels like "Decision:" / "Resolution:", replacements "X replaces Y", "moving off X onto Y", negations, reversals). Hedges, questions, quotes and reported speech are excluded.
- **Normalisation:** product synonyms (`postgresql → postgres`, `single sign-on → sso`, `two-week → fortnightly`), option families (databases, clouds, CI systems, identity providers…), quantities with units.
- **Retrieval:** SQL inverted index fetches candidates, then BM25 reranks them in memory.
- **Judgement:** each pair is classified as REVERSAL (picks a ruled-out option, rules out a chosen one, opposite stance), CONFLICT (different option from the same family for the same scope, or a changed number for the same subject), DUPLICATE (restatement, linked not flagged), RELATED or NONE. Scores combine relevance, subject overlap and confidence; plain statements need stronger evidence than explicit decisions.

Reasoning that needs world knowledge (a "headcount freeze" versus "hire six engineers") is handed to the Rovo agent, which reads the same ledger through Stare Decisis's actions.

### Accuracy, honestly

Two held-out sets were written by separate agents that never saw the code. See [EVAL.md](EVAL.md) and run `node eval/run.js`.

| Set | Decision extraction P / R | Conflict detection P / R |
|---|---|---|
| Held-out 2 (100 + 50), first look | 90 / 52 | 100 / 14 |
| Held-out 2, current | 100 / 96 | 90 / 41 |
| Real-world: 100 sentences the first version flagged on a seeded demo site's help-centre content | precision 3% → 33% (remaining "errors" are customer policy lines) | n/a |

The rule layer is **precision-first**: few false alarms, because a guardrail people learn to ignore is worthless. It is recall-limited on contradictions that need world knowledge; those go to Rovo.

### Security and data handling

- **Runs on Atlassian:** no egress, no external services, no Forge LLM calls. Atlassian marks the deployed version eligible.
- **Permission-aware:** indexing runs as the app, but everything shown to a person (UI, Rovo, MCP) is filtered to pages and issues **that person can open**, checked as them with batched API calls and cached for 5 minutes.
- **Agent writes are two-step:** `propose-supersede` changes nothing and returns a one-time code (15 minutes, bound to the proposing user). `confirm-supersede` applies it. Identity always comes from `context.accountId`, never from LLM-extracted input.
- **Nothing is hard-deleted:** decisions removed from a page are marked *removed from source*; every state change is in `audit_log`.
- **Least privilege:** read scopes for indexing; write scopes only for the user-initiated sample-content button.

### Scale and reliability

- Idempotent indexing by content hash: duplicate events and retries cost almost nothing; autosave bursts are coalesced before they reach the queue.
- One concurrency key per page or issue, so the same item is never indexed twice in parallel.
- Paginated Jira comments, cursor-paginated backfill capped at 1,500 items per product and spread over time.
- SQL candidate retrieval keeps memory flat as the ledger grows.
- Transient errors (429, 5xx, schema race) are retried by the Async Events API; the schema self-heals if an install event was missed.

## Who it's for

Software teams that write decisions down (ADRs, RFCs, design docs, meeting notes, Jira resolutions) and work across several squads, so the person making a change is often not the person who made the original decision. Engineering managers and architects get a single ledger; everyone else gets a warning in the page or ticket they are already editing.

## Bonus prize eligibility

| Bonus | How Stare Decisis meets it |
|---|---|
| **Best Agents (Rovo)** | `rovo:agent` "Stare Decisis" with six `action` modules: `search-decisions`, `check-statement`, `get-decision`, `propose-supersede` (GET, dry run), `confirm-supersede` (UPDATE, needs the one-time code), `record-decision` (CREATE). The actions are reusable by other agents. |
| **Best app with Atlassian MCP** | `rovo:mcp` exposes the same six actions at `https://mcp.atlassian.com/forge/381760a4-be77-4c7b-97ba-4db29d17040d`. Tested from Claude Code: `check-statement` flags "move billing to MongoDB" as a reversal of ADR-012. |
| **Best Teamwork Graph integration** | Consumes the Teamwork Graph API with curated queries (`atlassianUserInTeams`, `confluencePageContributors`, `jiraWorkItemGoals`), run as the user, to show who is behind a decision in the ledger's detail view. |
| **Best Marketplace published app** | Only if a listing or review ticket is submitted before the deadline: `<Marketplace listing link or review ticket>`. |
| **Runs on Atlassian** | No egress, no external services, no Forge LLM calls. |

## Testing instructions for judges

**Installation link:** [Install Stare Decisis](https://developer.atlassian.com/console/install/381760a4-be77-4c7b-97ba-4db29d17040d?signature=AYABeNAarBhbi2RNN0F1qAEamCwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQfXg1d%2FeK1ZR2hNBHn2qIAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDF1IZhIqLPO1UW6C5QIBEIA77rN7tUJrJ9vOQ7K%2Fq97qeUCerMoaSTtDa7bStINErQDmrzt3E%2FVxcjvmV%2FhFbxyaEz%2FrHI9wFXnMjCgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgENcxGqnt%2FeYJ2XgxYe3NHuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMBgblo5hZvVkNLZ1eAgEQgDtqYAppa2LlQoRGh1Qs2vQ9BbHcpW2hlchHOtef4lOUpIsQacv4yrOxL29Xe8JigyrgR%2BEb4cUWxutmdwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWi7n6KbaZZN9l8gzSw9U4YAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz9gx65aSgNnj%2FAXDACARCAOwkMhgJ%2BNxBOeuhruQgoepjy97sx1y1h%2Ff2BdFBLIaIGVF%2FAVJk5dKc51CcLJ7VfJDTmOZld8waC8JEPAgAAAAAMAAAQAAAAAAAAAAAAAAAAACorGFXPecF5mn6qg4Xyvpb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLHB%2FjJ5%2F6TKy80vSOouhJBHwF1wJAU4i%2F5fhGUn2hNsjXjfK%2FCBIp48QF%2FJ3uDc6fPAThTR1Y3P8LRlNw4RUyNV2g%3D&product=confluence&product=jira)
**App ID:** `381760a4-be77-4c7b-97ba-4db29d17040d`

1. Install with the installation link above. Install in **Confluence**, then add **Jira** when prompted. Use a Rovo-enabled site so the agent is available.
2. In Confluence, open **Apps → Decision Ledger** and click **Add sample content**. Stare Decisis creates 5 realistic pages and 3 work items in your first space and project, then indexes them (about 30 seconds). Expect around 15 decisions and 5 conflicts. Loading is repeatable: content that already exists is left alone, so clicking twice never doubles the conflicts.
3. Open **Invoicing v2: technical design**. Under the title you'll see **Stare Decisis: 2 conflicts**; click it.
4. Open the Jira work item **Set up Azure AD SSO for the partner portal** and expand the **Stare Decisis** panel (the blue P icon).
5. Open **Rovo chat**, switch to the **Stare Decisis** agent and try:
   - *What have we decided about single sign-on?*
   - *Does this plan contradict any decision: "We will move billing to MongoDB next sprint"?*
   - *What needs attention right now?*
   - *Mark the Okta SSO decision as superseded* (you'll get a preview and a code; nothing changes until you confirm)
6. Edit any page: add a sentence like *"We will deploy on Fridays from now on."* Publish, wait a few seconds, refresh. The byline shows the conflict.
7. Open the **Needs attention** tab on the Decision Ledger. Try **Not a conflict** on one item and watch the false-alarm share change on the **Health** tab. Add a comment containing *"We decided to use Auth0 over Okta for SSO"* to any page and check the ledger a few seconds later.
8. **Workflow gate (optional):** in a company-managed Jira project, edit the workflow, add the validator **No open decision conflicts (Stare Decisis)** to the transition to Done, then try to close *Set up Azure AD SSO for the partner portal*. The transition is blocked until you acknowledge the conflict in the Stare Decisis panel.
9. **Settings:** Confluence administration → **Stare Decisis** to change sensitivity, the cross-scope policy, or exclude spaces.
10. **MCP (optional):** in admin.atlassian.com → Apps → Sites → your site → Connected apps → Stare Decisis, turn on **Expose tools to MCP-compatible apps**. Then in Claude Code:
   ```bash
   claude mcp add --transport http stare-decisis https://mcp.atlassian.com/forge/381760a4-be77-4c7b-97ba-4db29d17040d
   ```
   Run `/mcp`, authenticate, and ask it to check a plan against your decisions.

## Use it from a coding agent

`skills/stare-decisis/SKILL.md` is an open-source agent skill (Claude Code and compatible agents). It tells the agent to call the
MCP tool `check-statement` before acting on a plan, to stop and ask when a decision is contradicted, and never to change the
ledger without a human's confirmation. Connect with `claude mcp add --transport http stare-decisis <server URL>` (see
`docs/JUDGES.md`).

## Meaning-based search (bundled model, no egress)

Keyword matching cannot connect "Customer invoices will be stored in a document database" to the decision "We will use PostgreSQL over MongoDB for the billing service": they share no words. Stare Decisis therefore ships a small sentence-embedding model (all-MiniLM-L6-v2, 8-bit, Apache-2.0, 23 MB) and the ONNX WebAssembly runtime inside the app package. It runs on Forge, in the customer's own installation, and nothing leaves Atlassian.

- It embeds each statement with **product names masked out**, so the vector describes the topic ("staff sign in with a tool"), not the brand. Whether two statements pick different options is still decided by the rules, never by the embedding.
- Vectors are stored once per distinct statement (`vectors` table) and compared in memory; candidates found by meaning join the keyword candidates in the forward check, the reverse check, free-text search and the agent's `search-decisions` and `decision-brief`.
- Measured on held-out restatements that share no key words with the decision: keyword search found 2 of 10 conflicts, with the model 8 of 10, with no false alarms on 20 negatives (`eval/` and the lab scripts described in EVAL.md). Numbers are small; they are evidence, not a guarantee.
- If the model cannot load (missing files, memory), everything falls back to keyword search; indexing and checking never fail because of it.
- Cost: a cold function takes a few seconds to load the model; afterwards about 120 ms per sentence. Indexing runs in the background, and live checks embed only the sentences you paste.

Because the model and runtime are files, the app uses **manual packaging** (`app.package.bundler: manual@2026`, a Forge preview feature). `forge deploy` uploads `./out` as is, so **build first**: `npm run build` bundles the handlers into `out/index.js` and copies `assets/` (model, runtime, vocabulary) next to it. Deploys remain eligible for Runs on Atlassian.

## Two editions, one codebase

The Marketplace accepts a free app only without a "required" product link, and Forge lints API calls statically, so Jira cannot just be switched off at runtime. Every Jira API call therefore lives in `src/jira.js`. The Confluence-only edition (the Confluence-only edition) is **generated**:

```bash
python3 tools/build-confluence-edition.py ../stare-decisis-confluence   # swaps jira.js, trims the manifest
```

The generator currently refuses to run: the main app uses manual packaging and the generator has not been updated to produce the build step and model assets for the edition. The published edition (4.2.0) is the keyword-only engine.

Both editions run the same test suite (unit, engine, wiring and mechanism tests).

## Development

```bash
source ../env.sh          # Node 24 + Forge CLI
npm install
npm run build             # REQUIRED before deploy: bundles out/ (manual packaging does not build for you)
npm test                  # engine + pipeline tests (run after build: one test checks that out/ exists)
node eval/run.js heldout2_extraction.json heldout2_conflicts.json
node eval/metamorphic.js  # 4,000+ generated relations, all must hold
forge lint && forge deploy -e development
forge install --site <site>.atlassian.net --product confluence -e development
forge install --site <site>.atlassian.net --product jira -e development
```

The model and runtime files in `assets/` are not committed (see `.gitignore`); copy them there from the `all-MiniLM-L6-v2` model card and the `onnxruntime-web` package before building.

## Limitations and next steps

- Conflict recall on unseen phrasing is about 45%; semantic cases rely on the Rovo agent.
- English only.
- Next: a Teamwork Graph connector that publishes decisions as graph objects; Bitbucket pull request checks; staleness alerts when an owner changes team.

## Licenses of bundled components

The bundled embedding model (Apache-2.0) and ONNX Runtime Web (MIT) are credited in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
