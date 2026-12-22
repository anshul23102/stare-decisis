// Text normalization shared by extraction, indexing and conflict detection.
// Everything here is deterministic and dependency-free so it runs inside Forge
// without egress and gives the same answer every time (explainable flags).

const STOPWORDS = new Set(`a an the and or but if then else of to for in on at by with from into onto
over under about as is are was were be been being this that these those it its we our us you your
they their them he she his her i me my mine will would shall should can could may might must do does
did done have has had having not no yes all any some each every both few more most other such only
own same so than too very just also via per new use used using team teams decided decide decision
agreed agree going go chose choose chosen pick picked select selected adopt adopted standard
standardize standardise moving move switch switching plan plans planned approach option options
instead rather keep keeping stay stick continue lets let now from-now onward going-forward
which what when where who why how there here been get got make made`.split(/\s+/));

// Canonical names for common variants so "Postgres" and "PostgreSQL" match.
const SYNONYMS = new Map(Object.entries({
  postgresql: 'postgres', pg: 'postgres', psql: 'postgres',
  mongodb: 'mongo', dynamodb: 'dynamo', mssql: 'sqlserver',
  k8s: 'kubernetes', kube: 'kubernetes',
  js: 'javascript', ts: 'typescript', golang: 'go',
  aws: 'aws', 'amazon-web-services': 'aws', gcp: 'gcp', 'google-cloud': 'gcp', azure: 'azure',
  reactjs: 'react', 'react.js': 'react', vuejs: 'vue', 'vue.js': 'vue', nextjs: 'next', 'next.js': 'next',
  nodejs: 'node', 'node.js': 'node',
  rest: 'rest', restful: 'rest', graphql: 'graphql', grpc: 'grpc',
  biweekly: 'fortnightly', 'bi-weekly': 'fortnightly', fortnightly: 'fortnightly',
  monorepo: 'monorepo', 'mono-repo': 'monorepo', polyrepo: 'polyrepo', 'multi-repo': 'polyrepo',
  wfh: 'remote', onsite: 'office', 'on-site': 'office', inoffice: 'office',
  saml: 'sso', oidc: 'sso', okta: 'okta',
  kept: 'retain',
    frozen: 'freeze', froze: 'freeze', freezes: 'freeze', freezing: 'freeze',
    gh: 'github', 'github-actions': 'github-actions', gha: 'github-actions', 'ms-teams': 'teams',
}));

export const FAMILIES = [
  ['postgres', 'mysql', 'mongo', 'dynamo', 'sqlserver', 'oracle', 'cassandra', 'sqlite', 'mariadb', 'cockroachdb', 'firestore',
    'relational-db', 'document-db', 'nosql', 'graph-db'],
  ['aws', 'gcp', 'azure', 'on-prem', 'heroku', 'vercel', 'netlify', 'public-cloud', 'private-cloud'],
  ['react', 'vue', 'angular', 'svelte', 'solid'],
  ['rest', 'graphql', 'grpc'],
  ['monorepo', 'polyrepo'],
  ['kubernetes', 'ecs', 'nomad', 'lambda', 'serverless'],
  ['github', 'bitbucket', 'gitlab'],
  ['github-actions', 'jenkins', 'circleci', 'bitbucket-pipelines', 'gitlab-ci'],
  ['javascript', 'typescript'],
  ['python', 'go', 'java', 'rust', 'kotlin', 'node', 'ruby', 'php', 'c#'],
  ['weekly', 'fortnightly', 'monthly', 'daily', 'quarterly'],
  ['remote', 'office', 'hybrid'],
  ['slack', 'teams', 'discord'],
  ['datadog', 'new-relic', 'grafana', 'splunk', 'honeycomb', 'dynatrace', 'prometheus'],
  ['google-workspace', 'microsoft-365'],
  ['jira', 'linear', 'asana', 'trello'],
  ['kafka', 'rabbitmq', 'sqs', 'pubsub', 'kinesis', 'message-queue'],
  ['redis', 'memcached'],
  ['stripe', 'adyen', 'paypal', 'braintree'],
  ['okta', 'auth0', 'cognito', 'keycloak', 'google-workspace', 'azure-ad', 'onelogin'],
  ['zendesk', 'freshdesk', 'intercom', 'jira-service-management', 'servicenow'],
  ['mixpanel', 'amplitude', 'google-analytics', 'heap', 'posthog'],
  ['heroku', 'fargate', 'ecs', 'cloud-run', 'app-engine'],
  ['circleci', 'jenkins', 'github-actions', 'bitbucket-pipelines', 'gitlab-ci', 'travis', 'buildkite'],
  ['scrum', 'kanban'],
  ['miro', 'mural', 'figjam', 'lucidspark'],
  ['react-native', 'flutter', 'xamarin', 'ionic', 'swiftui', 'jetpack-compose', 'kotlin-multiplatform', 'native-apps'],
];

