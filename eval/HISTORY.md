# Development history of the evaluations

This is the diary: what was measured at each step while the engine was built, including dead ends. Its numbers belong to the version of that day.
**Current numbers are in [RESULTS.md](RESULTS.md).**

## Engine evaluation (deterministic layer, no LLM)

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

## Earlier evidence page, as it grew

Everything here can be re-run from this repository. Numbers are reported as measured, including the weak ones. Where a
test set was written by the authors, that is said plainly.

## 0. Changing a decision everywhere: does it touch only the right sentences? (`node eval/change.mjs`)

When a decision changes, the app looks for sentences that repeat the old one. The danger is not missing one, it is editing one it should not.
For each candidate it runs a counterfactual test: put the new value into the sentence and ask the conflict engine whether *that* would
contradict the old decision. Only then does the sentence follow the decision.

[`eval/change.json`](change.json) holds 36 sentences written before the first run: 17 that follow a changed decision (in other words, other units,
other sentence forms) and 19 that must not be touched (another plan, region or team, history, a different rule with the same number).

| | Updated correctly | Wrongly touched |
|---|---|---|
| First run, blind | 15 of 17 | **0 of 19** |
| After fixing the two misses (no longer blind) | 17 of 17 | **0 of 19** |

On the live site the change "14 days → 30 days" updated the playbook, the onboarding checklist ("two weeks") and a Jira ticket, left two other
"14-day" sentences on the same playbook page alone, and **Undo everything** restored the decision, the ticket and the conflict list.

## 0b. Everyday business wording (`node eval/business.mjs [set] --page`)

Sales, support, HR, finance and legal sentences, run as page scanning runs them: rules plus the bundled model.

| Set | Conflicts found | False alarms | How to read it |
|---|---|---|---|
| Tuning | 19 of 19 | 0 of 18 | The engine was improved on it: coverage, not accuracy |
| Unseen 1 | 31 of 35 | 0 of 35 | Written unseen, then studied |
| Unseen 2 | 25 of 30 | 0 of 36 | Written unseen, then studied |
| Unseen 3 | 20 of 28 | 3 of 32 | Scored once when written: these are the first-look numbers |

These are the rules before the second reader existed. The current, harder test is in 0c.

## 0c. The second reader: a small model trained for this one question (`node eval/judge.mjs <sets>`)

Rules cannot know every way to disagree. So the app carries a second small model (34 MB, 8-bit, about 30 to 45 ms a pair on a laptop) that reads a sentence and a
decision together and answers: different matter, agrees, or contradicts. We trained it on a laptop, first on a public set of human-labelled sentence pairs (MultiNLI),
then on business rules ([`training/`](../training/README.md)). It only reads pairs the rules left open. Its finding says "May contradict a decision", never holds a Jira
ticket and never edits anything by itself.

Each exam was written and hashed before the training round it tests, and scored once:

| Sealed exam | Rules alone | Rules + second reader | False alarms, rules | False alarms, both |
|---|---|---|---|---|
| Unseen 4 (first model, round 1) | 10 of 32 | 20 of 32 | 3 of 44 | 4 of 44 |
| Unseen 5 (first model, final) | 4 of 26 | 12 of 26 | 1 of 31 | 2 of 31 |
| Unseen 6, first model | 3 of 32 | 10 of 32 | 0 of 46 | 1 of 46 |
| **Unseen 6, current model** | 4 of 32 | **15 of 32** | 0 of 46 | 3 of 46 |

How to read it: on the same sealed exam the current version finds half as many again as the version before it, for two more false alarms. At an equal number of false
alarms (one) it finds 13 against 12, so on this small exam part of the gain comes from speaking a little earlier. **More than half of the conflicts are still
missed.** The exams were written to be hard: everyday rules in which few sentences share a number or a product name with the decision.
They were written by us, with the help of an AI assistant.

### Fewer false alarms: the second reader also checks the rules (`node eval/exams.mjs`)

Four more exams (7 to 10) were sealed and scored once for the version shipped before (5.29.0) and once for the version of that moment:

