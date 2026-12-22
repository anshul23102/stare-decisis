# Evidence: what Stare Decisis gets right, and what it misses

Every number on this page was measured on 22 December 2026 with the code in this repository, unless it is marked as a first look. How the numbers
got here, with the dead ends, is in [HISTORY.md](HISTORY.md).

```bash
npm ci && npm test        # unit tests
npm run eval              # sections 1, 2 (exam 10), 4 and part of 5, under a minute
```

**Who wrote the tests.** We did, with the help of Claude, an AI assistant. Only section 3 uses text nobody wrote for us. *Sealed* means that a test was written
and hashed (`*.sha256`) before the version it judges, and scored once. After that it was studied, so a second score shows progress, not accuracy.

| Question | Result |
|---|---|
| [1. When a decision changes, are the right sentences edited?](#1-changing-a-decision-everywhere) | 17 of 17 updated, **0 of 19** others touched |
| [2. Are conflicts in everyday wording found?](#2-conflicts-in-everyday-wording) | Latest sealed exam: 26 of 33, with 6 false alarms in 81 |
| [3. Does it stay quiet on real documents?](#3-real-documents-749-python-enhancement-proposals) | **0** warnings in 15,294 sentences |
| [4. Does it see the same meaning in other words?](#4-meaning-not-keywords) | 8 of 10, keywords alone 2 of 10 |
| [5. Is it consistent, robust and fast?](#5-consistent-robust-fast) | 4,098 of 4,098 relations hold; about 1 ms against 20,000 decisions |
| [6. What happens on a live site?](#6-on-a-live-site) | The 5 planted conflicts in 640 pages and work items, nothing else |

## 1. Changing a decision everywhere

`node eval/change.mjs`

The danger is not missing a sentence. It is editing one that should stay. So the app puts the new value into each candidate and asks the conflict engine whether
*that* would contradict the old decision. Only then does the sentence follow the decision.

[`change.json`](change.json) holds 36 sentences written before the first run: 17 that follow a changed decision (other words, other units, other sentence
forms) and 19 that must not be touched (another plan, region or team, history, a different rule with the same number).

| | Updated correctly | Wrongly touched |
|---|---|---|
| First run, blind | 15 of 17 | **0 of 19** |
| Now, after fixing the two misses | 17 of 17 | **0 of 19** |

**Weak spot.** Some sentences follow a decision in completely different words, with no value to swap (`node eval/change-meaning.mjs`). Of 13 such sentences the
app points out 3, and it wrongly points at 0 of 24 others. It never edits these; it lists them for a person.

## 2. Conflicts in everyday wording

`node eval/exams.mjs` runs the exams the way *Check a draft* does: rules first, then the second reader, a small model we trained for this question
([`training/`](../training/README.md)). They were written to be hard: few sentences share a number or a product name with the decision.

First looks, each scored once with the version of that moment:

| Sealed exam | Conflicts found | False alarms |
|---|---|---|
| Unseen 4 | 20 of 32 | 4 of 44 |
| Unseen 5 | 12 of 26 | 2 of 31 |
| Unseen 6 | 15 of 32 | 3 of 46 |
| Unseen 7 | 20 of 38 | 5 of 56 |
| Unseen 8 | 18 of 38 | 3 of 60 |
| Unseen 9 | 28 of 38 | 7 of 80 |
| **Unseen 10 (latest)** | **26 of 33** | **6 of 81** |

**How to read it.** The app finds between half and four fifths of these conflicts, and wrongly flags 5% to 9% of the sentences that are fine. The exams differ in
difficulty, so the last row is not proof of a trend. This is why the second reader only says "May contradict", never edits and never holds a ticket.

Today the ten exams together, all studied by now, give 239 of 330 conflicts and 13 false alarms in 501. Read that as progress, not as accuracy.

**Does the trained model help?** On exam 6, sealed at the time, rules alone found 4 of 32 with no false alarm, and rules with the model found 15 of 32 with 3.
Three ready-made language-inference models gave several times the false alarms, so we trained our own ([details](HISTORY.md#0d-would-a-ready-made-language-inference-model-decide-better)).

**What we tried and dropped.** Two newer models that had to agree with each other looked better on the studied exams and lost on sealed exam 7 (18 of 38 with 6
false alarms, against 20 and 5). The simpler version stayed.

## 3. Real documents: 749 Python Enhancement Proposals

PEPs are real decision documents with an official status, and nobody wrote them for us ([source](https://github.com/python/peps), public domain).
Run with `PEPS_DIR=<peps>/peps`.

| Question | Result | Command |
|---|---|---|
| False warnings, each sentence checked against the decisions of all other PEPs | **0** in 15,294 sentences | `node eval/stress-peps.mjs` |
| Warnings from the second reader, on the odd-numbered PEPs (it was trained on even ones only) | **0** in 7,594 sentences | `node eval/stress-judge.mjs` |
| Status read correctly: in force, not decided, or no longer in force | **748 of 748** | `node eval/backtest-peps.mjs` |
| Decisions wrongly recorded from the 320 PEPs that are not in force | **0** (17 if the status is ignored) | the same |

**Weak spot.** Among the 428 PEPs in force, the app records a decision in only 27 (6%). PEPs are long essays, and the app records a decision only when it can name what
was chosen or ruled out. An earlier version recorded more, and half of it was noise.

## 4. Meaning, not keywords

`node eval/semantic-heldout.mjs`

"We will use PostgreSQL for the billing service" and "Customer invoices will be stored in a document database" share no words.

| Set | Keywords only | With the bundled meaning model | False alarms |
|---|---|---|---|
| Held out, run once with frozen settings (10 conflicts) | 2 | **8** | 0 of 20 |
| Used for tuning (15 conflicts) | 3 | 9 | 0 of 23 |

## 5. Consistent, robust, fast

| Check | Result | Command |
|---|---|---|
| Generated cases whose answer follows from logic: negating a decision reverses it, 2 weeks equal 14 days, and so on | 4,098 of 4,098 | `node eval/metamorphic.js` |
| 102 hostile pages: 100,000-character words, 5,000 paragraphs, 2,000 levels of nesting, null bytes | none fails, none takes over half a second | `node eval/fuzz.mjs` |
| 12,702 sentences built to slow down pattern matching | worst case 8 ms | `node eval/redos-probe.mjs` |
| One sentence against 20,000 decisions, rules only, on a laptop (Apple M2) | about 1 ms | `node eval/stress-peps.mjs` |

## 6. On a live site

Our demo site has 640 pages and work items, mostly Atlassian's own sample help centre. The background scan reports exactly the 5 conflicts planted by the sample
content, with no false alarm and no indexing error. Four earlier false alarms on that site led to new rules, so it is no longer a blind test. The latest one appeared only
after a decision was changed: *"We gave Globex a 14-day Enterprise trial in March"* was read as a new rule. One dated event in the past is now left alone, while *"We moved the billing service to
MongoDB in March"* is still flagged.

**Where the model failed.** The first live version let the second reader speak during background scans. It added 63 findings; we read 20 and nearly all were wrong. A few false alarms per
hundred hand-picked sentences become dozens on a whole site. So background scans use rules only, and the second reader speaks when somebody asks. An admin
can change this with the *Broad* setting.

## What these numbers do not show

- How often real teams would accept a warning. That needs real use.
- Accuracy on text from other companies: apart from section 3, we wrote the sentences.
- Any language other than English.