const PROTECTED = new Set([...SYNONYMS.values(), ...FAMILIES.flat()]);
export const KNOWN_OPTIONS = new Set(FAMILIES.flat());

/** Light suffix stemmer (Porter-lite). Keeps short tokens and known names intact. */
export function stem(token) {
  if (token.length <= 4 || SYNONYMS.has(token) || PROTECTED.has(token)) return token;
  const rules = [
    ['ational', 'ate'], ['ization', 'ize'], ['isation', 'ize'], ['fulness', 'ful'],
    ['iveness', 'ive'], ['ements', 'ement'], ['ments', 'ment'], ['ings', ''], ['ing', ''],
    ['ies', 'y'], ['edly', ''], ['ed', ''], ['ers', 'er'], ['es', 'e'], ['s', ''],
  ];
  for (const [suf, rep] of rules) {
    if (token.endsWith(suf) && token.length - suf.length >= 3) {
      if (suf === 's' && /(ss|us|is)$/.test(token)) return token;
      return token.slice(0, token.length - suf.length) + rep;
    }
  }
  return token;
}

export function canonical(token) {
  const t = token.toLowerCase();
  return SYNONYMS.get(t) ?? t;
}

const PHRASES = [
  // general kinds of option (see concepts.js)
  [/\b(?:relational|sql)\s+(?:database|db|datastore|data\s+store|store)s?\b|\brdbms\b/g, 'relational-db'],
  [/\b(?:document|doc)[\s-](?:oriented\s+)?(?:database|db|datastore|data\s+store|store)s?\b/g, 'document-db'],
  [/\bno-?sql(?:\s+(?:database|db|datastore|data\s+store|store))?s?\b/g, 'nosql'],
  [/\bgraph\s+(?:database|db)s?\b/g, 'graph-db'],
  [/\b(?:message|event)\s+(?:queue|broker|bus)s?\b|\bqueueing\s+(?:system|service)\b/g, 'message-queue'],
  [/\bpublic\s+cloud\b/g, 'public-cloud'], [/\bprivate\s+cloud\b/g, 'private-cloud'],
  [/github\s+actions/g, 'github-actions'], [/bitbucket\s+pipelines/g, 'bitbucket-pipelines'],
  [/gitlab\s+ci/g, 'gitlab-ci'], [/google\s+cloud(\s+platform)?/g, 'gcp'],
  [/amazon\s+web\s+services/g, 'aws'], [/on[\s-]prem(ise|ises)?/g, 'on-prem'],
  [/sql\s+server/g, 'sqlserver'], [/microsoft\s+teams|ms\s+teams/g, 'ms-teams'],
  [/pub\s*\/\s*sub/g, 'pubsub'], [/new\s+relic/g, 'new-relic'], [/google\s+workspace|g\s*suite/g, 'google-workspace'],
  [/microsoft\s+365|office\s+365|o365/g, 'microsoft-365'], [/google\s+analytics/g, 'google-analytics'],
  [/azure\s+(?:ad|active\s+directory)|entra(?:\s+id)?/g, 'azure-ad'], [/react\s+native/g, 'react-native'],
  [/(?:two|2)[\s-]weeks?|every\s+(?:two|other)\s+weeks?|bi-?weekly/g, 'fortnightly'],
  [/remote[\s-]first|fully\s+remote|work\s+from\s+anywhere/g, 'remote'], [/return\s+to\s+(?:the\s+)?office|in[\s-]office|on[\s-]site/g, 'office'],
  [/free\s+tiers?/g, 'free-tier'], [/single\s+sign[\s-]?on/g, 'sso'], [/cloud\s+run/g, 'cloud-run'], [/app\s+engine/g, 'app-engine'],
  [/service\s+now/g, 'servicenow'], [/jira\s+service\s+management|jsm/g, 'jira-service-management'],
];