| Sealed exam | 5.29.0: found | 5.29.0: false alarms | New version: found | New version: false alarms | What the new version was |
|---|---|---|---|---|---|
| Unseen 7 | 20 of 38 | 5 of 56 | 18 of 38 | 6 of 56 | two newly trained models that had to agree: **dropped** |
| Unseen 8 | 19 of 38 | 3 of 60 | 18 of 38 | 3 of 60 | old model, corrected rules: a tie |
| Unseen 9 | 27 of 38 | 7 of 80 | 28 of 38 | 7 of 80 | more corrected rules: a tie |
| **Unseen 10** | 27 of 33 | 7 of 81 | **26 of 33** | **6 of 81** | the second reader may clear a rule's warning |

Exam 9 showed why correcting rules one by one did not carry over: 5 of its 7 false alarms came from rules that saw matching wording about different things
("lends films for one week", "lends laptops for three days"). So a warning that rests on an amount or a permission is now dropped when the second reader is
at least 97% certain that nothing contradicts. Named tools, days and regions stay with the rules, because the model does not know that choosing one tool excludes another: with
a say over those it would have hidden 7 real conflicts in our other sets, two of them in our own demo.

On unseen text the gain is small: one false alarm fewer and one conflict fewer. Over all ten exams the current version finds 239 conflicts with 13 false alarms, against
238 with 25 for 5.29.0, but most of those sentences were studied while improving it, so read that as progress and not as accuracy.

A larger check, on 39 rule families held back from training (200 contradictions, 1,350 look-alikes that do not contradict), the model alone:

| | Contradictions found | Look-alikes wrongly flagged |
|---|---|---|
| First model, at its setting (0.95) | 67 of 200 | 78 of 1,350 |
| **Current model, at its setting (0.93)** | **88 of 200** | **13 of 1,350** |

These families were used to choose between models, so they are not sealed, but no wording of them was trained on.

Exams 1 to 5 together, all studied by now (coverage, not accuracy): the version before found 119 of 151 with 7 of 178 false alarms, the current one 129 of 151 with 0.

On 2,674 sentences from real documents (odd-numbered PEPs; training used only even ones) the second reader raised **0** warnings
(`node eval/stress-judge.mjs 0.34`).

