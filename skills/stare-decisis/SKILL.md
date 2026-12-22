---
name: stare-decisis
description: Check plans, designs, tickets and code changes against your team's recorded decisions before acting, using the Stare Decisis MCP server for Atlassian Confluence and Jira. Use it when about to choose a technology, vendor, policy, number or process, when asked "what did we decide about X", or before writing code from a plan.
---

# Stare Decisis: check before you build

Stare Decisis keeps a ledger of what a team decided in Confluence and Jira (ADRs, decision pages, tickets, comments) and
flags new work that contradicts it. This skill tells a coding or planning agent when and how to use it.

## Connect (once)

A site admin switches on the tools: Atlassian Administration → Apps → Sites → your site → Connected apps → Stare Decisis →
Details → **Tools: Expose tools to MCP-compatible apps → Enable tools**. Then add the server, for example in Claude Code:

```bash
claude mcp add --transport http stare-decisis https://mcp.atlassian.com/forge/381760a4-be77-4c7b-97ba-4db29d17040d
```

Sign in when prompted. The tools run as you and only return decisions from pages and issues you can open.

## When to use it

Use it **before** you:
- propose or pick a database, queue, cloud, vendor, framework, auth provider, deploy window, SLA, limit or retention period;
- turn a plan, design doc or ticket into code;
- say "we usually do X" or "we decided Y" without a source.

## How to use it

1. **Check the plan.** Call `check-statement` with the plan or the one sentence that makes the choice. Pass what you intend
   to do, in plain words ("Store customer invoices in a document database").
2. **Read the verdict.**
   - `CONFLICTS_WITH_EXISTING_DECISIONS`: **stop.** Tell the person what you were about to do, quote the earlier decision,
     give its source link, date and owner, and ask whether to change the plan or supersede the decision. Do not proceed.
   - `MAY_CONFLICT_READ_BOTH_SIDES`: no fixed rule applies, but a small model thinks the two sentences contradict each other. Read
     both, say what you think, and ask before you go on if you agree.
   - `NO_CONFLICT_FOUND`: nothing was found. That is not proof. Do step 3 for anything that matters.
3. **Look wider.** Call `search-decisions` on the one or two main topics, or `decision-brief` for "where do we stand on X".
   The check is quiet by design, so compare the results yourself and say so when you spot a clash it
   missed. Label that as your own assessment.
4. **Understand consequences.** `impact-of-decision` lists pages and tickets that still rely on what a decision ruled out.
   `list-open-conflicts` shows what already disagrees across the site.
5. **When the decision itself should change**, call `preview-decision-change` with the decision id and the new sentence. It lists
   every page and work item that still says the old thing, now and after. It changes nothing: a person applies it in the Decision
   Ledger (open the decision, **Change this decision**), where every edit can be undone.

## What you must not do

- **Never change the ledger on your own.** `propose-supersede` only previews. Call `confirm-supersede` **only** after the
  person has read the preview and clearly said yes, using the one-time code from that preview. `record-decision` only when
  asked to record a decision.
- Do not invent decisions. If nothing is found, say nothing was found, and that you may not be able to see everything the
  person's permissions hide.
- Cite every decision you rely on: the sentence, the source page or issue with its link, and the date.

## Reporting

Lead with the answer ("Stop: this contradicts ADR-012" or "No recorded decision conflicts"), then the evidence, then the
one next step. Keep it short.
