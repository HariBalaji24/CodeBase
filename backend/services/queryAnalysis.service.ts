export type QueryIntent =
  | "definition"
  | "usage"
  | "explain"
  | "debug"
  | "architecture"
  | "test"
  | "config"
  | "general";

export type QueryAnalysis = {
  query: string;
  normalized: string;
  tokens: string[];
  keywords: string[];
  identifiers: string[];
  phrases: string[];
  fileHints: string[];
  // Synonyms / decomposed identifier words / related function names.
  relatedTerms: string[];
  intent: QueryIntent;
  // Alternative phrasings used for extra semantic lookups.
  expandedQueries: string[];
  // One search per step of a multi-part question ("from login to refresh and logout"),
  // each prefixed with the topic. Empty for single-part questions.
  subQueries: string[];
  // The question is about documentation, setup or usage instructions rather than code.
  wantsDocs: boolean;
  // The question follows code across functions (a flow, dependencies, callers), so the
  // functions the best chunks call are worth retrieving too.
  wantsReferences: boolean;
  // The question names both sides of a system boundary (frontend/backend, producer/worker),
  // so evidence necessarily spans multiple files/layers even without an explicit step list.
  crossBoundary: boolean;
};

const STOPWORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "being",
  "do", "does", "did", "done", "have", "has", "had", "having",
  "how", "what", "where", "which", "who", "whom", "whose", "why", "when",
  "this", "that", "these", "those", "it", "its", "they", "them", "their",
  "i", "we", "you", "your", "my", "our", "me", "us",
  "in", "on", "at", "to", "from", "by", "for", "with", "about", "into",
  "of", "and", "or", "but", "if", "then", "than", "so", "as", "not", "no",
  "can", "could", "should", "would", "will", "shall", "may", "might", "must",
  "there", "here", "also", "any", "all", "some", "such", "very", "just",
  "please", "show", "tell", "give", "find", "get", "make", "want", "need",
]);

const WORD = /[A-Za-z_$][\w$]*/g;
const NORMALIZED_TOKEN = /[a-z0-9_$]+/g;
const FILE_HINT =
  /[\w./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|scala|html|css|scss|vue|svelte|json|ya?ml|toml|xml|md|mdx|sql|graphql|prisma|sh)/i;
const QUOTED = /"([^"]+)"|'([^']+)'|`([^`]+)`/g;

// Common code-verb aliases. Used to expand an identifier into the names other
// developers are likely to have used for the same concept.
const VERB_SYNONYMS: Record<string, string[]> = {
  get: ["fetch", "retrieve", "load", "read", "find"],
  fetch: ["get", "retrieve", "load"],
  retrieve: ["get", "fetch", "load"],
  read: ["get", "load", "fetch"],
  load: ["get", "fetch", "read"],
  set: ["update", "write", "save", "store", "put"],
  update: ["set", "modify", "patch", "write"],
  write: ["set", "save", "update", "store"],
  create: ["add", "insert", "new", "make", "build"],
  add: ["create", "insert", "append"],
  insert: ["create", "add"],
  make: ["create", "build", "construct"],
  build: ["create", "construct", "generate", "make"],
  generate: ["build", "create", "make"],
  delete: ["remove", "destroy", "drop", "clear"],
  remove: ["delete", "drop", "clear"],
  destroy: ["delete", "dispose", "close"],
  init: ["initialize", "setup", "bootstrap", "start", "create"],
  initialize: ["init", "setup", "start"],
  setup: ["init", "initialize", "configure"],
  start: ["init", "run", "launch", "open"],
  stop: ["close", "shutdown", "dispose", "end"],
  open: ["connect", "start", "create"],
  close: ["disconnect", "shutdown", "release", "stop"],
  connect: ["open", "link", "attach"],
  disconnect: ["close", "release"],
  handle: ["process", "on", "listen", "consume", "dispatch"],
  process: ["handle", "parse", "transform"],
  parse: ["decode", "read", "extract", "transform"],
  validate: ["check", "verify", "assert", "ensure"],
  check: ["validate", "verify", "assert"],
  send: ["post", "request", "submit", "dispatch", "publish"],
  request: ["fetch", "send", "call", "req", "http", "query"],
  response: ["res", "reply", "http", "result"],
  route: ["routing", "router", "endpoint", "path", "url"],
  routing: ["route", "router", "endpoint", "handler"],
  router: ["route", "routing", "endpoint", "middleware"],
  middleware: ["handler", "plugin", "interceptor", "app.use"],
  handler: ["middleware", "callback", "listener", "function"],
  endpoint: ["route", "path", "url", "api"],
  server: ["app", "express", "http", "listen"],
  app: ["application", "server", "express"],
  database: ["db", "store", "repository", "query"],
  query: ["find", "filter", "search", "select"],
  call: ["invoke", "run", "execute", "request"],
  run: ["execute", "start", "invoke", "call"],
  execute: ["run", "invoke", "call"],
  auth: ["authentication", "authorize", "login", "signin", "token"],
  login: ["signin", "auth", "authenticate"],
  logout: ["signout", "auth", "session"],
  config: ["configuration", "settings", "options", "env"],
  configuration: ["config", "settings", "options"],
  error: ["exception", "failure", "err", "fault"],
  exception: ["error", "failure"],
  test: ["spec", "check", "assert", "verify"],
  use: ["consume", "apply", "invoke"],
};