/** Raw word tokens (lowercased, keeps dots/hyphens inside names like node.js). */
// "Go" (the language) and "Teams" (the chat tool) are also everyday words, so they are on the stopword list. They are
// only read as products when the context says so: capitalised in the middle of a sentence, or right after a verb that
// takes an option ("use Go", "on Teams"). "go with X", "Go ahead" and "the Teams agreed" stay ordinary words.
const AS_GO = new RegExp([
  String.raw`(?<=[\w,)"'-]\s+)Go\b(?![-\s]*(?:with|ahead|live|through|to|on|for\s+it)\b)(?!-)`, // "...choose Go for"
  String.raw`\b(?:use|using|in|adopt|adopting|choose|chose|rewrite\s+in|written\s+in|standardi[sz]e\s+on|switch\s+to|move\s+to|migrate\s+to|than)\s+go\b(?![-\s]*(?:with|ahead|live|through|to)\b)(?!-)`, // "use go"
  String.raw`(?:^|[.!?:]\s*)Go(?=\s+(?:was|is|will|has|had|would|became|remains|replaces|for\s+(?!it\b)))`, // "Go was chosen", "Decision: Go for"
].join('|'), 'gi');
const AS_TEAMS = /\b(?:use|using|on|in|to|over|from|adopt|adopting|via|than|and|or|with)\s+Teams\b(?!\s+(?:will|should|are|is|can|must|need|have|may|agreed|decided|were|was|who))/g;
function markProducts(text) {
  return text
    .replace(AS_GO, (m) => m.replace(/\bgo\b/i, 'golang'))
    .replace(AS_TEAMS, (m) => m.replace(/Teams\b/, 'ms-teams'));
}

const PRODUCT_MARKERS = new Set(['golang', 'ms-teams']);

