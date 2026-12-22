<img src="docs/images/logo.png" alt="" width="72" align="left">

# Stare Decisis

**Change a decision once. Every Confluence page and Jira ticket that repeats it follows.**

[![Tests](https://github.com/anshul23102/stare-decisis/actions/workflows/test.yml/badge.svg)](https://github.com/anshul23102/stare-decisis/actions/workflows/test.yml)

> Atlassian Codegeist 2026 · Category: **Apps for Business Teams** · Built on Forge, eligible for **Runs on Atlassian** (no external services, no generative model inside)

**[Watch the demo (3:48)](https://www.youtube.com/watch?v=dVWnLXnZBFc)** · [Install it](https://developer.atlassian.com/console/install/381760a4-be77-4c7b-97ba-4db29d17040d?signature=AYABeNAarBhbi2RNN0F1qAEamCwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQfXg1d%2FeK1ZR2hNBHn2qIAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDF1IZhIqLPO1UW6C5QIBEIA77rN7tUJrJ9vOQ7K%2Fq97qeUCerMoaSTtDa7bStINErQDmrzt3E%2FVxcjvmV%2FhFbxyaEz%2FrHI9wFXnMjCgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgENcxGqnt%2FeYJ2XgxYe3NHuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMBgblo5hZvVkNLZ1eAgEQgDtqYAppa2LlQoRGh1Qs2vQ9BbHcpW2hlchHOtef4lOUpIsQacv4yrOxL29Xe8JigyrgR%2BEb4cUWxutmdwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWi7n6KbaZZN9l8gzSw9U4YAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz9gx65aSgNnj%2FAXDACARCAOwkMhgJ%2BNxBOeuhruQgoepjy97sx1y1h%2Ff2BdFBLIaIGVF%2FAVJk5dKc51CcLJ7VfJDTmOZld8waC8JEPAgAAAAAMAAAQAAAAAAAAAAAAAAAAACorGFXPecF5mn6qg4Xyvpb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLHB%2FjJ5%2F6TKy80vSOouhJBHwF1wJAU4i%2F5fhGUn2hNsjXjfK%2FCBIp48QF%2FJ3uDc6fPAThTR1Y3P8LRlNw4RUyNV2g%3D&product=confluence&product=jira) · [Ten-minute guide for judges](docs/JUDGES.md) · [Evidence](eval/RESULTS.md)

## The problem

Support decides that Enterprise trials are capped at 14 days. The sales playbook repeats it. So does the onboarding checklist, and the
ticket for the Acme trial. Later, sales leadership approves 30 days in a Jira ticket.

Now two answers exist, and four places are wrong. Whoever opens the old playbook on Monday promises the wrong thing to a customer.
Search does not help, because nobody knows there is something to search for.

**Who it is for:** the person in sales operations, support operations, finance or legal who *owns a rule* that other teams repeat: trial lengths, discounts,
response times, approval limits, vendors, retention periods. Today they change the policy page, post a message, and hope. They cannot see who still has the old rule written down.

## What it does

**1. It remembers.** It reads the decisions your teams already write in Confluence and Jira: decision items, "Decisions" sections,
decision tables, and plain sentences. No new habit, no labels, no template.

**2. It speaks up where people work.** Write a ticket that contradicts a decision, and within about 20 seconds it carries one comment that asks you about it. No chat to open, no
dashboard to remember. The same warning is under the page title, in the Jira sidebar, and in one "Needs attention" list. It shows both sides and asks one question: **Which one is right?**

![A new ticket gets one comment, and the sidebar shows both sides](docs/images/3-in-the-ticket.jpg)

![The Needs attention list asks which one is right](docs/images/1-needs-attention.jpg)

**3. It makes it so.**
- **The earlier decision:** it fixes the newer sentence for you.
- **The newer one:** it changes the decision, then finds every sentence that still says the old thing and shows each edit first.

![What will change, before anything changes](docs/images/2-what-will-change.jpg)

"End after *two weeks*" is the 14-day rule in other words, so it is updated. In the sales playbook the Enterprise sentence changes, and two
others on the same page do not: *"Starter trials run for 14 days"* is another plan, and *"We gave Globex a 14-day Enterprise trial in March"* is history.

![Only the right sentence changed](docs/images/4-only-the-right-sentence.jpg)

None of your text changes without your click. Edits are made as you, with your permissions, and appear in the page history. **Undo everything**
puts it all back, except sentences somebody has edited since, which it leaves alone and tells you about.

**4. Ask it.** The Rovo agent answers "What would change if Enterprise trials were 30 days?" with the exact before and after. The same ten
tools are open to Claude Code, Cursor and other clients through **Atlassian's MCP server**, so an AI agent can check a plan against what
the company decided before it acts.

![The Rovo agent previews a change](docs/images/5-ask-the-agent.jpg)

## Why it can be trusted with an edit

Find and replace would turn every "14 days" on the site into "30 days". Stare Decisis asks a stricter question for each sentence, a
**counterfactual test**: *if this sentence carried the new value, would it contradict the old decision?* If yes, the sentence follows that
decision and is updated. If no, it is about something else and is left alone. The same engine that finds conflicts answers it, with all its
guards for other plans, regions, audiences, exceptions and past events.

| Measured (see [eval/RESULTS.md](eval/RESULTS.md) for the method and the weak spots) | Result |
|---|---|
| Sentences that follow a changed decision, updated correctly | 15 of 17 on the first, blind run; 17 of 17 after two fixes |
| Other sentences wrongly touched | **0 of 19**, both times |
| Conflicts in everyday wording, latest sealed exam, scored once, when somebody asks | 26 of 33 found, 6 false alarms in 81 (three harder ones just before it: 18 to 28 of 38 found, 3 to 7 false alarms) |
| Background scan of our demo site, 640 pages and work items | the 5 planted conflicts, 0 false alarms (rules only) |
| 15,294 sentences from 749 real design documents (Python PEPs), rules only | **0** false warnings |
| Lifecycle of 748 real proposals (accepted, rejected, superseded...) | **748** read correctly |
| Checking a sentence against 20,000 decisions | about 1 ms on a laptop (rules only) |

Except for the Python documents, we wrote the test sets ourselves. When the app is not sure, it says "a person should look at this" instead of editing.

## How it works

```
Confluence and Jira events ─► queue ─► read the page or issue ─► extract decisions and statements
                                                                        │
                              Forge SQL: ledger, index, vectors, findings, audit trail
                                                                        │
                      find candidates (keywords + bundled meaning model) ─► rules decide ─► second reader reads what the rules left open
                                                                        │
      page byline · Jira sidebar · ledger · workflow gate · Rovo agent · MCP  ◄─ filtered to what you may open
```

- **Rules decide first.** A small language model (all-MiniLM-L6-v2, 23 MB) runs *inside* the Forge app and connects sentences that
  share no words: "invoices will be stored in a document database" is checked against "PostgreSQL over MongoDB for billing". Then rules
  decide, with a reason you can read under **Why?**.
- **A second reader for the rest.** We trained our own 34 MB model for one question: does this sentence contradict that decision? It reads only what
  the rules left open, and clears a rule's warning when it is certain that two similar sentences are about different things. It raises its own doubts only when somebody asks (*Check a draft*, Rovo, MCP): scanning a whole site by itself, it raised too many false alarms.
  Its findings say "May contradict", never hold a ticket and never edit by themselves. See [training/](training/README.md).
- **Both directions.** New content is checked against old decisions, and a new decision against all existing content.
- **It learns your site.** "Both, keep them" and "Not a conflict" are remembered. After 30 answers it sets its own warning threshold.
- **Private.** Everyone sees only what they can open in Confluence and Jira. No data leaves Atlassian.
- **Safe for agents.** Agents can preview a change but cannot apply one. Superseding a decision needs a one-time code that the person confirms.
- **Accountable.** Every change to a decision is in an audit trail in which each entry is chained to the one before, so tampering shows.

| Forge building block | Used for |
|---|---|
| `confluence:contentBylineItem`, `jira:issueContext` | The warning where people work: under the page title and in the work item's sidebar |
| `confluence:contextMenu` | Select a sentence on a published page and choose **Check against decisions** |
| `confluence:globalPage`, `confluence:globalSettings` | The ledger; sensitivity and excluded spaces |
| Jira and Confluence events, Async Events | New and edited content is checked in seconds; a ticket that contradicts a decision gets one comment |
| `jira:workflowValidator` | Optional: hold a ticket until its conflict is settled |
| `rovo:agent`, ten `action`s, `rovo:mcp` | Ask in Rovo or from any MCP client |
| Teamwork Graph | Who stands behind a decision: teams, contributors, goals |
| Forge SQL, KVS, Async Events, triggers | Storage, resumable changes, background scanning |

<details><summary>Reliability details</summary>

- Work is idempotent by content hash; bursts of autosaves are merged; one job per page at a time; failed jobs retry with a limit.
- Scanning runs at about two pages a second to stay within Forge SQL limits. Deleted or archived content withdraws its decisions.
- A change runs one page per call, so it never meets the 25-second limit. The plan is stored on the server and can be undone for 30 days.
- The decision's own page is edited first. If you may not edit it, nothing else is touched. Pages are read again right before each write.
- If a bundled model cannot load, the app carries on with keywords and rules.
</details>

## Use it from a coding agent

```bash
claude mcp add --transport http stare-decisis https://mcp.atlassian.com/forge/381760a4-be77-4c7b-97ba-4db29d17040d
```

An admin first turns the tools on ([how](docs/JUDGES.md#use-it-from-claude-code-or-another-mcp-client)). The agent skill in
[skills/stare-decisis/SKILL.md](skills/stare-decisis/SKILL.md) tells an agent when to check, and when to stop and ask.

## Limits

- English only.
- It misses some conflicts, more often when a sentence only implies the disagreement. It is tuned to stay quiet rather than cry wolf.
- A change updates up to 100 sentences at a time. It edits page text and Jira summaries and descriptions, not comments.

## Development

Needs Node 24. Everything the app runs on, models included, is in this repository.

```bash
npm ci
npm test                  # unit tests
npm run eval              # the main evaluations, under a minute
npm run build             # bundles the code, both models and the runtime into out/; required before every deploy
```

To run it on your own site, install the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/), then `forge register`,
`forge deploy` and `forge install`.

| Folder | What is in it |
|---|---|
| `src/engine/` | Extraction, conflict rules, the counterfactual test and the edits. Pure functions, no Forge calls |
| `src/semantic/` | The two models: finding candidates, and the second reader |
| `src/index.js`, `src/rollout.js`, `src/db/` | Resolvers, events, agent actions; changing a decision everywhere; Forge SQL |
| `src/frontend/` | UI Kit screens |
| `eval/`, `test/`, `training/` | Evidence, unit tests, and how the second reader was trained |

The Marketplace edition for Confluence only is generated from this code by `tools/build-confluence-edition.py`.

Released under the [MIT licence](LICENSE). Bundled components keep their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). See also [PRIVACY.md](PRIVACY.md), [SECURITY.md](SECURITY.md) and [TERMS.md](TERMS.md).
