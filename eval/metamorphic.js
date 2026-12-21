// Metamorphic benchmark: thousands of generated cases whose correct answer is known without a human label.
//
// A metamorphic relation says "if I change the input like THIS, the output must change like THAT". It finds bugs
// that a few hundred hand-labelled examples never will, and costs nothing to run:
//   polarity   negating a decision must make it reverse the original
//   family     two different options from one family, for the same subject, must conflict
//   subject    the same two options for unrelated subjects must NOT conflict
//   paraphrase different ways of saying the same decision must give the same option and stance
//   restate    saying the same decision again must not be a conflict
//   hedge      "maybe", "might" and questions are not decisions
//   noise      case, spacing and punctuation must not change the reading
//   units      2 weeks is 14 days, so it must not conflict; 30 days must
//   padding    an unrelated sentence added to the text must not change the answer
//
// Run: node eval/metamorphic.js     (the same generator backs test/metamorphic.test.js)

import { extractDecisions, findConflicts, LedgerIndex, checkableStatements } from '../src/engine/index.js';
import { FAMILIES } from '../src/engine/text.js';

const DISPLAY = {
  postgres: 'PostgreSQL', mysql: 'MySQL', mongo: 'MongoDB', dynamo: 'DynamoDB', cassandra: 'Cassandra', mariadb: 'MariaDB',
  aws: 'AWS', gcp: 'GCP', azure: 'Azure', react: 'React', vue: 'Vue', angular: 'Angular', svelte: 'Svelte',
  rest: 'REST', graphql: 'GraphQL', grpc: 'gRPC', kafka: 'Kafka', rabbitmq: 'RabbitMQ', sqs: 'SQS', redis: 'Redis',
  memcached: 'Memcached', stripe: 'Stripe', adyen: 'Adyen', paypal: 'PayPal', okta: 'Okta', auth0: 'Auth0',
  keycloak: 'Keycloak', jenkins: 'Jenkins', circleci: 'CircleCI', 'github-actions': 'GitHub Actions', 'gitlab-ci': 'GitLab CI',
  datadog: 'Datadog', grafana: 'Grafana', splunk: 'Splunk', slack: 'Slack', teams: 'Microsoft Teams', discord: 'Discord',
  jira: 'Jira', linear: 'Linear', asana: 'Asana', trello: 'Trello', python: 'Python', java: 'Java', rust: 'Rust', go: 'Go',
  kotlin: 'Kotlin', ruby: 'Ruby', github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket', kubernetes: 'Kubernetes',
  zendesk: 'Zendesk', freshdesk: 'Freshdesk', mixpanel: 'Mixpanel', amplitude: 'Amplitude', scrum: 'Scrum', kanban: 'Kanban',
  weekly: 'weekly', monthly: 'monthly', fortnightly: 'fortnightly', daily: 'daily', quarterly: 'quarterly',
};
const SUBJECTS = [['the billing service', 'billing'], ['the analytics pipeline', 'analytics'], ['internal tooling', 'tooling'],
  ['customer support', 'support'], ['the mobile app', 'mobile']];
const UNRELATED = [['the billing service', 'the office kitchen rota'], ['the analytics pipeline', 'recruiting interviews'], ['the mobile app', 'quarterly budget planning']];

const POS = [
  (x, s) => `We will use ${x} for ${s}`,
  (x, s) => `We decided to use ${x} for ${s}`,
  (x, s) => `The team agreed to go with ${x} for ${s}`,
  (x, s) => `${x} was chosen for ${s}`,
  (x, s) => `We are standardizing on ${x} for ${s}`,
  (x, s) => `Decision: ${x} for ${s}`,
];
const NEG = [
  (x, s) => `We will not use ${x} for ${s}`,
  (x, s) => `We decided not to use ${x} for ${s}`,
  (x, s) => `${x} was rejected for ${s}`,
  (x, s) => `We have ruled out ${x} for ${s}`,
];
const HEDGES = [
  (x, s) => `Maybe we should use ${x} for ${s}`,
  (x, s) => `Should we use ${x} for ${s}?`,
  (x, s) => `We might use ${x} for ${s}`,
  (x, s) => `What if we used ${x} for ${s}`,
  (x, s) => `We could consider ${x} for ${s}`,
];


