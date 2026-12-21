// Does meaning-based retrieval help conflict JUDGING? Same engine, with and without sentence embeddings.
// Needs the model files in assets/ (see README). Run: node eval/semantic-heldout.mjs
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
  ['We use GitLab for source control', 'Our repositories are hosted on Bitbucket', 'Code lives in GitLab'],
  ['We deploy everything to Kubernetes', 'Services run as serverless Lambda functions', 'Containers are orchestrated by Kubernetes'],
  ['The customer support desk is Zendesk', 'Support tickets are handled in Freshdesk', 'Our helpdesk platform is Zendesk'],
  ['We use Auth0 for customer login', 'End users authenticate through Cognito', 'Customer sign-in is handled by Auth0'],
  ['Product analytics are done in Mixpanel', 'Usage tracking happens in Amplitude', 'We track product usage in Mixpanel'],
  ['Our backend services are written in Go', 'Server code is implemented in Python', 'The server code is Go'],
  ['The team standup is held daily', 'Team sync meetings happen weekly', 'We meet every morning for the standup'],
  ['The company is remote-first', 'Everyone is expected back in the office five days a week', 'Staff can work from anywhere'],
  ['Event streaming uses Kinesis', 'Events flow through Kafka', 'We use AWS Kinesis for event streams'],
  ['Our relational store is PostgreSQL', 'The main database is Oracle', 'The primary SQL database is PostgreSQL'],
];
const DISTRACTORS = ['The Zendesk renewal meeting is on Tuesday', 'Auth0 is hiring engineers this quarter', 'Kubernetes is the Greek word for helmsman', 'Go home early on Friday', 'The office kitchen is cleaned every week', 'Mixpanel released a new logo', 'The standup comedy night is on Thursday', 'Bitbucket is a funny name for a bucket', 'Our Python workshop for kids starts in May', 'The wedding is going to be remote-controlled by drone'];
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
