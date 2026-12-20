# Precedent: demo video script (target 4:15, hard limit 5:00)

Record at 1440p or 1080p, browser zoom 110%, one Chrome window, notifications off. Use the demo site after "Load sample decisions".
Voiceover can be recorded separately and laid over. Keep the mouse slow, pause half a second after each click.

**Before recording, prepare:**
- Ledger loaded with sample content (15 decisions, 5 conflicts).
- A fresh, unpublished Confluence draft titled "Q1 platform plan" (for scene 5).
- Claude Code terminal already authenticated to the `precedent` MCP server (scene 7).
- Admin page "Connected apps → precedent" open in a tab (Runs on Atlassian badge, scene 8).
- Sample page titles end with a timestamp, e.g. "ADR-012: Datastore for the billing service (2026-12-20 19:45)". Either rename them before recording or keep the camera on the left part of the title.
- Do not click the source link of a Jira-sourced decision (e.g. CLSD-6) on camera until the browse-URL bug is fixed and redeployed: it currently points at api.atlassian.com, not the site.
- Scene 7 is already verified: `check-statement` returns REVERSAL against ADR-012 (score 0.84) from Claude Code.

| # | Time | On screen | Voiceover |
|---|---|---|---|
| 1 | 0:00–0:20 | Title card: **Precedent: decision memory for Confluence and Jira**. Then the ADR page "ADR-012: Datastore for the billing service", highlight the decision "PostgreSQL over MongoDB". | "Your team decided this three months ago: PostgreSQL over MongoDB for billing. It's written down, in an ADR. Now watch what happens when another squad forgets." |
| 2 | 0:20–0:45 | Open "Invoicing v2: technical design". Point at the byline **Precedent: 2 conflicts**. | "This design doc proposes MongoDB for invoices, and deploys on Fridays. Nobody searched for old decisions. They didn't have to. Precedent put the warning right under the page title." |
| 3 | 0:45–1:25 | Click the byline. Slowly show conflict card 1: "Here" quote, "Decided earlier" quote, ADR link, owner, reason "Chooses mongo, which an earlier decision ruled out". Scroll to card 2 (Friday deploys). Hover **Acknowledge** and **This replaces the old decision**. | "Each conflict shows both sides: what this page says, what was decided, where, by whom, and why it's flagged. You can acknowledge it, or, if this really is the new direction, mark the old decision superseded. Every change is audited." |
| 4 | 1:25–1:50 | Jira: open "Set up Azure AD SSO for the partner portal". Open the Precedent panel: conflict with "standardizes on Okta; Azure AD was ruled out". | "Same in Jira. This ticket rolls out Azure AD, but security ruled Azure AD out. Precedent reads issues and every comment, so a decision made in comment fourteen still counts." |
| 5 | 1:50–2:20 | Confluence draft "Q1 platform plan": type *"We will keep Jenkins as our CI system."* Publish. Wait, refresh: byline shows **Precedent: 1 conflict** (GitHub Actions decision, Jenkins retired). | "And it's live. I publish a plan that keeps Jenkins, and seconds later Precedent flags it against the decision that retired Jenkins. No buttons, no new habit: it runs on every page and ticket edit." |
| 6 | 2:20–3:05 | Rovo chat → agent **Precedent**. Ask "What have we decided about single sign-on?" Show quoted answer with links. Then "Mark the Okta SSO decision as superseded." Show the **preview** with effect and reason, and point at the confirmation code. Do **not** confirm. | "For questions, there's the Precedent agent in Rovo. It answers from the ledger with sources. And it can change things, but never silently. Asking it to supersede a decision gives a dry-run preview and a one-time code. Nothing changes until you confirm." |
| 7 | 3:05–3:30 | Terminal: Claude Code. Show `/mcp` → precedent connected. Ask "Check this plan against our decisions: move the billing service to MongoDB next sprint." Show the `check-statement` tool call and the reversal result. | "The same tools are an MCP server, so a developer's coding agent can check a plan against team decisions before writing a line of code." |
| 8 | 3:30–3:55 | Decision Ledger: stats row, search "billing", open a decision: chose/ruled-out tags, **Teamwork Graph** context (owner, teams, contributors), history. Quick cut to admin "Connected apps → precedent" with the **Runs on Atlassian** badge. | "The Decision Ledger keeps every decision current, with Teamwork Graph context on who's behind it. Detection runs entirely on Forge, with Forge SQL, queues and event triggers. No external services, no LLM costs: Precedent is eligible for Runs on Atlassian." |
| 9 | 3:55–4:15 | Slide: "Tested on 270 blind sentences · precision-first · Confluence + Jira + Rovo + MCP + Teamwork Graph". End card with app name. | "We tested it on 270 sentences written blind, and tuned it to avoid false alarms, because a guardrail people ignore is worthless. Precedent: what your team decided, in front of whoever's about to undo it." |

## Checklist against judging criteria
- **Technological implementation:** live detection on publish (scene 5), pipeline and storage named (scene 8), dry-run write flow (scene 6), MCP (scene 7).
- **Design:** native UI Kit surfaces in byline, issue panel and ledger; no new tool to learn.
- **Potential impact:** specific audience (software teams with ADRs), specific failure (silently reversed decisions), shown happening.
- **Innovation:** proactive guardrail inside the workflow instead of search; agents that act safely.
- **Presentation:** one story, problem shown before solution, under 4:30.

## Bonus prize timestamps to paste into Devpost
- Rovo agent: scene 6 (2:20–3:05)
- MCP: scene 7 (3:05–3:30)
- Teamwork Graph: scene 8 (3:30–3:55)
