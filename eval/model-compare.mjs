// Threshold-free comparison of two sentence-embedding models on decision restatements.
// Usage (one model per process, the embedder caches its model): node eval/model-compare.mjs <assetsDir> <mean|cls>
// Written before scoring. BLIND is new; HELDOUT/TUNED are the earlier sets (read from the existing eval files).
// Metric: for each (decision, conflicting restatement) pair vs every unrelated sentence, how often is the related pair more similar
// (ROC AUC), plus recall@1 of finding the right decision among the ledger by cosine, and the gap between related and unrelated.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const S = fileURLToPath(new URL('../src', import.meta.url));
const { maskOptions } = await import(`${S}/semantic/mask.js`);

const load = (f) => { const src = fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'); return { cases: eval(src.match(/const CASES = (\[[\s\S]*?\n\]);/)[1]), distr: eval(src.match(/const DISTRACTORS = (\[[\s\S]*?\]);/)[1]) }; };
const BLIND = {
  cases: [
    ['Customer data stays in the EU region', 'Records for clients are stored in a US data center', 'We keep client information inside Europe'],
    ['All laptops are encrypted with FileVault', 'Company machines do not need disk encryption', 'Disk encryption is switched on for every Mac'],
    ['New hires get 25 days of annual leave', 'Employees in their first year receive 15 vacation days', 'Newcomers have 25 days off per year'],
    ['Expenses above 500 dollars need director approval', 'Managers can sign off any purchase regardless of size', 'Big purchases over 500 must be approved by a director'],
    ['Support is staffed around the clock', 'The help desk closes at 6 pm on weekdays', 'Customers can reach support at any hour'],
    ['We pay suppliers within 30 days', 'Vendor invoices are settled after 90 days', 'Supplier payment terms are one month'],
    ['Source code is reviewed by two engineers', 'Changes may be merged with a single approval', 'Every change needs two reviewers'],
    ['The data warehouse is Snowflake', 'Analytics queries run on BigQuery', 'Our warehouse of record is Snowflake'],
    ['Interns are not given production access', 'Summer students can deploy directly to production', 'Production credentials are never issued to interns'],
    ['Quarterly planning happens in the first week of the quarter', 'We plan once a year in January', 'Planning for each quarter is done in its opening week'],
    ['Contracts are signed with DocuSign', 'We send agreements for signature through Adobe Sign', 'DocuSign is how we sign contracts'],
    ['The brand colour is deep blue', 'Our logo and website use bright orange', 'Our corporate colour is navy'],
    ['Customer refunds are issued within 5 business days', 'Money back to buyers takes up to six weeks', 'Refunds reach customers in under a week'],
    ['Feature flags are managed in LaunchDarkly', 'We toggle features through homegrown config files', 'LaunchDarkly controls our flags'],
    ['Bug reports are triaged every morning', 'Defects are reviewed once a month', 'Each morning we go through the new bugs'],
    ['The mobile app supports iOS 16 and newer', 'We still ship support for iOS 12 devices', 'Phones must run at least iOS 16'],
    ['Meetings are limited to 30 minutes by default', 'Our standard meeting slot is two hours', 'The default meeting length is half an hour'],
    ['Passwords are stored with bcrypt', 'User credentials are saved as plain text', 'We hash passwords using bcrypt'],
    ['Office access uses badge cards', 'Staff enter the building with fingerprint scanners', 'Employees open doors with their badge'],
    ['The press office approves all external statements', 'Any employee may publish company announcements', 'External messages go through the press office'],
  ],
  distr: ['Snowflake is the weather forecast for Friday', 'The badge on his jacket was blue', 'Our DocuSign renewal reminder arrives in March', 'LaunchDarkly published a blog post', 'The interns organised the summer picnic', 'Support the local football team this weekend', 'He paid cash at the shop', 'The data from the survey looks fine', 'Review the cake recipe before baking', 'The mobile phone shop opens at nine', 'Planning a holiday takes time', 'The press release photo was blurry', 'Laptops are on sale this week', 'A deep blue sea surrounded the island', 'Two engineers walked into a bar', 'The meeting room smells of coffee', 'Refund policies differ by country on this travel site', 'The EU flag has twelve stars', 'Bcrypt is hard to pronounce', 'The warehouse is next to the harbour'],
};
const SETS = { heldout: load('semantic-heldout.mjs'), tuned: load('semantic-tuned.mjs'), blind: BLIND };

async function evaluate(dir, pooling) {
  process.env.STARE_DECISIS_ASSETS = dir.endsWith('/') ? dir : `${dir}/`;
  if (pooling) process.env.STARE_DECISIS_POOLING = pooling; else delete process.env.STARE_DECISIS_POOLING;
  const { embedTexts, getModel } = await import(`${S}/semantic/embedder.js?${Math.random()}`);
  const { cosine } = await import(`${S}/semantic/vectors.js`);
  const raw = await embedTexts(['probe']);
  if (!raw || !raw[0]) throw new Error('model did not load');
  const dot = (a, b) => cosine(a, b);
  const out = {};
  for (const [name, set] of Object.entries(SETS)) {
    const emb = async (arr) => embedTexts(arr.map(maskOptions));
    const dec = await emb(set.cases.map((c) => c[0])), con = await emb(set.cases.map((c) => c[1])), agr = await emb(set.cases.map((c) => c[2]).filter(Boolean)), dis = await emb(set.distr);
    let wins = 0, tot = 0, r1 = 0;
    const rel = [], unrel = [];
    for (let i = 0; i < dec.length; i++) {
      for (const r of [con[i], agr[i]].filter(Boolean)) rel.push(dot(dec[i], r));
      // unrelated: distractors and other cases' restatements
      for (const d of dis) unrel.push(dot(dec[i], d));
      for (let j = 0; j < con.length; j++) if (j !== i) unrel.push(dot(dec[i], con[j]));
      const sims = con.map((c) => dot(dec[i], c)); if (sims.indexOf(Math.max(...sims)) === i) r1++;
    }
    for (const a of rel) for (const b of unrel) { tot++; if (a > b) wins++; else if (a === b) wins += 0.5; }
    const mean = (x) => x.reduce((s, y) => s + y, 0) / x.length;
    out[name] = { n: dec.length, auc: (wins / tot).toFixed(3), recallAt1: `${r1}/${dec.length}`, relMean: mean(rel).toFixed(3), unrelMean: mean(unrel).toFixed(3), gap: (mean(rel) - mean(unrel)).toFixed(3) };
  }
  return out;
}
const [dir, pool] = process.argv.slice(2);
const R = await evaluate(dir, pool === 'cls' ? 'cls' : '');
for (const [k, v] of Object.entries(R)) console.log(`${dir.split('/').slice(-2).join('/')} ${pool} ${k.padEnd(8)} n=${v.n} AUC=${v.auc} recall@1=${v.recallAt1} related=${v.relMean} unrelated=${v.unrelMean} gap=${v.gap}`);
