# Judges' guide: Stare Decisis in ten minutes

**Change a decision once, and every Confluence page and Jira ticket that repeats it follows.**

**Watch first:** [the demo video, 3:48](https://www.youtube.com/watch?v=dVWnLXnZBFc)
**You need:** an Atlassian Cloud site with Confluence and Jira, and a site admin. It needs one Jira project that is not a service desk.
**A brand-new site has no Jira project.** Create one first: in Jira's sidebar, **+** next to *Spaces* (Jira's new name for projects) → **Kanban**. The defaults are fine.
Rovo is only needed for the Rovo agent and the MCP tools.
**Install:** [installation link](https://developer.atlassian.com/console/install/381760a4-be77-4c7b-97ba-4db29d17040d?signature=AYABeNAarBhbi2RNN0F1qAEamCwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQfXg1d%2FeK1ZR2hNBHn2qIAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDF1IZhIqLPO1UW6C5QIBEIA77rN7tUJrJ9vOQ7K%2Fq97qeUCerMoaSTtDa7bStINErQDmrzt3E%2FVxcjvmV%2FhFbxyaEz%2FrHI9wFXnMjCgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgENcxGqnt%2FeYJ2XgxYe3NHuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMBgblo5hZvVkNLZ1eAgEQgDtqYAppa2LlQoRGh1Qs2vQ9BbHcpW2hlchHOtef4lOUpIsQacv4yrOxL29Xe8JigyrgR%2BEb4cUWxutmdwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWi7n6KbaZZN9l8gzSw9U4YAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz9gx65aSgNnj%2FAXDACARCAOwkMhgJ%2BNxBOeuhruQgoepjy97sx1y1h%2Ff2BdFBLIaIGVF%2FAVJk5dKc51CcLJ7VfJDTmOZld8waC8JEPAgAAAAAMAAAQAAAAAAAAAAAAAAAAACorGFXPecF5mn6qg4Xyvpb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLHB%2FjJ5%2F6TKy80vSOouhJBHwF1wJAU4i%2F5fhGUn2hNsjXjfK%2FCBIp48QF%2FJ3uDc6fPAThTR1Y3P8LRlNw4RUyNV2g%3D&product=confluence&product=jira). Press **Get app**, choose your site, and **tick Jira** (it is not ticked by default). It takes about a minute.
**Category:** Apps for Business Teams. **App ID:** `381760a4-be77-4c7b-97ba-4db29d17040d`

> After installing, the app scans your site in the background, about two pages a second. You do not have to wait for the scan: start with step 1.
> The very first open sets up the app's database. It took under 30 seconds on a new site; if the page asks you to reload, do. If Atlassian asks you to allow access, accept.

## The main journey (five minutes)

1. **Load the sample.** Confluence → Apps → **Decision Ledger** → **Load sample decisions**. If your site already has decisions, that button is not there:
   use *Decisions* tab → **Add sample content** at the bottom. If it says the Jira tickets were skipped, create the Jira project above and press **Add sample content** again. In about a minute it
   creates **8 pages in your first shared space and 4 work items in a Jira project** (a business one if you have it), as you. They hold **8 decisions** and **5 conflicts**: trial length,
   discounts, support response time, contract signing, and one from engineering.
   Your own site's decisions are counted too.
2. **Needs attention.** The first card shows *"Enterprise trials are capped at 14 days"* and *"...will be extended to 30 days"*.
   The buttons name the two values. Click **The newer one: 30 days**.
3. **Check the wording.** The app proposes *"Enterprise trials are capped at 30 days"*. Click **Show what will change**.
4. **See every edit first.** The decision itself, and three sentences that repeat it:
   - Sales playbook: *"Every Enterprise trial lasts 14 days"*
   - Customer onboarding checklist: *"...end after **two weeks**"*, the same rule in other words
   - Jira work item *Prepare the trial for Acme*: *"a 14-day Enterprise trial"*

   At the end it says what it leaves alone on purpose, and why. Click **Change the decision and 3 sentences**. *Need attention* goes down by one, and *Sentences corrected* up by 4.
5. **Open the page *Sales playbook: Enterprise deals*.** The Enterprise sentence says 30 days. *"Starter trials run for 14 days"* and *"We gave
   Globex a 14-day Enterprise trial in March"* are untouched: another plan, and history.
6. **Undo.** Ledger → *Decisions* → open *"Enterprise trials are capped at 30 days"* → **Undo everything**. Pages, ticket and decision are back.

## Now try it with your own words (one minute)

Nothing above is a fixed path. Create a Jira ticket in any project that is not a service desk, with a sentence of your own that breaks one of the sample rules, for example
`We will give Hooli a 40% discount because they are a new customer.` or `Enterprise trials will run for six weeks.`

Within about 20 seconds (longer the first time) the app leaves **one comment on the ticket**, for its reporter: *"This ticket says something different from a decision that was already made. Which one is
right?"* Nobody had to open a chat or a dashboard. Settle it from *Stare Decisis* in the ticket's right-hand sidebar (it starts collapsed), and the comment changes to *"Settled"*.

## More to try

- **Keep the earlier decision instead.** On the MongoDB card click **The earlier decision: PostgreSQL**. It shows the corrected sentence, and warns that the
  reason given in it ("because the document model fits") no longer fits. Apply it, or cancel.
- **Where people work.** Open the page *Support handbook: Enterprise customers* and click *Stare Decisis: 1 conflict* under its title. In Jira, open *Extend
  Enterprise trial length* and expand *Stare Decisis* in the right-hand sidebar. Jira remembers that it is open, so it then shows on every work item of the project.
- **Check a sentence where you read it.** On any published page, select a sentence, click **···** in the small toolbar that appears and choose **Check against decisions**.
  The first check after a quiet period takes a few seconds longer.
- **Change your mind.** After **Both, keep them** or **Not a conflict**, click **Undo**.
- **Meaning, not keywords.** *Check a draft* tab: click one of the example sentences, or paste `Customer invoices will be stored in a document database.` It is flagged against the PostgreSQL
  decision although they share no words. `Customer invoices are kept in a relational database.` is not flagged against that decision; it only
  points at the *Invoicing v2* page, which says MongoDB.
- **Why?** on any card shows which rule fired and what could have cleared it.
- **Ask Rovo.** Click **Ask Rovo** in the ledger, then ask: *What would change if Enterprise trials were capped at 30 days instead of 14?* or
  *Where do we stand on discounts?*

## Use it from Claude Code or another MCP client

1. Atlassian Administration → Apps → Sites → your site → Connected apps → *Stare Decisis* → Details → *Tools: Expose tools to MCP-compatible apps* →
   **Enable tools**. If your client lists no tools, switch them off and on once.
2. `claude mcp add --transport http stare-decisis https://mcp.atlassian.com/forge/381760a4-be77-4c7b-97ba-4db29d17040d`, then sign in.
3. Ask: *Does moving billing to MongoDB contradict anything we decided?*

Ten tools: `search-decisions`, `check-statement`, `list-open-conflicts`, `get-decision`, `decision-brief`, `impact-of-decision`, `preview-decision-change`,
`propose-supersede`, `confirm-supersede`, `record-decision`. Previews never change anything. Superseding needs a code that you confirm.

## Hold a Jira ticket until its conflict is settled (optional)

In a company-managed Jira project, add the validator **No open decision conflicts (Stare Decisis)** to a workflow transition. *Renew the Initech
contract* then cannot be closed until someone answers "Which one is right?".

## What it writes, and how to remove it

- It edits pages and work items only when you click, as you, and only the sentences it showed you.
- By itself it writes one thing: a single comment on a ticket that starts to contradict a decision. It quotes nothing, because a person who can read the ticket may not be allowed
  to read the other page. It never comments on service desk or finished tickets, or while it scans a site. Switch it off under Confluence administration → *Stare Decisis settings*.
- *Decisions* tab → **Remove sample content** (click twice) moves the sample pages to the trash and deletes the four work items (their comments go with them). Uninstalling the app
  removes its data.

## Good to know

- After a quiet period the first check takes a few extra seconds while the built-in model loads.
- No data leaves Atlassian, and there is no generative model in the app. The Rovo agent uses Atlassian's own.
- "May contradict a decision" comes from a small model we trained ourselves. You see it when you check a draft or ask the agent. It never holds a ticket and never edits; firm warnings come from rules.
- Accuracy, including the weak spots: [eval/RESULTS.md](../eval/RESULTS.md).
- **AI tools used to build it:** Claude (Anthropic) through Claude Code, for design, code, tests and documentation.