const NEG2 = [
  (x, s) => `We won't use ${x} for ${s}`,
  (x, s) => `We're not going to use ${x} for ${s}`,
  (x, s) => `We've decided against ${x} for ${s}`,
  (x, s) => `We will no longer use ${x} for ${s}`,
  (x, s) => `${x} is not allowed for ${s}`,
];
const FRAMED = [
  (x, s) => `After a long discussion, we decided to use ${x} for ${s}`,
  (x, s) => `Going forward, we will use ${x} for ${s}`,
  (x, s) => `We have now decided to use ${x} for ${s}`,
  (x, s) => `Following the review, the team chose ${x} for ${s}`,
  (x, s) => `We will use ${x} for ${s}, because it is cheaper and simpler to run`,
];
const NOT_DECISIONS = [
  (x, s) => `Did we decide to use ${x} for ${s}?`,
  (x, s) => `If traffic grows, we will use ${x} for ${s}`,
  (x, s) => `We used to use ${x} for ${s}`,
  (x, s) => `The vendor said "we will use ${x} for ${s}"`,
  (x, s) => `Last year we evaluated ${x} for ${s}`,
  (x, s) => `You can use ${x} for ${s} if you like`,
];

// options whose family-mates are all plain single words with a display form
const FAMILY_OPTIONS = FAMILIES.map((f) => f.filter((k) => DISPLAY[k])).filter((f) => f.length >= 2);

const report = {};
const rel = (name) => (report[name] ||= { total: 0, fail: 0, examples: [] });
function check(name, ok, example) {
  const r = rel(name);
  r.total += 1;
  if (!ok) { r.fail += 1; if (r.examples.length < 6) r.examples.push(example); }
}

function ledgerWith(text) {
  const idx = new LedgerIndex();
  const d = extractDecisions(text, { plain: true, native: true })[0];
  if (d) idx.add('L', { ...d, status: 'ACTIVE' });
  return { idx, decision: d };
}
const flaggedAgainst = (idx, text) => findConflicts(checkableStatements(text, { plain: true }), idx).filter((f) => f.flagged);
const stance = (text) => extractDecisions(text, { plain: true })[0];

