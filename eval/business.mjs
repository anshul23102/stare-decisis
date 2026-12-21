// Everyday business wording (sales, support, HR, finance, legal). This is the TUNING set: the engine was improved while looking at it,
// so its score shows coverage, not accuracy on new text. The unseen set is eval/business-unseen.json.
// Runs as production does: rules plus the bundled meaning model. Run: node eval/business.mjs [path-to-set.json]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
process.env.STARE_DECISIS_ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
const { extractFromSentence, checkableStatements } = await import('../src/engine/extract.js');
const { findConflicts, LedgerIndex } = await import('../src/engine/conflict.js');
const { embedTexts } = await import('../src/semantic/embedder.js');
const { nearest } = await import('../src/semantic/vectors.js');
const { maskOptions } = await import('../src/semantic/mask.js');
const { analyse, selectForCheck } = await import('../src/ingest/pipeline.js');
// --page: exactly what automatic page scanning sees. Without it: what "Check a draft" and the Rovo agent see.
const PAGE = process.argv.includes('--page');
const asPage = (t) => selectForCheck(analyse({ product: 'confluence', body: JSON.stringify({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) }).statements);

const TUNING = {
  ledger: [
    'Enterprise trials are capped at 14 days.', // 0
    'The company standardizes on Okta for single sign-on; Azure AD was ruled out.', // 1
    'Enterprise P1 tickets get a first human response within 30 minutes.', // 2
    'Discounts above 20% need CFO approval.', // 3
    'Refunds are issued within 14 days of purchase only.', // 4
    'We do not share customer data with third-party marketing vendors.', // 5
    'Contracts are signed only through DocuSign.', // 6
    'No production deploys on Fridays.', // 7
    'Audit logs are kept for at least 7 years.', // 8
    'Interns must not contact customers directly.', // 9
  ],
  cases: [
    ['Enterprise trials will be extended to 30 days.', 0], ['Acme will get a 30-day Enterprise trial.', 0],
    ['Offer Globex a two-month Enterprise trial to close the deal.', 0], ['Give Initech a 6-week enterprise trial.', 0],
    ['Partners will sign in with Azure AD.', 1], ['The partner portal will use Azure AD for login.', 1],
    ['Enterprise P1 tickets get a first response within 2 hours.', 2], ['We promise Enterprise customers a P1 reply in 4 hours.', 2],
    ['Sales managers can approve discounts up to 35% without the CFO.', 3], ['Discounts above 40% need CFO approval.', 3],
    ['Refunds are accepted up to 60 days after purchase.', 4],
    ['We will share customer emails with our marketing vendor for the spring campaign.', 5],
    ['Customer data is shared with third-party marketing partners every month.', 5],
    ['The new supplier contract will be signed in Adobe Sign.', 6], ['Contracts can be signed on paper.', 6],
    ['We will ship the release on Friday evening.', 7], ['The new checkout goes live to production on Friday.', 7],
    ['Audit logs are deleted after 2 years.', 8], ['Interns will contact customers directly during the survey.', 9],
    // compatible
    ['Enterprise trials stay at 14 days.', null], ['Starter trials run for 30 days.', null], ['Acme will get a 7-day Enterprise trial.', null],
    ['Okta login is rolled out to partners.', null], ['Discounts of 10% are approved by the sales manager.', null],
    ['A 35% discount for Acme has CFO approval.', null], ['P2 tickets get a response within 4 hours.', null],
    ['The team lunch is on Friday.', null], ['Release notes are sent on Friday.', null], ['Audit logs are kept for 10 years.', null],
    ['Customer data is shared with the support team.', null], ['We share marketing results with customers every quarter.', null],
    ['The supplier contract was signed in DocuSign.', null], ['The supplier contract is reviewed by Legal.', null],
    ['Interns do not contact customers.', null], ['Interns write the weekly customer report.', null],
    ['Refunds are processed by the finance team.', null], ['The trial of the new printer lasts 30 days.', null],
  ],
};
const set = process.argv[2] && !process.argv[2].startsWith('--') ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : TUNING;
const idx = new LedgerIndex();
const parsed = set.ledger.map((t, i) => { const d = extractFromSentence(t, { native: true }); if (d) idx.add(String(i), { ...d, status: 'ACTIVE' }); return d; });
const lv = await embedTexts(set.ledger.map(maskOptions));
const items = lv.map((vec, i) => ({ id: String(i), vec })).filter((x) => x.vec && parsed[x.id]);
if (!items.length) throw new Error('meaning model not loaded');
let tp = 0, pos = 0, fp = 0, neg = 0; const notes = [];
for (const [t, want] of set.cases) {
  const sts = PAGE ? asPage(t) : checkableStatements(t, { plain: true });
  const qv = await embedTexts(sts.map((s) => maskOptions(s.statement)));
  const semantic = new Map(sts.map((s, k) => [s.statement, new Map(qv[k] ? nearest(qv[k], items, { k: 5, minSim: 0.44 }).map((n) => [n.id, n.sim]) : [])]));
  const all = findConflicts(sts, idx, { semantic });
  const f = all.find((x) => x.flagged); const got = f ? Number(f.decisionId) : null;
  const want1 = all.find((x) => Number(x.decisionId) === want);
  if (want === null) { neg++; if (got !== null) { fp++; notes.push(`FALSE ALARM  ${t}  ->  [${got}] ${f.reason} (${f.score}, sim ${f.similarity ?? '-'})`); } }
  else { pos++; if (got === want) tp++; else notes.push(`MISS  ${t}  ->  ${want1 ? `${want1.relation} ${want1.score} sim ${want1.similarity ?? '-'} ${want1.reason}` : 'not a candidate'}${got !== null ? ` (flagged [${got}] instead)` : ''}`); }
}
console.log(`found ${tp}/${pos} conflicts, ${fp}/${neg} false alarms`);
if (!process.argv.includes('--quiet')) console.log(notes.join('\n'));
