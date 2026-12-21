// Does meaning-based retrieval help conflict JUDGING? Same engine, with and without sentence embeddings.
// Needs the model files in assets/ (see README). Run: node eval/semantic-tuned.mjs
import { fileURLToPath } from 'node:url';
process.env.STARE_DECISIS_ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
const S = fileURLToPath(new URL('../src', import.meta.url));
const { extractFromSentence, checkableStatements } = await import(`${S}/engine/extract.js`);
const { findConflicts, LedgerIndex } = await import(`${S}/engine/conflict.js`);
const { embedTexts } = await import(`${S}/semantic/embedder.js`);
const { nearest } = await import(`${S}/semantic/vectors.js`);
const { maskOptions } = await import(`${S}/semantic/mask.js`);

// [decision, conflicting restatement (different words), agreeing restatement (different words) or null]
const CASES = [
  ['We will use PostgreSQL for the billing service', 'Invoices will be stored in a document database', 'Invoices are kept in a relational database'],
  ['We standardize on Kafka for order events', 'Order notifications are delivered through RabbitMQ', 'Order notifications flow through a message broker'],
  ['Our identity provider is Okta', 'Staff sign in with Azure AD', 'Everyone logs in through our central identity provider'],
  ['Continuous integration runs on GitHub Actions', 'Builds are executed by Jenkins servers', null],
  ['We host everything on AWS', 'Production workloads run on Google Cloud', 'Our infrastructure sits in the public cloud'],
  ['Sprints last two weeks', 'Our iterations are four weeks long', null],
  ['Enterprise trials are capped at 14 days', 'Large-customer evaluation periods last 30 days', 'Big customers can trial the product for two weeks'],
  ['Backups are retained for 35 days', 'Database snapshots are kept for 7 days', 'Snapshots are retained for five weeks'],
  ['The web frontend uses React', 'The user interface is built with Vue', 'Our interface library is React'],
  ['Payments go through Stripe', 'Card charges are processed by Adyen', 'We use Stripe to take card payments'],
  ['Monitoring and alerting is done in Datadog', 'Application telemetry goes to Splunk', 'Metrics and alerts live in Datadog'],
  ['Internal chat is Slack', 'Staff messaging happens on Discord', 'Staff communicate through Slack channels'],
  ['Issue tracking is done in Jira', 'Work items are tracked in Linear', 'Tickets live in Jira'],
  ['Session data is cached in Redis', 'Sessions are cached in Memcached', 'The session cache uses Redis'],
  ['Our primary database is MySQL', 'Customer records are kept in MongoDB', 'Customer records are kept in a SQL database'],
];
const DISTRACTORS = [
  'The billing team offsite is on Friday', 'Order pizza for the sprint demo', 'Okta shares rose after the earnings call',
  'The trial of the former CEO starts in March', 'Slack in the schedule is small this quarter', 'Our new hire starts on a Monday',
  'The Kafka novel is on the reading list', 'We will celebrate the cloud migration anniversary with cake', 'The backup singer is on holiday',
  'Redis is the name of a character in the team play',
];

const ledger = CASES.map((c) => c[0]);
const parsed = ledger.map((s) => ({ ...(extractFromSentence(s, { native: true }) || {}), status: 'ACTIVE' }));
const idx = new LedgerIndex();
parsed.forEach((d, i) => idx.add(String(i), d));

const lv = await embedTexts(ledger.map(maskOptions));
const items = lv.map((v, i) => ({ id: String(i), vec: v }));

async function judge(text, withSemantic) {
  const stmts = checkableStatements(text, { plain: true });
  let semantic = null;
  if (withSemantic) {
    const [qv] = await embedTexts([maskOptions(text)]);
    semantic = new Map(stmts.map((s) => [s.statement, new Map(nearest(qv, items, { k: 5, minSim: 0.44 }).map((n) => [n.id, n.sim]))]));
  }
  return findConflicts(stmts, idx, { semantic }).filter((f) => f.flagged);
}

for (const withSemantic of [false, true]) {
  let tp = 0, fn = 0, fpAgree = 0, nAgree = 0, fpDistr = 0, wrong = 0;
  const notes = [];
  for (let i = 0; i < CASES.length; i++) {
    const [, conflict, agree] = CASES[i];
    const f = await judge(conflict, withSemantic);
    if (f.some((x) => x.decisionId === String(i))) tp++; else { fn++; notes.push(`MISSED  ${conflict}`); }
    wrong += f.filter((x) => x.decisionId !== String(i)).length;
    if (agree) { nAgree++; const g = await judge(agree, withSemantic); if (g.some((x) => x.decisionId === String(i))) { fpAgree++; notes.push(`FALSE ALARM (agrees)  ${agree}`); } }
  }
  for (const d of DISTRACTORS) { const g = await judge(d, withSemantic); if (g.length) { fpDistr++; notes.push(`FALSE ALARM (unrelated)  ${d} -> ${g[0].existingStatement}`); } }
  console.log(`\n${withSemantic ? 'WITH embeddings' : 'keywords only  '}  conflicts found ${tp}/${CASES.length}  | false alarms on agreeing text ${fpAgree}/${nAgree}  | on unrelated ${fpDistr}/${DISTRACTORS.length}  | flagged against the wrong decision ${wrong}`);
  for (const n of notes) console.log('   ', n);
}