// Splits camelCase / snake_case / kebab-case identifiers into words.
const identifierParts = (identifier: string): string[] =>
  identifier
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_$.-]+/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .filter((part) => part.length > 1);

const looksLikeIdentifier = (token: string): boolean =>
  /[_$]/.test(token) ||
  /[a-z][A-Z]/.test(token) ||
  /^[A-Z][a-z]+[A-Z]/.test(token) ||
  /^[A-Z0-9_]{3,}$/.test(token) ||
  /\d/.test(token);

const INTENT_RULES: { intent: QueryIntent; words: string[] }[] = [
  { intent: "definition", words: ["define", "definition", "declared", "signature", "implemented", "where is", "where are"] },
  { intent: "usage", words: ["use", "used", "usage", "call", "called", "caller", "reference", "references"] },
  { intent: "debug", words: ["bug", "error", "fail", "fails", "failure", "throw", "throws", "crash", "issue", "broken"] },
  { intent: "architecture", words: ["architecture", "flow", "pipeline", "structure", "design", "module", "component", "communicate", "communication", "integrate", "integration", "endpoint", "endpoints"] },
  { intent: "test", words: ["test", "tests", "spec", "mock", "fixture"] },
  { intent: "config", words: ["config", "configuration", "env", "environment", "setting", "settings", "deploy", "dependencies", "dependency", "package", "scripts", "license"] },
  { intent: "explain", words: ["explain", "how", "works", "work", "describe", "overview"] },
];

// Words that separate the steps of a workflow question.
const STEP_SEPARATOR = /\s*[,;]\s*|\s+(?:and|then|to|from|through|via|until|before|after)\s+/i;
// Filler that says nothing about which code to find ("how does auth WORK").
const TOPIC_FILLER = new Set(["work", "works", "working", "happen", "happens", "flow", "process", "handled"]);
const DOC_WORDS =
  /\b(readme|docs?|documentation|install|installation|setup|set up|getting started|guide|tutorial|deploy|deployment|run locally|license)\b/i;

const REFERENCE_WORDS =
  /\b(flow|end[- ]to[- ]end|lifecycle|trace|calls?|called|callers?|depends?|dependenc(?:y|ies)|what happens|step by step|pipeline|from .+ to .+|communicates?|communication|integrates?|integration|talks? to|connects? to|api endpoints?)\b/i;

// Questions that name two sides of a system boundary (frontend/backend, producer/worker,
// client/server) describe a cross-file relationship even when they use neither "flow" nor
// "from X to Y" — "how does the frontend communicate with the backend" has no step list and no
// verb from REFERENCE_WORDS covers it in isolation, but naming both sides is itself the signal.
const CROSS_BOUNDARY_PAIRS: [RegExp, RegExp][] = [
  [/\bfrontend\b/i, /\bback[- ]?end\b/i],
  [/\bclient\b/i, /\bserver\b/i],
  [/\bproducer\b/i, /\bworker\b|\bconsumer\b/i],
  [/\bui\b/i, /\bapi\b/i],
];
const mentionsCrossBoundary = (text: string): boolean =>
  CROSS_BOUNDARY_PAIRS.some(([a, b]) => a.test(text) && b.test(text));

