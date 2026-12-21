# Engine evaluation (deterministic layer, no LLM)

Run: `node eval/run.js [extraction.json] [conflicts.json]`

| Set | Author | Extraction P / R | Conflict P / R | Notes |
|---|---|---|---|---|
| dev (30 + 14) | written with the engine | 100 / 100 | 100 / 100 | regression set |
| held-out 1 (80 + 40) | separate blind agent | first look 94 / 38 → now 100 / 100 | first look 100 / 22 → now 100 / 78 | used for tuning afterwards, no longer blind |
| held-out 2 (100 + 50) | second blind agent, different style | first look 90 / 52 → now 100 / 96 | first look 100 / 14 → now 90 / 41 | two tuning rounds after first look, then real-world fixes |

| real-world (100) | sentences the deployed engine had flagged on the Codegeist demo site's seeded help-centre content (fictional bank "Tally") | precision 3% → 33%; the remaining "errors" are customer policy lines ("We do not accept Swift payments") | n/a | collected after the first site-wide backfill; precision-only, since every row was a prior positive |

The real-world set is the most important one: the first site-wide run turned help-centre instructions ("Then go to Accounts tab", "we keep your money safe") into decisions. Fixes: second-person and instructional sentences are skipped, generic verbs ("keep", bare "go to") are no longer cues, capitalised words are no longer treated as people, decision headings are narrower. Held-out 2 after these fixes: extraction 100 / 96, conflicts 90 / 41.

Honest reading: the rule layer is **precision-first** (few false alarms, which matters for a guardrail people must trust)
and recall-limited on contradictions that need world knowledge ("headcount freeze" vs "hire six engineers",
"lifting the holiday freeze"). Those go to the Rovo agent's semantic check, which reads the same ledger through our actions.
