// Blind probe #3: a fresh ledger and 36 sentences written before running, none used to tune the engine.
// Run: node eval/probe-blind3.mjs
import { extractDecisions, findConflicts, LedgerIndex, checkableStatements } from '../src/engine/index.js';

const ledger = [
  'We will use PostgreSQL for the orders service.',
  'All production deploys must go through the release pipeline in GitHub Actions.',
  'Customer support response time for Premium customers is 4 hours.',
  'Passwords must be at least 14 characters.',
  'We decided against using GraphQL for the public API.',
  'Okta is the single sign-on provider for employees.',
  'Data exports are limited to 10000 rows.',
  'We will not support Internet Explorer.',
  'The mobile app will be built with React Native.',
  'Logs are retained for 90 days.',
];
// [sentence, expected ledger index it conflicts with, or null]
const cases = [
  ['Orders will be stored in MongoDB.', 0],
  ['Orders will be stored in Postgres.', null],
  ['We are going to run the orders service on PostgreSQL 16.', null],
  ['Let us use DynamoDB for the orders service.', 0],
  ['The marketing site will use MongoDB.', null],
  ['Hotfixes can be deployed straight from a laptop.', 1],
  ['Deploys go out through GitHub Actions.', null],
  ['We deploy with Jenkins now.', 1],
  ['Premium customers will get a first response within 24 hours.', 2],
  ['Premium customers will get a first response within 2 hours.', null],
  ['Free customers get a response within 48 hours.', null],
  ['Passwords need only 8 characters.', 3],
  ['Passwords must be at least 16 characters.', null],
  ['Admin accounts need a 20 character password.', null],
  ['We should expose a GraphQL endpoint for partners.', 4],
  ['The internal admin tool uses GraphQL.', null],
  ['Employees sign in with Azure AD.', 5],
  ['Customers sign in with Google.', null],
  ['Employees sign in through Okta.', null],
  ['Exports will be capped at 50000 rows.', 6],
  ['Exports are limited to 10000 rows per file.', null],
  ['Reports can contain up to 100 rows.', null],
  ['We will add Internet Explorer support for the finance team.', 7],
  ['Is Internet Explorer support still ruled out?', null],
  ['We tested the site in Internet Explorer last year.', null],
  ['The mobile app will be rewritten in Flutter.', 8],
  ['The desktop app will be built with Electron.', null],
  ['React Native is a popular framework.', null],
  ['Logs will be kept for 30 days.', 9],
  ['Logs will be kept for 90 days.', null],
  ['Backups are kept for 30 days.', null],
  ['Last quarter we considered MongoDB for orders but did not pursue it.', null],
  ['Option A: MongoDB. Option B: PostgreSQL. We have not decided.', null],
  ['If we ever need a document store we could evaluate MongoDB for orders.', null],
  ['Please review the orders service document.', null],
  ['The weather in Delhi is warm today.', null],
];
const idx = new LedgerIndex();
ledger.forEach((t, i) => { const d = extractDecisions(t, { plain: true, native: true })[0]; if (d) idx.add(String(i), { ...d, status: 'ACTIVE' }); else console.log('LEDGER NOT PARSED:', t); });
let ok = 0; const bad = [];
for (const [t, want] of cases) {
  const f = findConflicts(checkableStatements(t, { plain: true }), idx).filter((x) => x.flagged);
  const got = f[0] ? Number(f[0].decisionId) : null;
  if (got === want) ok++; else bad.push(`${want === null ? 'FALSE ALARM' : got === null ? 'MISS' : 'WRONG TARGET'}: "${t}" -> got ${got === null ? 'nothing' : `[${got}] ${ledger[got]}`}, wanted ${want === null ? 'nothing' : `[${want}]`}`);
}
const fa = bad.filter((b) => b.startsWith('FALSE')).length, miss = bad.filter((b) => b.startsWith('MISS') || b.startsWith('WRONG')).length;
console.log(`${ok}/${cases.length} as expected. False alarms: ${fa}. Misses: ${miss}.`);
console.log(bad.join('\n'));
