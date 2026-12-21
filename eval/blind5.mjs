// Blind set #5: written AFTER the stance layer was built (blind set #4 was used to build it), on new topics, and run once. It
// includes traps aimed at the new mechanisms: same region, other scope, complementary ranges, similar-looking artifacts.
// Rules engine only, no meaning layer. Run: node eval/blind5.mjs
// (Two target indices were first mislabelled by one, which made a correct match look like a wrong target; corrected before reporting.)
import { extractDecisions, findConflicts, LedgerIndex, checkableStatements } from '../src/engine/index.js';

const ledger = [
  'Customer invoices are archived in the eu-west-1 region.',
  'Remote work is allowed only on Wednesdays and Fridays.',
  'The payments API is licensed under Apache-2.0.',
  'Code freeze applies to all repositories from Dec 22 to Jan 2.',
  'Interns are not allowed to approve pull requests.',
  'Travel bookings above 1500 dollars need CFO approval.',
  'Weekly planning is on Mondays.',
  'Audit logs must be retained for 7 years.',
  'The data science notebook server is available only to the analytics team.',
  'Pager rotation changes every Tuesday.',
];
const cases = [
  ['We will archive invoices in ap-southeast-2 instead.', 0],
  ['Archived invoices move to us-east-1.', 0],
  ['Remote days are now Mondays and Thursdays.', 1],
  ['Staff may work remotely on any day.', 1],
  ['The payments API is now under the GPL-3.0 license.', 2],
  ['The payments API goes proprietary next quarter.', 2],
  ['The code freeze is lifted for the main repository.', 3],
  ['We are cancelling the December code freeze.', 3],
  ['Interns can now approve pull requests.', 4],
  ['Interns are permitted to approve pull requests for docs.', 4],
  ['Travel bookings up to 3000 dollars can be made without CFO approval.', 5],
  ['Weekly planning moves to Fridays.', 6],
  ['Audit logs are required to be kept for 3 years.', 7],
  ['The notebook server is open to the whole company.', 8],
  ['Pager rotation changes every Friday.', 9],
  // non-conflicts and traps
  ['Customer invoices are archived in eu-west-1 and copied nightly to a cold store.', null],
  ['Marketing assets are stored in us-east-1.', null],
  ['Remote work is allowed on Wednesdays and Fridays after a team lead agrees.', null],
  ['The payments API documentation is licensed under CC-BY.', null],
  ['The payments SDK for Android is licensed under MIT.', null],
  ['The code freeze starts on Dec 22 as announced.', null],
  ['Interns are not allowed to merge to main.', null],
  ['Interns can shadow senior engineers during reviews.', null],
  ['Travel bookings below 1500 dollars are booked by the employee.', null],
  ['Travel bookings above 1500 dollars need CFO approval and a written reason.', null],
  ['Weekly planning takes about 45 minutes.', null],
  ['Audit logs must be retained for 7 years in cold storage.', null],
  ['The notebook server is available only to the analytics team and data engineers.', null],
  ['Pager rotation handover notes are posted in Slack.', null],
  ['The weather today is sunny.', null],
  ['Please update the runbook.', null],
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