const meaningfulWords =(text: string): string[] =>
  (text.toLowerCase().match(NORMALIZED_TOKEN) ?? []).filter((token) => token.length >= 3 && !STOPWORDS.has(token));

// "How does authentication work from login to refresh-token rotation and logout?"
//   -> ["authentication login", "authentication refresh token rotation", "authentication logout"]
const decomposeQuery = (query: string): string[] => {
  const parts = query
    .replace(/[?.!]+\s*$/, "")
    .split(STEP_SEPARATOR)
    .map(meaningfulWords);
  const [first = [], ...steps] = parts;
  const topic = first.filter((word) => !TOPIC_FILLER.has(word));
  const stepWords = steps.filter((words) => words.length > 0);
  if (stepWords.length < 2) return [];
  return [...new Set(stepWords.map((words) => [...topic, ...words].join(" ")))].slice(0, 4);
};

export const analyzeQuery = (raw: string): QueryAnalysis => {
  const query = raw.trim();
  const normalized = query.toLowerCase().replace(/\s+/g, " ");

  const tokens = [...new Set(normalized.match(NORMALIZED_TOKEN) ?? [])].filter(
    (token) => token.length > 1,
  );

  const identifiers = [...new Set((query.match(WORD) ?? []).filter(looksLikeIdentifier))].slice(0, 12);
  const fileHints = [...new Set(query.match(FILE_HINT) ?? [])].slice(0, 8);
  const phrases = [
    ...new Set(
      [...query.matchAll(QUOTED)]
        .map((match) => match[1] ?? match[2] ?? match[3] ?? "")
        .filter(Boolean),
    ),
  ].slice(0, 6);

  const meaningful = tokens.filter(
    (token) => token.length >= 3 && !STOPWORDS.has(token),
  );

  const keywords = [
    ...new Set([
      ...identifiers.map((identifier) => identifier.toLowerCase()),
      ...phrases.map((phrase) => phrase.toLowerCase()),
      ...meaningful,
    ]),
  ].slice(0, 14);

  // Build related names: identifier words, verb synonyms, and <verb><Rest>
  // guesses such as getUser -> fetchUser / loadUser.
  const related = new Set<string>();
  for (const identifier of identifiers) {
    const parts = identifierParts(identifier);
    for (const part of parts) related.add(part);

    const [first, ...rest] = parts;
    if (!first) continue;

    const synonyms = VERB_SYNONYMS[first] ?? [];
    for (const synonym of synonyms) {
      related.add(synonym);
      if (rest.length > 0) related.add(`${synonym} ${rest.join(" ")}`);
    }
  }
  for (const token of meaningful) {
    for (const synonym of VERB_SYNONYMS[token] ?? []) related.add(synonym);
  }
  const relatedTerms = [...related]
    .filter((term) => !STOPWORDS.has(term) && term.length > 1)
    .slice(0, 40);

  const intent =
    INTENT_RULES.find((rule) => rule.words.some((word) => normalized.includes(word)))?.intent ??
    "general";

  const expandedQueries = [
    ...new Set(
      [
        query,
        [...identifiers, ...meaningful].join(" "),
        relatedTerms.slice(0, 12).join(" "),
        [...identifiers.flatMap(identifierParts), ...meaningful].join(" "),
      ].filter((value) => value.length > 2),
    ),
  ].slice(0, 4);

  const subQueries = decomposeQuery(query);
  const crossBoundary = mentionsCrossBoundary(normalized);

  return {
    query,
    normalized,
    tokens,
    keywords,
    identifiers,
    phrases,
    fileHints,
    relatedTerms,
    intent,
    expandedQueries,
    subQueries,
    wantsDocs: DOC_WORDS.test(normalized),
    // "How does X work" and "why does X fail" are answered by X's implementation plus what it
    // calls, so those intents follow calls too.
    wantsReferences:
      subQueries.length >= 2 ||
      intent === "architecture" ||
      intent === "explain" ||
      intent === "debug" ||
      crossBoundary ||
      REFERENCE_WORDS.test(normalized),
    crossBoundary,
  };
};