function run() {
  for (const fam of FAMILY_OPTIONS) {
    for (const x of fam) {
      const X = DISPLAY[x];
      const [S] = SUBJECTS[(x.length + fam.length) % SUBJECTS.length];

      // paraphrase: same option and stance however it is phrased
      POS.forEach((t, i) => {
        const d = stance(t(X, S));
        check('paraphrase', !!d && d.chosen[0] === x && d.polarity === 1, `${t(X, S)} -> ${JSON.stringify(d && [d.chosen, d.polarity])}`);
      });
      NEG.forEach((t, i) => {
        const d = stance(t(X, S));
        check('paraphrase-negative', !!d && (d.rejected || []).includes(x) && !(d.chosen || []).includes(x), `${t(X, S)} -> ${JSON.stringify(d && [d.chosen, d.rejected])}`);
      });

      // hedge: not a decision
      HEDGES.forEach((t) => check('hedge', !stance(t(X, S)), `${t(X, S)} -> read as a decision`));

      // noise: case, spacing, trailing punctuation
      const base = POS[1](X, S);
      for (const variant of [base.toUpperCase(), base.toLowerCase(), `  ${base.replace(/ /g, '  ')}.  `, `${base}!`]) {
        const d = stance(variant);
        check('noise', !!d && d.chosen[0] === x, `${JSON.stringify(variant)} -> ${JSON.stringify(d && d.chosen)}`);
      }

      // polarity: negated statement must reverse the ledger decision, in both directions
      const { idx: posIdx } = ledgerWith(POS[0](X, S));
      for (const t of NEG) check('polarity', flaggedAgainst(posIdx, t(X, S)).length > 0, `ledger "${POS[0](X, S)}" vs "${t(X, S)}" not flagged`);
      const { idx: negIdx } = ledgerWith(NEG[0](X, S));
      for (const t of POS) check('polarity-reverse', flaggedAgainst(negIdx, t(X, S)).length > 0, `ledger "${NEG[0](X, S)}" vs "${t(X, S)}" not flagged`);

      // restate: the same decision again is not a conflict
      POS.forEach((t) => check('restate', flaggedAgainst(posIdx, t(X, S)).length === 0, `restating "${t(X, S)}" flagged against "${POS[0](X, S)}"`));

      // padding: an unrelated sentence must not change the result
      check('padding', flaggedAgainst(posIdx, `${NEG[1](X, S)}. The weather was lovely on Tuesday.`).length > 0, `padded negation of ${X} missed`);

      // family: a different member of the same family for the same subject conflicts
      for (const y of fam) {
        if (y === x) continue;
        const Y = DISPLAY[y];
        check('family', flaggedAgainst(posIdx, POS[1](Y, S)).length > 0, `ledger "${POS[0](X, S)}" vs "${POS[1](Y, S)}" not flagged`);
      }


      // contractions and other ways to rule an option out
      NEG2.forEach((t) => check('rule-out-forms', flaggedAgainst(posIdx, t(X, S)).length > 0, `"${t(X, S)}" did not reverse "${POS[0](X, S)}"`));

      // framing words and reasons around a decision must not change what was decided
      FRAMED.forEach((t) => { const d = stance(t(X, S)); check('framing', !!d && d.chosen[0] === x && d.polarity === 1, `${t(X, S)} -> ${JSON.stringify(d && [d.chosen, d.rejected])}`); });

      // not decisions: questions, conditions, history, reported speech, advice to the reader
      NOT_DECISIONS.forEach((t) => check('not-a-decision', !stance(t(X, S)), `${t(X, S)} -> read as a decision`));

      // order: the answer must not depend on which sentence comes first on a page
      const page1 = `${POS[1](X, S)}. The offsite is booked for March.`;
      const page2 = `The offsite is booked for March. ${POS[1](X, S)}.`;
      const a = extractDecisions(page1, { plain: true }).map((d) => d.chosen[0]).join();
      const b = extractDecisions(page2, { plain: true }).map((d) => d.chosen[0]).join();
      check('order', a === b && a === x, `order changed the result: ${a} vs ${b}`);

      // chose X over Y: X chosen, Y rejected, and the mirror statement reverses it
      for (const y2 of fam.filter((k) => k !== x).slice(0, 2)) {
        const Y2 = DISPLAY[y2];
        const d = stance(`We chose ${X} over ${Y2} for ${S}`);
        check('chose-over', !!d && d.chosen[0] === x && (d.rejected || []).includes(y2), `We chose ${X} over ${Y2} -> ${JSON.stringify(d && [d.chosen, d.rejected])}`);
        const { idx } = ledgerWith(`We chose ${X} over ${Y2} for ${S}`);
        check('chose-over-mirror', flaggedAgainst(idx, `We chose ${Y2} over ${X} for ${S}`).length > 0, `"${X} over ${Y2}" vs mirror not flagged`);
      }

      // subject: the same pair for unrelated subjects is fine
      const y = fam.find((k) => k !== x);
      if (y) {
        for (const [s1, s2] of UNRELATED) {
          const { idx } = ledgerWith(POS[0](X, s1));
          check('subject', flaggedAgainst(idx, POS[1](DISPLAY[y], s2)).length === 0, `"${POS[0](X, s1)}" vs "${POS[1](DISPLAY[y], s2)}" flagged`);
        }
      }
    }
  }

  // units: 2 weeks is 14 days
  for (const [a, b, conflict] of [['14 days', '2 weeks', false], ['14 days', 'two weeks', false], ['30 days', '8 weeks', true], ['7 days', '1 week', false], ['60 minutes', '1 hour', false], ['24 hours', '1 day', false], ['30 days', '1 month', false], ['14 days', '30 days', true], ['14 days', '6 weeks', true], ['2 hours', '2 days', true]]) {
    for (const subject of ['Enterprise trials', 'Refund requests', 'Backups']) {
      const { idx } = ledgerWith(`${subject} are capped at ${a}`);
      const hit = flaggedAgainst(idx, `${subject} will be capped at ${b}`).length > 0;
      check('units', hit === conflict, `"${subject} capped at ${a}" vs "${b}": flagged=${hit}, expected ${conflict}`);
    }
  }
  return report;
}

const result = run();
export { result as metamorphicReport };
const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  let total = 0, fail = 0;
  for (const [name, r] of Object.entries(result)) {
    total += r.total; fail += r.fail;
    console.log(`${name.padEnd(20)} ${String(r.total - r.fail).padStart(5)}/${String(r.total).padEnd(5)} ${((1 - r.fail / r.total) * 100).toFixed(1)}%`);
    for (const e of r.examples) console.log(`    ✗ ${e}`);
  }
  console.log(`\n${total - fail}/${total} relations hold (${((1 - fail / total) * 100).toFixed(1)}%)`);
}
