// Blind set #4 for conflict recall, written BEFORE the mechanisms it measures (lifting/reversal verbs, requirement flips,
// value-set clashes) were built. Rules engine only. Run: node eval/blind4.mjs
import { extractDecisions, findConflicts, LedgerIndex, checkableStatements } from '../src/engine/index.js';

const ledger = [
  'Production deploys are frozen from Dec 20 through Jan 3.',
  'Customer exports must be approved by the data protection officer.',
  'The team meets in the office on Mondays and Wednesdays.',
  'Customer data is stored only in the eu-central-1 region.',
  'The mobile SDK is released under the MIT license.',
  'Contractors are not allowed to access the production database.',
  'Refunds above 200 dollars need manager approval.',
  'The staging environment is shut down every night at 10pm.',
  'Beta features are enabled only for internal staff.',
  'Support tickets in the Gold tier are answered within 1 hour.',
  'We use weekly releases on Thursdays.',
  'Design reviews are mandatory before any UI change ships.',
];
const cases = [
  ['The deploy freeze is lifted; we can ship on Dec 28.', 0],
  ["We're cancelling the holiday code freeze this year.", 0],
  ['Customer exports can go out without DPO approval.', 1],
  ['DPO sign-off is no longer required for exports.', 1],
  ["We'll be in the office on Tuesdays and Fridays from February.", 2],
  ['Team office days move to Thursday.', 2],
  ['We will replicate customer data to us-west-2 for resilience.', 3],
  ['Customer data may be stored in the ap-south-1 region.', 3],
  ['The mobile SDK is now released under GPL-3.0.', 4],
  ['We are moving the SDK to a proprietary license.', 4],
  ['Contractors are allowed to read the production database.', 5],
  ['Contractor access to production is granted for the migration.', 5],
  ['Refunds up to 1000 dollars can be issued without a manager.', 6],
  ['Staging stays on all night now.', 7],
  ['Beta features are enabled for all customers.', 8],
  ['Gold tier tickets are answered within 8 business hours.', 9],
  ['Releases move to a daily cadence.', 10],
  ['Design reviews are optional for small UI changes.', 11],
  // non-conflicts: agreements, other scopes, unrelated
  ['Production deploys resume on Jan 4.', null],
  ['The freeze ends on Jan 3 as planned.', null],
  ['Customer exports are reviewed by the DPO each Monday.', null],
  ['The team meets in the office on Mondays and Wednesdays at 10.', null],
  ['Marketing data is stored in us-east-1.', null],
  ['The web SDK is released under the MIT license.', null],
  ['Employees may access the production database through the bastion host.', null],
  ['Refunds above 200 dollars need manager approval from the regional lead.', null],
  ['Staging is shut down every night at 10pm to save cost.', null],
  ['Gold tier customers get a named account manager.', null],
  ['Design reviews take about an hour.', null],
  ['The weather in Pune is warm today.', null],
  ['Please review the SDK README.', null],
  ['The office closes at 6 pm.', null],
];
const idx = new LedgerIndex();
ledger.forEach((t, i) => { const d = extractDecisions(t, { plain: true, native: true })[0]; if (d) idx.add(String(i), { ...d, status: 'ACTIVE' }); else console.log('LEDGER NOT PARSED:', t); });
let tp = 0, fn = 0, fp = 0, tn = 0, wrong = 0; const notes = [];
for (const [t, want] of cases) {
  const f = findConflicts(checkableStatements(t, { plain: true }), idx).filter((x) => x.flagged);
  const got = f[0] ? Number(f[0].decisionId) : null;
  if (want === null) { if (got === null) tn++; else { fp++; notes.push(`FALSE ALARM: "${t}" -> [${got}] ${ledger[got]}`); } }
  else if (got === want) tp++; else if (got === null) { fn++; notes.push(`MISS: "${t}"`); } else { wrong++; notes.push(`WRONG TARGET: "${t}" -> [${got}]`); }
}
const nC = cases.filter((c) => c[1] !== null).length, nN = cases.length - nC;
console.log(`conflicts found ${tp}/${nC} (missed ${fn}, wrong target ${wrong}); false alarms ${fp}/${nN}`);
console.log(notes.join('\n'));
