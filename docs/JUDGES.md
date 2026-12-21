# Judges' guide: Stare Decisis, ten minutes, one journey

Stare Decisis keeps a ledger of what your teams decided in Confluence and Jira, and warns, in the page or ticket where the
mistake would happen, when new work contradicts an earlier decision. It needs no setup and no external service.

**Needs:** an Atlassian Cloud site with Confluence and Rovo enabled, and a site admin (Jira is optional and recommended).
**Install:** [installation link](https://developer.atlassian.com/console/install/381760a4-be77-4c7b-97ba-4db29d17040d?signature=AYABeNAarBhbi2RNN0F1qAEamCwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQfXg1d%2FeK1ZR2hNBHn2qIAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDF1IZhIqLPO1UW6C5QIBEIA77rN7tUJrJ9vOQ7K%2Fq97qeUCerMoaSTtDa7bStINErQDmrzt3E%2FVxcjvmV%2FhFbxyaEz%2FrHI9wFXnMjCgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgENcxGqnt%2FeYJ2XgxYe3NHuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMBgblo5hZvVkNLZ1eAgEQgDtqYAppa2LlQoRGh1Qs2vQ9BbHcpW2hlchHOtef4lOUpIsQacv4yrOxL29Xe8JigyrgR%2BEb4cUWxutmdwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWi7n6KbaZZN9l8gzSw9U4YAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz9gx65aSgNnj%2FAXDACARCAOwkMhgJ%2BNxBOeuhruQgoepjy97sx1y1h%2Ff2BdFBLIaIGVF%2FAVJk5dKc51CcLJ7VfJDTmOZld8waC8JEPAgAAAAAMAAAQAAAAAAAAAAAAAAAAACorGFXPecF5mn6qg4Xyvpb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLHB%2FjJ5%2F6TKy80vSOouhJBHwF1wJAU4i%2F5fhGUn2hNsjXjfK%2FCBIp48QF%2FJ3uDc6fPAThTR1Y3P8LRlNw4RUyNV2g%3D&product=confluence&product=jira) (choose Confluence and Jira; they connect to one installation).
**Category:** Apps for Business Teams. **Bonus prizes:** Best Agents (Rovo), Best app with Atlassian MCP, Best apps with
Teamwork Graph integration, Best Marketplace published app.
**App ID:** `ari:cloud:ecosystem::app/381760a4-be77-4c7b-97ba-4db29d17040d`

> **Right after installing:** the app scans your whole site in the background at about two pages a second (roughly 10 minutes for 650 pages). Open the Ledger straight away and load the sample (step 1); it appears within about 30 seconds. Questions put to the Rovo agent or the MCP tools can say "nothing found" until the first scan reaches the relevant pages, so give a fresh install a few minutes if you start there. The Ledger's *Pages and issues checked* counter shows the progress.

## The golden journey

1. **Load the sample.** Confluence → Apps → **Decision Ledger** → *Decisions* tab → **Add sample content**. A progress bar
   runs for about 30 to 60 seconds. It creates **5 Confluence pages and 3 Jira work items** in your first space and project,
   as you.
   The sample adds **15 decisions** and **5 conflicts**: MongoDB versus the PostgreSQL ADR, Friday deploys, Azure AD
   versus the Okta standard, a 30-day trial versus the 14-day rule, and Jenkins versus GitHub Actions. The inbox may list one
   conflict twice, once from each side (for example Azure AD), so expect 5 to 6 rows. The header also counts any other
   decisions already on your site.
2. **Needs attention tab.** Each row shows both sides, a confidence label and the next step. Click **Known, keep it** on
   one and **Not a conflict** on another. Click **Why?** on any row to see how the engine got there: what each side says,
   whether they share a topic, which rule fired, and the checks that could have cleared it. The *Health* tab then shows how
   your reviews were counted.
3. **See it where people work.** Open the page *Invoicing v2: technical design*. The byline under the title reads
   *Stare Decisis: 2 conflicts*; click it for the earlier decision, who owns it, and the reason.
4. **Check a draft** (*Check a draft* tab). Paste: `Customer invoices will be stored in a document database.` It shares no
   words with the PostgreSQL ADR and is still flagged against it, because the bundled model understands that invoices are
   billing and MongoDB is a document database. Then paste `Customer invoices are kept in a relational database.` It is not
   flagged against the ADR (PostgreSQL is relational); the only thing it flags is the *Invoicing v2* page, which already
   says MongoDB. Finally try a tentative draft, `Maybe we could store invoices in MongoDB.` It appears only as a blue
   *lower confidence, worth a look* hint, never as a warning.
5. **Jira.** Open the work item *Extend Enterprise trial length*. The *Stare Decisis* panel shows the conflict with the
   14-day rule.
   Optional: the *Decisions* tab has **Export as Markdown** (a table of decisions with source links), and the *Health* tab
   lists decisions that have not changed for over a year.
6. **Ask the agent.** In Rovo chat choose **Stare Decisis** and ask: *What needs attention?* then *Where do we stand on our
   single sign-on choice?* then *What is at risk if we keep the billing database decision?*
7. **Use it from a coding agent (MCP).** Atlassian Administration → Apps → Sites → your site → Connected apps → *Stare
   Decisis* → Details → **Tools: Expose tools to MCP-compatible apps → Enable tools**. Then add the server in an MCP client,
   for example `claude mcp add --transport http stare-decisis https://mcp.atlassian.com/forge/381760a4-be77-4c7b-97ba-4db29d17040d`.
   A ready-made agent skill, [skills/stare-decisis/SKILL.md](../skills/stare-decisis/SKILL.md), tells a coding agent when to
   stop and ask. Nine tools are exposed: `search-decisions`, `check-statement`, `list-open-conflicts`, `get-decision`, `decision-brief`,
   `impact-of-decision`, `propose-supersede`, `confirm-supersede`, `record-decision`. Ask it: *where do we store invoices?*

## What it writes, and how to remove it

- It writes only the sample pages and work items (as the person who clicked) and its own Forge storage.
- Changes to the ledger from the agent or MCP always show a preview first and need an explicit confirmation code.
- **Remove it:** *Decisions* tab → **Remove sample content** (click twice: pages go to the Confluence trash, the three work
  items are deleted). Uninstalling the app removes its stored data.

## Good to know

- After a quiet period, the first meaning-based check takes a few extra seconds while the bundled model loads.
- The model (all-MiniLM-L6-v2, 8-bit) runs inside the app. No data leaves Atlassian; no Forge LLM is called.
- Warnings are tuned to be quiet rather than noisy. Evidence, including real-data numbers, is in
  [eval/RESULTS.md](../eval/RESULTS.md).
- **AI tools used to build this:** Claude (Anthropic), through Claude Code, for design, code and tests. The app itself
  contains no generative model.
