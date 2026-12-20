# Engine evaluation (deterministic layer, no LLM)

Run: `node eval/run.js [extraction.json] [conflicts.json]`

| Set | Author | Extraction P / R | Conflict P / R | Notes |
|---|---|---|---|---|
| dev (30 + 14) | written with the engine | 100 / 100 | 100 / 100 | regression set |
| held-out 1 (80 + 40) | separate blind agent | first look 94 / 38 → now 100 / 100 | first look 100 / 22 → now 100 / 78 | used for tuning afterwards, no longer blind |
| held-out 2 (100 + 50) | second blind agent, different style | first look 90 / 52 → now 100 / 98 | first look 100 / 14 → now 91 / 45 | two tuning rounds after first look |

Honest reading: the rule layer is **precision-first** (few false alarms, which matters for a guardrail people must trust)
and recall-limited on contradictions that need world knowledge ("headcount freeze" vs "hire six engineers",
"lifting the holiday freeze"). Those go to the Rovo agent's semantic check, which reads the same ledger through our actions.
