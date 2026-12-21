// Concept hierarchy ("is-a") for options.
//
// People rarely name the product. They write "a document database", "a message queue" or "a NoSQL store". Matching
// by name alone misses those. This table says which specific options belong to which general class, so the judge
// can reason the way a person does:
//   "use a NoSQL store"        vs  "PostgreSQL"  -> different kinds of database: conflict
//   "use a NoSQL store"        vs  "MongoDB"     -> MongoDB is a NoSQL store: compatible, not a conflict
//   "use a relational database" vs "PostgreSQL"  -> compatible
// All of it is plain data: deterministic, explainable, extensible without retraining anything.

export const CLASS_MEMBERS = {
  'relational-db': ['postgres', 'mysql', 'sqlserver', 'oracle', 'sqlite', 'mariadb', 'cockroachdb'],
  'document-db': ['mongo', 'firestore'],
  'kv-store': ['redis', 'dynamo', 'memcached'],
  nosql: ['mongo', 'dynamo', 'cassandra', 'firestore', 'document-db', 'kv-store', 'graph-db'],
  'message-queue': ['kafka', 'rabbitmq', 'sqs', 'pubsub', 'kinesis'],
  'public-cloud': ['aws', 'gcp', 'azure'],
  'ci-platform': ['github-actions', 'jenkins', 'circleci', 'bitbucket-pipelines', 'gitlab-ci', 'travis', 'buildkite'],
  'identity-provider': ['okta', 'auth0', 'cognito', 'keycloak', 'azure-ad', 'onelogin'],
  'frontend-framework': ['react', 'vue', 'angular', 'svelte', 'solid'],
  'observability-tool': ['datadog', 'new-relic', 'grafana', 'splunk', 'honeycomb', 'dynatrace', 'prometheus'],
  'payment-provider': ['stripe', 'adyen', 'paypal', 'braintree'],
  'chat-tool': ['slack', 'teams', 'discord'],
  'work-tracker': ['jira', 'linear', 'asana', 'trello'],
};

// child -> every class it belongs to, including classes of classes (mongo -> document-db -> nosql)
const ANCESTORS = new Map();
function ancestorsOf(x, seen = new Set()) {
  if (ANCESTORS.has(x)) return ANCESTORS.get(x);
  const out = new Set();
  for (const [cls, members] of Object.entries(CLASS_MEMBERS)) {
    if (members.includes(x) && !seen.has(cls)) {
      out.add(cls);
      for (const up of ancestorsOf(cls, new Set([...seen, x]))) out.add(up);
    }
  }
  ANCESTORS.set(x, out);
  return out;
}

export const isClass = (x) => Object.prototype.hasOwnProperty.call(CLASS_MEMBERS, x);

/** True when one option is the same as, or a kind of, the other ("mongo" is a "nosql"). */
export function compatibleOptions(a, b) {
  if (!a || !b) return false;
  return a === b || ancestorsOf(a).has(b) || ancestorsOf(b).has(a);
}

/** Classes an option belongs to, for explanations ("MongoDB is a NoSQL store"). */
export function classesOf(x) { return [...ancestorsOf(x)]; }

/** Everything an option stands for: itself plus its classes. Used to widen retrieval terms. */
export function expand(x) { return [x, ...ancestorsOf(x)]; }