export function words(text) {
  let t = markProducts(String(text || '')).toLowerCase();
  for (const [re, rep] of PHRASES) t = t.replace(re, rep);
  return (t.match(/[a-z0-9][a-z0-9.+#-]*[a-z0-9+#]|[a-z0-9]/g) || [])
    .map((w) => w.replace(/\.$/, ''));
}

/** Content terms: canonicalized, stop-worded, stemmed. */
// "Sign in with X" and "X for login" are about single sign-on. Done here and not in words(), which the meaning model reads.
const SIGN_IN = /\b(?:sign|log)(?:s|ging|ing)?[\s-]?in\b(?=\s*(?:$|[.,;:)]|with\b|to\b|for\b|via\b|through\b|using\b|page\b|is\b|will\b))/gi;
export function terms(text) {
  const out = [];
  for (const w of words(String(text || '').replace(SIGN_IN, 'sso'))) {
    const c = canonical(w);
    // Stopwords are judged on the raw token: "golang" and "ms-teams" canonicalise to go / teams but are products.
    if (STOPWORDS.has(w) || (STOPWORDS.has(c) && !PRODUCT_MARKERS.has(w)) || c.length < 2 || /^\d+$/.test(c)) continue;
    out.push(stem(c));
  }
  return out;
}


/** Normalize an option phrase ("PostgreSQL 16", "the Postgres", "deploy on Fridays") to a comparable key. */
const OPTION_FILLER = new Set(['permanent', 'new', 'additional', 'all', 'primary', 'existing', 'current', 'default', 'single', 'main', 'entire', 'whole', 'internal', 'external']);
const OPTION_VERBS = new Set(['deploy', 'release', 'ship', 'run', 'hold', 'do', 'use', 'host', 'store', 'build', 'meet', 'work', 'push', 'merge', 'adopt', 'migrate', 'move', 'switch', 'stay', 'remain', 'be', 'have']);
export function optionKey(phrase) {
  // An option phrase is a noun phrase, so a capitalised leading "Go" is the language, not the verb.
  phrase = String(phrase || '').replace(/^(\s*(?:the\s+)?)Go\b(?![-\s]*(?:with|ahead|live|through|to)\b)/, '$1golang');
  const t = terms(phrase).filter((x) => !/^v?\d/.test(x) && !/^\d+(am|pm)$/.test(x) && !(x in NUMBER_WORDS));
  const known = t.find((x) => KNOWN_OPTIONS.has(x));
  if (known) return known;
  const content = t.filter((x) => !OPTION_VERBS.has(x) && !OPTION_FILLER.has(x));
  return (content.length ? content : t).slice(0, 3).join(' ');
}

export function sentences(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?;])\s+(?=[A-Z0-9"“(])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function jaccard(a, b) {
  const A = new Set(a), B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90, hundred: 100 };
const UNIT_RE = /^(days?\s+a\s+week|business\s+days?|days?|weeks?|months?|years?|hours?|minutes?|seconds?|percent|%|[kmgt]b|[a-z]{3,})/;
const NOT_UNITS = new Set(['and', 'or', 'of', 'the', 'to', 'for', 'per', 'a', 'an', 'in', 'on', 'at', 'by', 'with', 'from', 'more', 'less', 'times', 'am', 'pm', 'st', 'nd', 'rd', 'th']);
// Time units on one scale (days), so "2 weeks" and "14 days" are the same amount.
const TIME_DAYS = { second: 1 / 86400, minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 };

const DATA_GB = { kb: 1e-6, mb: 1e-3, gb: 1, tb: 1000 };

/** Do two numeric commitments disagree? null when they cannot be compared (different kinds of unit). */
export function quantitiesDiffer(a, b) {
  if (a.days !== undefined && b.days !== undefined) return Math.abs(a.days - b.days) / Math.max(a.days, b.days) > 0.1;
  if (a.unit === b.unit) return a.value !== b.value;
  return null;
}

/** Numeric commitments in a sentence: [{value, unit}] e.g. "14 days", "$15", "three days a week". */
export function quantities(text) {
  const out = [];
  // A number that numbers a thing ("line 3", "phase 2", "version 4") is a label, not a quantity.
  const t = String(text || '').toLowerCase().replace(/\b(?:line|phase|tier|level|step|section|chapter|page|version|sprint|figure|table|item|ward|floor|zone|plant|site|store|unit|squad|stage|priority|severity|sev|rev|release)\s*#?\d+(?:\.\d+)*/g, ' ')
    // "a 30-day trial" and "a two-month trial" state amounts just as "30 days" does
    .replace(/\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|sixty|ninety)-(second|minute|hour|day|week|month|year)s?\b/g, '$1 $2s');
  // (?<![a-z0-9]) keeps identifiers such as P2, V2, Sev1 and L3 from being read as the number 2, 2, 1 and 3
  const re = /(\$|€|£)?\s*(?<![a-z0-9])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|sixty|ninety|hundred)\s*(%|(?:(?:business|working|calendar|consecutive)\s+)?[a-z]+(?:\s+(?:a|per)\s+week|\s+days?)?)?/g;
  let m;
  while ((m = re.exec(t))) {
    const value = Number.isFinite(Number(m[2].replace(/,/g, ''))) ? Number(m[2].replace(/,/g, '')) : NUMBER_WORDS[m[2]];
    let unit = m[1] ? 'money' : (m[3] || '').trim();
    if (!m[1]) {
      unit = unit.replace(/^(?:business|working|calendar|consecutive)\s+/, '');
      const um = unit.match(UNIT_RE);
      if (!um) continue;
      if (NOT_UNITS.has(um[1])) continue;
      unit = stem(um[1]).replace(/s$/, '').replace('percent', '%');
      if (/^(?:dollar|euro|pound|usd|eur|gbp|inr|rupee|cent)/.test(unit)) unit = 'money';
    }
    const q = { value, unit };
    if (DATA_GB[unit] !== undefined) { q.value = value * DATA_GB[unit]; q.unit = 'gb'; }
    if (TIME_DAYS[unit] !== undefined) q.days = value * TIME_DAYS[unit];
    out.push(q);
  }
  return out;
}

/** An option as the author spelled it ("MongoDB", not the internal key "mongo"), taken from the first text that names it. */
export function spelled(key, ...texts) {
  for (const text of texts) {
    const toks = [...String(text || '').matchAll(/[A-Za-z0-9][\w.+#-]*[\w+#]|[A-Za-z0-9]/g)];
    for (let i = 0; i < toks.length; i++) for (let n = Math.min(3, toks.length - i); n >= 1; n--) {
      const last = toks[i + n - 1], t = String(text).slice(toks[i].index, last.index + last[0].length), w = words(t);
      if (w.length === 1 && canonical(w[0]) === key) return t;
    }
  }
  return /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/.test(key) ? key[0].toUpperCase() + key.slice(1) : key;
}