**Where it failed: watching a whole site by itself.** The first live version also let it speak during background scans. On our demo site
(642 pages and work items, mostly Atlassian's own sample help-centre content) the rules found the 5 planted conflicts and nothing else. The second reader
added 63 findings. We read 20 of them: nearly all were wrong ("Log in to your Tally account" against "We do not offer joint accounts"). A few false alarms per hundred
hand-picked pairs become dozens when thousands of ordinary sentences are read, and the PEP test above did not show it. So background scans now use the rules only,
and the second reader speaks when somebody asks: *Check a draft*, Rovo, or an MCP client. An admin can turn it on for scans with "Broad". It also skips steps of a guide.
Of the 21 wrong warnings we could recover from that scan, the first model repeats 19 and the current one 6 (3 of the 6 are steps of a guide, which the app skips anyway).

**Where it does not help much:** sentences that follow a decision in completely different words, when that decision is changed
(`node eval/change-meaning.mjs`). Rules point out 1 of 13, both together 3 of 13, with 0 of 24 others wrongly shown. These are only listed for a person, never edited.

## 0d. Would a ready-made language-inference model decide better?

Three small NLI models that fit in a Forge app (100 MB limit) were tried as a second judge on the business sets (112 conflicts, 121 others), against
95 found and 3 false alarms for the rules plus the meaning model:

| Model | Best results when added | Cost |
|---|---|---|
| nli-deberta-v3-xsmall (87 MB) | 104 found, 13 false alarms | 39 ms a pair |
| nli-MiniLM2-L6-H768 (83 MB) | 98 found, 6 false alarms, up to 105 found, 35 false alarms | 58 ms a pair |
| mobilebert-uncased-mnli (27 MB) | 99 found, 10 false alarms, up to 108 found, 50 false alarms | no licence stated |

Each buys a few more finds with several times the false alarms. That is why we trained a smaller one for this question only (0c), and why the rules still decide first.

## 1. Real data nobody wrote for us: 748 Python Enhancement Proposals

PEPs are real decision documents with an official lifecycle. [`eval/backtest-peps.mjs`](backtest-peps.mjs) lays each
one out like a Confluence decision page (Status / Owner table on top, prose below) and asks what Stare Decisis records.
Source: https://github.com/python/peps (public domain). Run: `PEPS_DIR=<peps>/peps node eval/backtest-peps.mjs`.

| Question | Result |
|---|---|
| Lifecycle of each PEP read correctly (in force / not decided / no longer in force) | **748 of 748** |
| "Decisions" a flat sentence reader records from PEPs that are *not* in force (rejected, withdrawn, superseded, draft, deferred: 320 PEPs) | 113 |
| Same, with the structure reader | **0** |
| In-force PEPs (428) where at least one decision is recorded | 120 (28%), 165 decisions in total |

The first run read 711 of 748: it did not know the statuses *Deferred* and *Provisional*, and 14 decisions leaked in from
deferred proposals. The vocabulary was fixed and tests were added from the real values. The 28% is an honest limit: PEPs
are long essays, and the engine records a decision only when it can name what was chosen or ruled out. It is tuned to
stay quiet rather than guess.

## 2. Meaning, not keywords: restatements that share no key words with the decision

A decision such as "We will use PostgreSQL for the billing service" and a draft such as "Customer invoices will be
stored in a document database" have no words in common. [`eval/semantic-heldout.mjs`](semantic-heldout.mjs) holds
10 decisions, each with a conflicting restatement, an agreeing restatement, and 10 look-alike distractors. It was run
**once, with the settings frozen**, after the thresholds had been tuned on a different set
([`eval/semantic-tuned.mjs`](semantic-tuned.mjs)).

| Set | Keyword search | With the bundled embedding model | False alarms (agreeing / unrelated) |
|---|---|---|---|
| Held-out (10 conflicts) | 2 found | **8 found** | 0 / 10 and 0 / 10 |
| Tuned (15 conflicts) | 3 found | 9 found | 0 / 13 and 0 / 10 |
| Combined | 5 of 25 | **17 of 25** | 0 of 43 negatives |

Both sets were written by the authors, so treat them as evidence, not a guarantee. On the live demo site the same draft
("Customer invoices will be stored in a document database.") was **not flagged** by the keyword engine and **is flagged**
by the semantic one, against ADR-012.

One real false alarm was found and fixed on live data: a help-centre line about card-dispute limits (120 days) was
flagged against "Enterprise trials are capped at 14 days", because both sounded like "time limits in days". Number
conflicts now need shared words or very strong similarity.

## 3. Generated relations: 4,098 cases, no human labels

[`eval/metamorphic.js`](metamorphic.js) generates cases whose correct answer follows from a rule: negating a decision
must reverse it, paraphrases must give the same option, hedged text must not be a decision, 2 weeks must equal 14 days,
and so on. **All 4,098 hold** (and fail the test suite if one breaks). Building it found real bugs, since fixed: "Go" and
"Teams" were deleted as everyday words, weeks and days were never compared, and "we have now decided" was not read as a
decision.

## 4. Written-from-scratch held-out sentences

[`EVAL.md`](../EVAL.md) reports the earlier blind sets: extraction 100% precision / 98% recall, conflicts 91% precision
/ 45% recall. Recall is low on purpose: a guardrail that cries wolf gets ignored.

## 5. The learning loop's promise, checked by simulation

Every "Both, keep them" and "Not a conflict" is a labelled example. [`src/engine/learn.js`](../src/engine/learn.js) picks
the warning threshold so that false alarms stay under a chosen rate with stated confidence (exact binomial bound,
fixed-sequence testing). `test/learn.test.js` simulates 60 sites and checks the promise holds on fresh data. It needs 30
reviews before it speaks; until then the Health tab says how many are missing.

## 6. On a live site

642 pages and issues scanned with no indexing errors. After the 22 December engine update the inbox holds 5 conflicts, exactly the five
planted by the sample content; three earlier false alarms on the site's own help-centre pages were removed by a new rule. Scans run at about 70 pages a
minute within Forge SQL's per-installation limits.

## What these numbers do not show

- No test here measures how often real teams would accept a warning; that needs real use.
- The semantic sets are small and author-written. The PEP run checks lifecycle reading, not the full conflict engine.
- Conflict recall on ordinary prose is modest by design.

## Blind probe 3 (rules engine only, no meaning layer)

`node eval/probe-blind3.mjs`: a fresh ledger of 10 decisions and 36 new sentences written before running (agreements, other scopes,
tiers, questions, hedges, past tense). First run: 27 of 36 as expected. It exposed two real defects, both fixed with tests
(`test/scope.test.js`):

- **False alarm:** "Free customers get a response within 48 hours" was flagged against the Premium 4-hour rule. The engine now treats
  different plans or audiences as different rules when both sides name one (a group named only as an exception does not count).
- **Miss:** "kept for 30 days" was not matched with "retained for 90 days"; retention verbs are now one concept.

After the fixes: 29 of 36. The remaining differences are two debatable labels (a stricter minimum, a faster promise: flagging a change
to a decision is defensible) and five phrasings that need meaning or hedging ("should expose a GraphQL endpoint", "rewritten in Flutter"),
which the precision-first design leaves to the semantic layer. Held-out set 2 moved from precision 90.9 / recall 45.5 to 91.7 / 50.0;
the author sets stay at 100%, and all 4,098 metamorphic relations hold.

### Update: hedged phrasings

- Hedged or tentative drafts ("maybe we could store invoices in MongoDB") are now compared when someone explicitly runs *Check a draft*
  or asks the agent, but only as a separate "lower confidence, worth a look" block. They can never be a firm flag, and page scanning
  still ignores tentative talk, so there is no new noise on content nobody asked about. On seven hedged drafts, three surface as
  hints and none as a warning; questions ("what if we used...?") and conditionals ("if we ever need...") stay silent on purpose.
- Mobile frameworks are one concept family, so "rewritten in Flutter" is caught against "built with React Native".
- A number clash now needs a shared topic word, not just a shared generic verb: "Backups are kept for 30 days" no longer scores against
  "Logs are retained for 90 days" (found while measuring; the first attempt, treating retention verbs as stop-words, lost a real held-out
  conflict and was replaced by this narrower gate).
- Blind probe 3 is now 30 of 36; held-out set 2 stays at precision 91.7 / recall 50.0; author sets 100%; 4,098 relations hold; 120 tests.

## Would a better embedding model help? (bge-small-en-v1.5 against the bundled all-MiniLM-L6-v2)

`node eval/model-compare.mjs <assetsDir> <mean|cls>`, one model per run. Threshold-free: the app's similarity thresholds were tuned for
MiniLM and would unfairly handicap another model, so this measures separation instead. AUC is the chance that a related pair is more
similar than an unrelated one; recall@1 is how often the right decision is the nearest. The 20-case "blind" set and its 20 unrelated
sentences were written before anything was scored; "tuned" and "heldout" are the earlier sets.

| Set (cases) | MiniLM AUC | bge-small AUC | MiniLM recall@1 | bge-small recall@1 |
|---|---|---|---|---|
| heldout (10) | 0.906 | 0.894 | 6/10 | 6/10 |
| tuned (15) | 0.849 | 0.832 | 10/15 | 10/15 |
| blind (20) | 0.985 | 0.984 | 17/20 | 17/20 |

Result: no gain. The two models separate related from unrelated sentences equally well, and bge-small's similarities are compressed
into a narrow band (unrelated pairs average 0.5 to 0.65 against 0.08 to 0.3), so every threshold would need re-tuning for no benefit.
The model stays. The limit on these tasks is not the embedding, it is deciding whether two related statements actually disagree, which
is the job of the rule layers and the per-site learned threshold. Fine-tuning was not attempted: there are no labelled conflict pairs
beyond the evaluation sets themselves, and synthetic ones would teach the templates, not the domain.

## Stress test on real prose: all 749 Python PEPs (`node eval/stress-peps.mjs`)

Every PEP is laid out as a Confluence decision page. The ledger is whatever decisions the engine reads from the PEPs in force, then
every checkable sentence of every PEP (15,147) is checked against it, skipping findings against the same PEP.

**Speed and scale** (Apple M2, one thread): median 0.08 to 0.39 ms per sentence, p99 under 1 ms, and a lookup against a ledger of
20,000 decisions takes 1.1 ms. Memory stays near 130 to 205 MB. Throughput is not the limit.

**Accuracy: this found a real weakness.** The benchmarks above are clean, short enterprise sentences. Real design documents are
narrative, and our pattern cues matched them loosely. First run: the ledger held 166 "decisions", most of them narrative noise
("the idea ... is not new and was rejected in 2005" recorded as ruling out Python), and **all 25 randomly sampled flags out of 66 were
false alarms**. The earlier near-perfect numbers do not carry over to prose like this, and the sample reading is what showed it.

**What fixed it** (each change measured against every other benchmark; the first, blunt attempt, a global "must name a known
technology or number" gate, cut recall on real decisions from 97.5% to 72.5% and was dropped):
- Per-cue tally: five loose cues produced 145 of the 166 PEP matches and only 10 of the real decisions in our test sets. Those cues now
  need a short, specific subject (not a clause), no "this PEP / this document" opening, and a modest sentence length; "was set /
  changed / updated" counts only when it says to what.
- Text with markup roles (`:pep:`8107``) is documentation, not a decision.
- An option made of ordinary words ("pep change") can reverse a decision only when the two statements are plainly about the same
  subject; named technologies (MongoDB, Okta) are unaffected.

**After:** ledger 46 decisions, **1 flag in 15,147 sentences** (0.07 per 1,000) instead of 66. Author sets still 100%, held-out
extraction recall 97.5% and 96.0%, held-out conflict precision 100% and 91.7%, 4,098 of 4,098 relations hold, and the demo
content extracts identically (109 of 109 lines). 134 tests, including regression cases taken from the PEPs (`test/narrative.test.js`).

**What is still true:** the ledger from PEPs still holds a few junk entries ("This code now runs successfully"), and conflict recall on
ordinary prose remains modest by design. The precision-first stance is the product's answer: a warning that cries wolf is ignored.

### Update: second pass on the PEP stress test

A per-cue tally of what was left showed four more patterns: "changes" used as a noun ("Pull changes to avoid a race"), document meta
("Throughout this specification, we will use the term ..."), history stated as fact ("were deprecated since then"), and code or
parentheticals. Each is now a precise guard with its real example as a test (`test/narrative.test.js`, 136 tests in all).

| | Start | After pass 1 | After pass 2 |
|---|---|---|---|
| "Decisions" read from 749 PEPs | 166 | 46 | 33 |
| Flags in 15,147 sentences | 66 (25 of 25 sampled were false alarms) | 1 | **0** |

Reading all 33 remaining entries by eye (one person, a small sample, so treat it as indicative): about half are genuine design
decisions ("A period was chosen over a hyphen", "we decided to base the new REPL on PyREPL", "the optparse module is deprecated and
will not be developed further"); the other half is narrative that still slips through but triggers no warning. Held-out recall and
precision, the 4,098 metamorphic relations and the demo content (109 of 109 lines) are unchanged.

## Robustness: hostile and malformed input (`node eval/fuzz.mjs`, `node eval/redos-probe.mjs`)

A site holds pages the engine has never seen. 102 hostile inputs go through the whole reading path (extract, check, facets, structure):
100,000-character words, 5,000-paragraph pages, a 500 by 20 table, 2,000-deep nesting, empty and `null` nodes, unknown macros,
null bytes, emoji and right-to-left text, comma and parenthesis soup. **No input threw, and none took longer than the 500 ms limit** (slowest: a
5,000-paragraph page, 214 ms). Over-long sentences are rejected immediately, so a second probe aims at the dangerous case, 12,702
pathological sentences just under the 400-character cap run through every cue: **worst case 7 ms**, no catastrophic backtracking.
The guard test in `test/robustness.test.js` keeps a future cue from reintroducing a slow pattern.

## Conflict recall on ordinary wording: the stance layer (`src/engine/stance.js`)

The weakest number in the project was conflict recall on everyday wording (50% to 67% on the held-out sets). Reading the misses showed
the engine usually recognised the subject ("same topic", score 0.22 to 0.25) but had nothing to say the statements *disagree* when no
named technology or number clashed. Two general mechanisms were added, both deterministic and explainable:

1. **A permission flip**: one side restricts (frozen, only, must be approved, not allowed, shut down) and the other permits
   (lifted, cancelled, without approval, no longer required, optional, allowed, stays on, open to everyone).
2. **A value-set clash**: weekdays, cloud regions or software licences that differ on the same subject.

Both require a clearly shared subject, and the existing guards still apply (other plan, audience or scope; exceptions; expiry). Guards
added while building it, each found by a failing benchmark case: value sets must be *disjoint* (adding a region is not a clash) and
between two positive claims ("deploy on Tuesdays" does not contradict "do not deploy on Fridays"); "under $500" and "over $500" are
complementary; jurisdictions (UK, EU) are scopes; kinds of artifact (API, SDK, docs) are different subjects; an exclusive rule ("only
for internal staff") is broken by letting others in, so scope guards do not clear it.

Three bugs found on the way, which weakened comparisons everywhere: `$2,000` was read as 2; `8 business hours` was not read as a
duration; `200 dollars` and `$500` were different units. Also, "free tier" was merged into one token (`free-tier`) so the plan guard
never saw "free", and stemmed words ("marketing" to "market") never matched the scope list.

| Set | Before | After |
|---|---|---|
| Author set (conflicts, 14) | 100% / 100% | 100% / 100% |
| Held-out set 1 (40): precision / recall | 100% / 66.7% | 100% / 66.7% |
| Held-out set 2 (50): precision / recall | 91.7% / 50.0% | **100% / 81.8%** |
| Blind set 4 (18 conflicts, 14 others), used while building | 1 of 18, 0 false alarms | 15 of 18, 0 false alarms |
| **Blind set 5** (15 conflicts, 16 others), written after the layer, run once | 2 of 15, 0 false alarms | **13 of 15**, 1 false alarm (the trap "SDK vs API"), later fixed, then 14 of 15 |

Read the table fairly: held-out sets 1 and 2 and blind set 4 were all looked at while the layer was built, so they are no longer blind.
Blind set 5 is the honest generalisation check, and its first, unaltered result was 13 of 15 conflicts and one false alarm. The 14th
came from adding one phrasing ("open to the whole company") after seeing that miss, and the false alarm was removed with the
artifact-type guard, so those two improvements are not clean evidence. The remaining miss is hedged by design ("may work remotely").
Two blind-set labels were first off by one and were corrected before reporting. Not caught by rules, and left to the meaning layer:
paraphrases with no shared words ("DPO sign-off" versus "approved by the data protection officer").

No regressions: all 4,098 metamorphic relations hold, the PEP stress test still produces 0 flags in 15,147 sentences, the fuzz
and ReDoS probes pass, the demo content extracts identically, and there are 143 tests (`test/stance.test.js`).

Found only by trying the layer on the live demo site, then fixed with tests: the rule form "No production deploys on Fridays" was not
read as a restriction; a shared weekday counted as scheduling noise instead of shared subject; "are now allowed" and "no mandatory
X" were misread; and "allowed on Tuesdays" must not contradict "no deploys on Fridays". After these, on the demo ledger: "We are
lifting the Friday deploy ban" is flagged against the Friday rule, "Production deploys are allowed on Tuesdays and Thursdays" is not,
and the golden-journey conflicts are unchanged. 144 tests.

## Rules plus the meaning model together (`node eval/combined.mjs`)

Everything above was measured with the rules engine alone, but production runs the rules *and* the bundled meaning model. Measured
together on all five conflict sets, the first run showed the meaning model adding 2 conflicts and **4 new false alarms**:

- "P2 tickets ... within 4 hours" against "P1 tickets ... 30 minutes": the parser read **"P2" as the number 2**. Identifiers (P2, V2, Sev1)
  and numbered labels ("Line 3", "phase 2", "version 4") are no longer quantities, and numbered labels that differ (P1/P2, Line 3/4)
  are different things, not a clash. This bug would have hit any support or operations site.
- "Remote work on Wednesdays and Fridays" against "Weekly planning on Mondays": linked only because the language model saw both as
  "about days". A stance conflict now needs at least one real shared subject word, not similarity alone.
- "Analytics warehouse on MySQL" against "billing on PostgreSQL": subsystems (billing, payments, analytics, search...) and kinds of
  artifact (API, SDK, docs) are now scope, each compared on its own kind. A first attempt that merged them broke the SDK-versus-API case.

A tempting shortcut was measured and **rejected**: refusing to let meaning similarity upgrade a same-family clash removed the last
false alarm but cut the meaning layer's recall from 8 of 10 to 4 of 10 and from 9 of 15 to 4 of 15. The scope guards above fixed it
without that cost (meaning benchmarks stay at 8 of 10 and 9 of 15, with no false alarms).

| Set | Rules alone | Rules plus meaning |
|---|---|---|
| Author (6 conflicts, 8 others) | 6, 0 false alarms | 6, 0 |
| Held-out 1 (18, 22) | 12, 0 | 12, 0 |
| Held-out 2 (22, 28) | 18, 0 | 19, 0 |
| Blind 4 (18, 14) | 15, 0 | 16, 0 |
| Blind 5 (15, 16) | 14, 0 | 14, 0 |

Caveats as before: only blind set 5 was written after the layer, the others were studied while building it, and the sets are small
(18 to 50 cases). 148 tests. The PEP stress test (0 flags), fuzz and ReDoS probes, 4,098 relations and the demo content (identical) all hold.
