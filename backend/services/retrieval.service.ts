import { analyzeQuery, type QueryAnalysis, type QueryIntent } from "./queryAnalysis.service.ts";
import { retrievalConfig } from "../config/retrieval.config.ts";
import type { ChunkRecord } from "./vectorstore.service.ts";
import { rerankScores } from "./reranker.service.ts";

/*
 * Hybrid retrieval: keyword search (BM25) + cosine similarity, top K chunks.
 *
 *   1. Candidates: the nearest chunks by cosine similarity (vector index) plus the best BM25
 *      matches over the whole corpus.
 *   2. Every candidate gets an exact cosine score against the query vector, including chunks
 *      that only keyword search found (their stored vectors are fetched).
 *   3. Hybrid score = alpha * normalised cosine + (1 - alpha) * normalised BM25, plus small
 *      boosts for exact symbol / file-name matches and penalties for low-signal files.
 *   4. The top K are returned, at most `maxPerFile` from one file. Retrieved parts of one
 *      split declaration come back as a single excerpt (see PARTS OF ONE DECLARATION).
 *
 * The store is an interface so the same code runs against Chroma in production and an
 * in-memory index in the offline evaluation (eval/run-eval.ts).
 */

export type RetrievalStore = {
  key: string;
  vectorSearch: (embedding: number[], k: number) => Promise<ChunkRecord[]>;
  corpus: (limit: number) => Promise<ChunkRecord[]>;
  embeddings: (ids: string[]) => Promise<Map<string, number[]>>;
};

// semantic: vector index; keyword: BM25; symbol: declares / is named after an identifier in the
// question; reference: declares a function that a top chunk calls.
export type RetrievalSource = "semantic" | "keyword" | "symbol" | "reference";
export type RetrievalMode = "hybrid" | "vector" | "keyword";
export type FusionMethod = "weighted" | "rrf";

export type RetrievedChunk = ChunkRecord & {
  sources: RetrievalSource[];
  // Cosine similarity between the query and the chunk (exact, not approximate).
  semanticScore: number;
  // BM25 score normalised to 0..1 within the candidate set.
  keywordScore: number;
  // Combined score before boosts and penalties.
  fusionScore: number;
  // Final ranking score.
  rerankScore: number;
};

export type RetrieveOptions = {
  topK: number;
  mode: RetrievalMode;
  fusion: FusionMethod;
  alpha: number;
  vectorCandidates: number;
  keywordCandidates: number;
  maxPerFile: number;
  minRelativeScore: number;
  queryVariants: number;
  // Exact symbol / file-name candidates and the call-following pass (hybrid and keyword modes).
  exactMatch: boolean;
  followReferences: boolean;
  // Return retrieved parts of one split declaration as a single excerpt (hybrid and keyword modes).
  mergeParts: boolean;
  // Blend a cross-encoder's verdict into the ranking of the best candidates.
  rerank: boolean;
  // Attach (and, with RETRIEVAL_DEBUG=1, log) each stage's ranking to the trace.
  debug: boolean;
};

export const defaultRetrieveOptions = (): RetrieveOptions => ({
  topK: retrievalConfig.finalTopK,
  mode: "hybrid",
  fusion: "weighted",
  alpha: retrievalConfig.hybridAlpha,
  vectorCandidates: retrievalConfig.vectorCandidates,
  keywordCandidates: retrievalConfig.keywordCandidates,
  maxPerFile: retrievalConfig.maxPerFile,
  minRelativeScore: retrievalConfig.minRelativeScore,
  queryVariants: retrievalConfig.queryVariants,
  exactMatch: true,
  followReferences: true,
  mergeParts: retrievalConfig.mergedChunkMaxChars > 0,
  rerank: retrievalConfig.rerankEnabled,
  debug: retrievalConfig.debug,
});

// One line per chunk: "path:start-end score".
export type DebugRow = { chunk: string; score: number };

export type RetrievalDebug = {
  vectorTop: DebugRow[];
  keywordTop: DebugRow[];
  exactHits: DebugRow[];
  // Weighted / RRF fusion before boosts, penalties and the reference pass.
  fusedTop: DebugRow[];
  // Final ranking after boosts, penalties and references, before the per-file cap.
  rerankedTop: DebugRow[];
  referenceAdded: (DebugRow & { via: string; name: string })[];
  // Chunks that ranked above the last selected chunk but were skipped by maxPerFile.
  droppedByFileCap: DebugRow[];
};

export type RetrievalTrace = {
  mode: RetrievalMode;
  fusion: FusionMethod;
  intent: QueryIntent;
  vectorCandidates: number;
  keywordCandidates: number;
  exactCandidates: number;
  referenceCandidates: number;
  candidates: number;
  returned: number;
  topK: number;
  maxPerFile: number;
  vectorError: string | null;
  timingsMs: { embed: number; vector: number; keyword: number; rerank: number; total: number };
  debug?: RetrievalDebug;
};

export type RetrievalResult = {
  chunks: RetrievedChunk[];
  analysis: QueryAnalysis;
  queryEmbedding: number[];
  trace: RetrievalTrace;
};

/* =======================================================
   KEYWORD SEARCH (BM25)
======================================================= */

export const tokenize = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .match(/[a-z0-9_$]+/g) ?? [];

type Bm25Doc = { counts: Map<string, number>; length: number };
type Bm25Index = { docs: Map<string, Bm25Doc>; df: Map<string, number>; avgdl: number; docCount: number };

const bm25Cache = new Map<string, { index: Bm25Index; corpusLength: number; expiresAt: number }>();
const BM25_CACHE_TTL_MS = 5 * 60 * 1000;

// What keyword search sees: the file path, declared symbols, imports and the code itself.
const searchableText = (chunk: ChunkRecord) =>
  `${chunk.path} ${chunk.symbols.join(" ")} ${chunk.dependencies.join(" ")} ${chunk.content.slice(0, 6_000)}`;

const buildBm25Index = (chunks: ChunkRecord[]): Bm25Index => {
  const docs = new Map<string, Bm25Doc>();
  const df = new Map<string, number>();
  let totalLength = 0;

  for (const chunk of chunks) {
    const tokens = tokenize(searchableText(chunk));
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    docs.set(chunk.id, { counts, length: tokens.length });
    totalLength += tokens.length;
    for (const token of counts.keys()) df.set(token, (df.get(token) ?? 0) + 1);
  }

  return { docs, df, avgdl: chunks.length > 0 ? totalLength / chunks.length : 0, docCount: chunks.length };
};

const getBm25Index = (key: string, corpus: ChunkRecord[]): Bm25Index => {
  const now = Date.now();
  const cached = bm25Cache.get(key);
  if (cached && cached.expiresAt > now && cached.corpusLength === corpus.length) return cached.index;
  const index = buildBm25Index(corpus);
  bm25Cache.set(key, { index, corpusLength: corpus.length, expiresAt: now + BM25_CACHE_TTL_MS });
  return index;
};

// Query terms with weights: words the user typed count fully, expansions (synonyms,
// related names) count less so they help recall without drowning the actual question.
export const weightedQueryTerms = (analysis: QueryAnalysis): Map<string, number> => {
  const weights = new Map<string, number>();
  const add = (terms: string[], weight: number) => {
    for (const term of terms) {
      if (term.length < 2) continue;
      weights.set(term, Math.max(weights.get(term) ?? 0, weight));
    }
  };
  add(analysis.identifiers.flatMap(tokenize), 1);
  add(analysis.keywords.flatMap(tokenize), 1);
  add(analysis.fileHints.flatMap(tokenize), 1);
  add(analysis.relatedTerms.flatMap(tokenize), retrievalConfig.synonymWeight);
  return weights;
};

const bm25Score = (index: Bm25Index, doc: Bm25Doc, terms: Map<string, number>): number => {
  const { bm25K1: k1, bm25B: b } = retrievalConfig;
  let score = 0;
  for (const [term, weight] of terms) {
    const tf = doc.counts.get(term) ?? 0;
    if (tf === 0) continue;
    const df = index.df.get(term) ?? 0;
    const idf = Math.log(1 + (index.docCount - df + 0.5) / (df + 0.5));
    const norm = 1 - b + b * (doc.length / Math.max(1, index.avgdl));
    score += weight * idf * ((tf * (k1 + 1)) / (tf + k1 * norm));
  }
  return score;
};

// BM25 over the whole corpus. Scores are raw (not normalised).
export const keywordSearch = (
  storeKey: string,
  corpus: ChunkRecord[],
  analysis: QueryAnalysis,
  limit: number,
): { chunk: ChunkRecord; score: number }[] => {
  if (corpus.length === 0) return [];
  const terms = weightedQueryTerms(analysis);
  if (terms.size === 0) return [];

  const index = getBm25Index(storeKey, corpus);
  const scored: { chunk: ChunkRecord; score: number }[] = [];
  for (const chunk of corpus) {
    const doc = index.docs.get(chunk.id);
    if (!doc) continue;
    const score = bm25Score(index, doc, terms);
    if (score > 0) scored.push({ chunk, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
};

/* =======================================================
   SCORING HELPERS
======================================================= */

const dot = (a: number[], b: number[]): number => {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) sum += a[i]! * b[i]!;
  return sum;
};

const INTENT_CHUNK_PRIORITY: Record<QueryIntent, string[]> = {
  definition: ["function", "method", "class", "interface", "type", "enum", "constant", "module", "other"],
  usage: ["function", "method", "module", "constant", "class", "other"],
  debug: ["function", "method", "module", "class", "other"],
  architecture: ["class", "module", "interface", "function", "doc", "constant", "other"],
  test: ["function", "method", "module", "other"],
  config: ["config", "constant", "module", "doc", "other", "function"],
  explain: ["function", "method", "class", "module", "interface", "type", "doc", "constant", "other"],
  general: ["function", "method", "class", "module", "interface", "type", "doc", "constant", "config", "other"],
};

// Files that are rarely the answer to a code question (unless the question is about configuration).
const GENERIC_PATH_PATTERNS: RegExp[] = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$/i,
  /(^|\/)package\.json$/i,
  /(^|\/)tsconfig[^/]*\.json$/i,
  /(^|\/)\.eslintrc[^/]*$/i,
  /(^|\/)\.prettierrc[^/]*$/i,
  /(^|\/)\.(gitignore|npmrc|nvmrc|editorconfig)$/i,
  /(^|\/)(LICENSE|LICENCE|CHANGELOG[^/]*)$/i,
  /(^|\/)\.github\//i,
];

const isTestPath = (path: string): boolean =>
  /(^|\/)(__tests__|tests?|specs?)\//i.test(path) || /\.(test|spec)\.[a-z]+$/i.test(path);

const isDocChunk = (chunk: ChunkRecord): boolean =>
  chunk.chunkType === "doc" || /\.(md|mdx|rst|txt)$/i.test(chunk.path) || /(^|\/)docs?\//i.test(chunk.path);

const lowSignalMultiplier = (chunk: ChunkRecord, analysis: QueryAnalysis): number => {
  if (analysis.intent === "test") return 1;
  // A configuration question is answered by config files and docs, but still not by tests.
  if (analysis.intent === "config") return isTestPath(chunk.path) ? retrievalConfig.testPenalty : 1;
  let multiplier = 1;
  if (!analysis.wantsDocs && isDocChunk(chunk)) multiplier *= retrievalConfig.docPenalty;
  const dataPath =
    /(^|\/)(fixtures?|__fixtures__|mocks?|__mocks__|testdata|test-data|samples?|examples?)\//i.test(chunk.path) ||
    /(^|\/)[^/]+\.(csv|ndjson)$/i.test(chunk.path);
  if (GENERIC_PATH_PATTERNS.some((pattern) => pattern.test(chunk.path)) || dataPath) {
    multiplier *= retrievalConfig.genericPenalty;
  }
  if (isTestPath(chunk.path)) multiplier *= retrievalConfig.testPenalty;
  return multiplier;
};

const minMax = (values: number[]) => {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return (value: number) => (max - min > 1e-9 ? (value - min) / (max - min) : values.length > 0 ? 1 : 0);
};

const RRF_K = 60;

const label = (chunk: ChunkRecord) => `${chunk.path}:${chunk.startLine}-${chunk.endLine}`;
const row = (chunk: ChunkRecord, score: number): DebugRow => ({ chunk: label(chunk), score: Number(score.toFixed(4)) });

/* =======================================================
   EXACT NAMES
======================================================= */

// "AuthService", "auth_service", "auth-service", "auth.service" all compare equal.
const normalizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

// notification.processor.ts -> "notificationprocessor"; index files are named after their folder.
const fileStem = (path: string): string => {
  const parts = path.split("/");
  const base = (parts.at(-1) ?? "").replace(/(\.[a-z0-9]+)+$/i, "");
  return normalizeName(base === "index" ? (parts.at(-2) ?? base) : base);
};

// Generic words that happen to match huge numbers of filenames by themselves
// ("service" matches every *.service.ts) and so would flood exact-name matching with noise
// if allowed to match a file by just being contained in its stem.
const GENERIC_FILE_WORDS = new Set([
  "service", "controller", "repository", "module", "util", "utils", "helper", "helpers",
  "handler", "manager", "model", "models", "type", "types", "interface", "interfaces",
  "config", "index", "test", "tests", "spec", "component", "page", "route", "routes",
  "login", "logout", "auth", "user", "users", "dto", "create", "update", "delete", "get",
]);

// Chunks that declare a name the question mentions come first, then chunks of a file named
// after it. Names shorter than 3 characters are skipped (too likely to be noise); the question's
// plain keywords are included too, not just CamelCase-looking identifiers, so a lowercase
// mention like "jwt strategy" still finds jwt.strategy.ts without saying "JwtStrategy".
const exactNameMatches = (corpus: ChunkRecord[], analysis: QueryAnalysis, limit: number): ChunkRecord[] => {
  const names = [
    ...new Set(
      [...analysis.identifiers, ...analysis.fileHints, ...analysis.keywords]
        .map(normalizeName)
        .filter((name) => name.length >= 3),
    ),
  ];
  if (names.length === 0 || limit === 0) return [];
  const declaredSet = new Set(names);
  const declared: ChunkRecord[] = [];
  const inFile: ChunkRecord[] = [];
  for (const chunk of corpus) {
    if (chunk.symbols.some((symbol) => declaredSet.has(normalizeName(symbol)))) {
      declared.push(chunk);
      continue;
    }
    const stem = fileStem(chunk.path);
    const basename = normalizeName(chunk.path.split("/").at(-1) ?? "");
    const matches = names.some(
      (name) =>
        name === stem ||
        name === basename ||
        // Partial (containment) matches need a longer, more distinctive name than an exact
        // match does, or a short common word like "login" matches every unrelated DTO too.
        (!GENERIC_FILE_WORDS.has(name) && name.length >= 4 && stem.includes(name)),
    );
    if (matches) inFile.push(chunk);
  }
  return [...declared, ...inFile].slice(0, limit);
};

/* =======================================================
   REFERENCES
======================================================= */

// Calls that say nothing about the code's own flow (built-ins, common library methods).
const COMMON_CALLS = new Set([
  "if", "for", "while", "switch", "catch", "return", "function", "typeof", "await", "super", "constructor",
  "require", "import", "then", "finally", "resolve", "reject", "log", "error", "warn", "info", "debug",
  "push", "pop", "shift", "slice", "splice", "map", "filter", "reduce", "forEach", "find", "some", "every",
  "includes", "indexOf", "join", "split", "replace", "trim", "toString", "toLowerCase", "toUpperCase",
  "keys", "values", "entries", "assign", "from", "isArray", "parse", "stringify", "get", "set", "has",
  "delete", "add", "clear", "json", "send", "status", "next", "use", "test", "match", "exec", "sort",
  "concat", "String", "Number", "Boolean", "Date", "Error", "Promise", "Map", "Set", "Array", "Object",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval", "fetch", "now", "max", "min", "round",
  "floor", "ceil", "abs", "random", "toFixed", "padStart", "startsWith", "endsWith", "all", "allSettled",
]);
const CALL = /(?:\b(self|this)\.|\.|\b)([A-Za-z_$][\w$]*)\s*\(/g;

// Names a chunk calls. `own` is true for a call on self / this: that is the code's own method
// whatever it is named ("self.send(...)"), so common names are kept and looked up in the
// same file only.
const calledNames = (content: string): { name: string; own: boolean }[] => {
  const names = new Map<string, boolean>();
  for (const match of content.matchAll(CALL)) {
    const own = Boolean(match[1]);
    const name = match[2]!;
    if (name.length < 3 || (!own && COMMON_CALLS.has(name))) continue;
    // One generic use ("items.send(") makes the name generic for this chunk.
    names.set(name, (names.get(name) ?? true) && own && COMMON_CALLS.has(name));
  }
  return [...names].map(([name, own]) => ({ name, own }));
};

const symbolIndexCache = new Map<string, { index: Map<string, ChunkRecord[]>; corpusLength: number; expiresAt: number }>();

// name -> chunks that declare it. A declaration stored as several parts counts once, as its
// first part (the one with the signature); the rest of it is attached when it is selected.
const getSymbolIndex = (key: string, corpus: ChunkRecord[]): Map<string, ChunkRecord[]> => {
  const now = Date.now();
  const cached = symbolIndexCache.get(key);
  if (cached && cached.expiresAt > now && cached.corpusLength === corpus.length) return cached.index;
  const index = new Map<string, ChunkRecord[]>();
  const partIndex = getPartIndex(key, corpus);
  for (const chunk of corpus) {
    if (isDocChunk(chunk)) continue;
    if ((partIndex.get(chunk.id)?.index ?? 0) > 0) continue;
    for (const symbol of chunk.symbols) {
      const list = index.get(symbol) ?? [];
      list.push(chunk);
      index.set(symbol, list);
    }
  }
  symbolIndexCache.set(key, { index, corpusLength: corpus.length, expiresAt: now + BM25_CACHE_TTL_MS });
  return index;
};

/* =======================================================
   ROUTE PATHS (cross-stack references)
======================================================= */

// A frontend `fetch("POST", "/auth/login", ...)` and a backend `router.route("/auth/login")`
// call the same function by two different names, so symbol-name reference-following (above)
// never connects them. They do share one thing literally: the route path string. This indexes
// that string the same way getSymbolIndex indexes symbol names, so a chunk that calls or
// registers "/auth/login" pulls in every other chunk that mentions the same path.
const ROUTE_PATH = /(['"`])(\/(?:[A-Za-z0-9_-]+|:[A-Za-z0-9_-]+)(?:\/(?:[A-Za-z0-9_-]+|:[A-Za-z0-9_-]+))*)\1/g;

const normalizeRoutePath = (path: string): string =>
  path
    .toLowerCase()
    .replace(/\/:[a-z0-9_-]+/g, "/:param") // "/repositories/:owner/:repo" and "/repositories/:id/:x" group together
    .replace(/\/+$/, "");

const routePathsIn = (content: string): string[] => {
  const paths = new Set<string>();
  for (const match of content.matchAll(ROUTE_PATH)) {
    const raw = match[2]!;
    // A single "/" or "/word" with no further structure is too generic (could be anything);
    // real route paths in this codebase are at least two segments or carry a param.
    if (raw.split("/").filter(Boolean).length < 1 || raw.length < 4) continue;
    paths.add(normalizeRoutePath(raw));
  }
  return [...paths];
};

const routeIndexCache = new Map<string, { index: Map<string, ChunkRecord[]>; corpusLength: number; expiresAt: number }>();

// normalised route path -> chunks that mention it (registering it or calling it).
const getRouteIndex = (key: string, corpus: ChunkRecord[]): Map<string, ChunkRecord[]> => {
  const now = Date.now();
  const cached = routeIndexCache.get(key);
  if (cached && cached.expiresAt > now && cached.corpusLength === corpus.length) return cached.index;
  const index = new Map<string, ChunkRecord[]>();
  for (const chunk of corpus) {
    if (isDocChunk(chunk)) continue;
    for (const path of routePathsIn(chunk.content)) {
      const list = index.get(path) ?? [];
      list.push(chunk);
      index.set(path, list);
    }
  }
  routeIndexCache.set(key, { index, corpusLength: corpus.length, expiresAt: now + BM25_CACHE_TTL_MS });
  return index;
};

/* =======================================================
   PARTS OF ONE DECLARATION
======================================================= */

// A declaration too large for one chunk is indexed as consecutive parts (part 1 of 3, ...).
// Each part is embedded and ranked on its own, which keeps matching precise, but the answer
// needs the declaration, not a fragment of it: this maps every part to its siblings.
//
// A class is split the same way, and its parts follow its members: a long method is several
// consecutive parts that all carry the method's name. The unit put back together is therefore
// the run of consecutive parts that share a symbol (one method, one function, one document
// section), not the whole class.
const continuesDeclaration = (previous: ChunkRecord, chunk: ChunkRecord): boolean =>
  (previous.symbols.length === 0 && chunk.symbols.length === 0) ||
  chunk.symbols.some((symbol) => previous.symbols.includes(symbol));
type PartGroup = { key: string; members: ChunkRecord[] };
type PartPosition = { group: PartGroup; index: number };

const partIndexCache = new Map<string, { index: Map<string, PartPosition>; corpusLength: number; expiresAt: number }>();

const getPartIndex = (key: string, corpus: ChunkRecord[]): Map<string, PartPosition> => {
  const now = Date.now();
  const cached = partIndexCache.get(key);
  if (cached && cached.expiresAt > now && cached.corpusLength === corpus.length) return cached.index;
  const index = new Map<string, PartPosition>();
  const byPath = new Map<string, ChunkRecord[]>();
  for (const chunk of corpus) {
    if (!chunk.parts || chunk.parts < 2) continue;
    const list = byPath.get(chunk.path) ?? [];
    list.push(chunk);
    byPath.set(chunk.path, list);
  }
  for (const [path, chunks] of byPath) {
    chunks.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
    let group: PartGroup | null = null;
    for (const chunk of chunks) {
      const previous = group?.members.at(-1);
      if (
        !group ||
        !previous ||
        chunk.part !== (previous.part ?? 0) + 1 ||
        chunk.parts !== previous.parts ||
        !continuesDeclaration(previous, chunk)
      ) {
        group = { key: `${path}#${chunk.startLine}`, members: [] };
      }
      index.set(chunk.id, { group, index: group.members.length });
      group.members.push(chunk);
    }
  }
  partIndexCache.set(key, { index, corpusLength: corpus.length, expiresAt: now + BM25_CACHE_TTL_MS });
  return index;
};

const partsChars = (group: PartGroup, lo: number, hi: number): number => {
  let total = 0;
  for (let i = lo; i <= hi; i += 1) total += group.members[i]!.content.length + 1;
  return total;
};

// Consecutive parts back into one text: blank lines between parts are restored and lines a
// part repeats from the one before it (chunk overlap) are dropped, so line numbers stay exact.
const joinParts = (parts: ChunkRecord[]): string => {
  let text = parts[0]?.content ?? "";
  let end = parts[0]?.endLine ?? 0;
  for (const part of parts.slice(1)) {
    const lines = part.content.split("\n");
    const repeated = Math.max(0, end - part.startLine + 1);
    if (repeated < lines.length) {
      text += "\n".repeat(Math.max(0, part.startLine - end - 1) + 1) + lines.slice(repeated).join("\n");
    }
    end = Math.max(end, part.endLine);
  }
  return text;
};

/* =======================================================
   RETRIEVAL
======================================================= */

export const retrieveTopChunks = async (
  store: RetrievalStore,
  query: string,
  embedQueries: (texts: string[]) => Promise<number[][]>,
  overrides: Partial<RetrieveOptions> = {},
): Promise<RetrievalResult> => {
  const startedAt = Date.now();
  const analysis = analyzeQuery(query);
  // Multi-step or cross-boundary questions (frontend/backend, producer/worker): more chunks, a
  // looser per-file cap and deeper candidate pools, since each piece of evidence ranks lower
  // against the whole question than a single-file answer would.
  const isWorkflow = analysis.subQueries.length >= 2 || analysis.crossBoundary;
  const workflowLimits =
    isWorkflow
      ? {
          topK: retrievalConfig.workflowTopK,
          maxPerFile: retrievalConfig.workflowMaxPerFile,
          vectorCandidates: retrievalConfig.workflowCandidates,
          keywordCandidates: retrievalConfig.workflowCandidates,
        }
      : {};
  const options = { ...defaultRetrieveOptions(), ...workflowLimits, ...overrides };
  const useVector = options.mode !== "keyword";
  const useKeyword = options.mode !== "vector";

  // Query vectors: the question itself, optionally plus its identifier-focused rewrite.
  const embedStartedAt = Date.now();
  const variants = [...new Set([analysis.query, ...analysis.expandedQueries.slice(1)])].slice(
    0,
    Math.max(1, options.queryVariants),
  );
  // Multi-part questions also get one search per step (see analyzeQuery's subQueries).
  const subQueries = analysis.subQueries;
  let queryVectors: number[][] = [];
  let subVectors: number[][] = [];
  let vectorError: string | null = null;
  try {
    // Embedded in every mode: cosine also scores keyword-only candidates and feeds the live metrics.
    const embedded = await embedQueries([...variants, ...subQueries]);
    queryVectors = embedded.slice(0, variants.length);
    subVectors = embedded.slice(variants.length);
  } catch (error) {
    vectorError = error instanceof Error ? error.message : "Embedding the query failed.";
  }
  const embedMs = Date.now() - embedStartedAt;

  // 1a. Vector candidates.
  const vectorStartedAt = Date.now();
  const vectorHits = new Map<string, ChunkRecord>();
  if (useVector && queryVectors.length > 0) {
    try {
      for (const vector of [...queryVectors, ...subVectors]) {
        for (const hit of await store.vectorSearch(vector, options.vectorCandidates)) {
          if (!vectorHits.has(hit.id)) vectorHits.set(hit.id, hit);
        }
      }
    } catch (error) {
      // A collection embedded with another model (dimension mismatch) or an unreachable
      // vector store should not take down keyword search.
      vectorError = error instanceof Error ? error.message : "Vector search failed.";
    }
  }
  const vectorMs = Date.now() - vectorStartedAt;

  // 1b. Keyword candidates.
  const keywordStartedAt = Date.now();
  const corpus = useKeyword ? await store.corpus(retrievalConfig.bm25CorpusLimit) : [];
  const keywordHits = useKeyword ? keywordSearch(store.key, corpus, analysis, options.keywordCandidates) : [];
  const subKeywordHits = useKeyword
    ? subQueries.map((subQuery) => keywordSearch(store.key, corpus, analyzeQuery(subQuery), options.keywordCandidates))
    : [];
  // 1c. Exact names: chunks declaring "refreshToken", or in the file named after "AuthService".
  const exactHits = useKeyword && options.exactMatch ? exactNameMatches(corpus, analysis, retrievalConfig.exactMatchLimit) : [];
  const exactIds = new Set(exactHits.map((chunk) => chunk.id));
  const keywordMs = Date.now() - keywordStartedAt;

  const candidates = new Map<string, ChunkRecord>();
  for (const hit of vectorHits.values()) candidates.set(hit.id, hit);
  for (const chunk of [...keywordHits.map((hit) => hit.chunk), ...subKeywordHits.flat().map((hit) => hit.chunk), ...exactHits]) {
    if (!candidates.has(chunk.id)) candidates.set(chunk.id, chunk);
  }

  // 2. Exact cosine for every candidate, against the question and against each step.
  const cosine = new Map<string, number>();
  const subCosine = subQueries.map(() => new Map<string, number>());
  if (queryVectors.length > 0 && candidates.size > 0) {
    const vectors = await store.embeddings([...candidates.keys()]).catch(() => new Map<string, number[]>());
    for (const id of candidates.keys()) {
      const vector = vectors.get(id);
      if (vector) {
        // The question's own vector counts fully; a rewrite may only add a little recall.
        const scores = queryVectors.map((query, i) => dot(query, vector) * (i === 0 ? 1 : 0.95));
        subVectors.forEach((subVector, i) => subCosine[i]!.set(id, dot(subVector, vector)));
        // A chunk that answers one step well is relevant even if it matches the whole question less.
        const bestStep = Math.max(-1, ...subVectors.map((subVector) => dot(subVector, vector) * 0.95));
        cosine.set(id, Math.max(...scores, bestStep));
      } else {
        const hit = vectorHits.get(id);
        if (hit) cosine.set(id, hit.score);
      }
    }
  }

  // 3. Fusion.
  const ids = [...candidates.keys()];
  // Keyword scores normalised per search (question, then each step), best one kept.
  const normalisedHits = (hits: { chunk: ChunkRecord; score: number }[]) => {
    const max = Math.max(0, ...hits.map(({ score }) => score));
    return new Map(hits.map(({ chunk, score }) => [chunk.id, max > 0 ? score / max : 0]));
  };
  const keywordById = normalisedHits(keywordHits);
  const subKeyword = subKeywordHits.map(normalisedHits);
  const keywordScore = (id: string) =>
    Math.max(keywordById.get(id) ?? 0, ...subKeyword.map((scores) => (scores.get(id) ?? 0) * 0.95));
  const bm25ById = new Map(ids.filter((id) => keywordScore(id) > 0).map((id) => [id, keywordScore(id)]));
  const maxBm25 = Math.max(0, ...bm25ById.values());
  const cosValues = ids.map((id) => cosine.get(id) ?? 0);
  const normCos = minMax(cosValues);

  const vectorRank = new Map(
    [...ids].sort((a, b) => (cosine.get(b) ?? -1) - (cosine.get(a) ?? -1)).map((id, rank) => [id, rank]),
  );
  const keywordRank = new Map(keywordHits.map(({ chunk }, rank) => [chunk.id, rank]));

  const scored: RetrievedChunk[] = ids.map((id) => {
    const chunk = candidates.get(id)!;
    const cos = cosine.get(id) ?? 0;
    const kw = maxBm25 > 0 ? (bm25ById.get(id) ?? 0) / maxBm25 : 0;

    let fusion: number;
    if (options.mode === "vector") fusion = normCos(cos);
    else if (options.mode === "keyword") fusion = kw;
    else if (options.fusion === "rrf") {
      fusion =
        (vectorRank.has(id) ? 1 / (RRF_K + vectorRank.get(id)! + 1) : 0) +
        (keywordRank.has(id) ? 1 / (RRF_K + keywordRank.get(id)! + 1) : 0);
    } else {
      fusion = options.alpha * normCos(cos) + (1 - options.alpha) * kw;
    }

    const sources: RetrievalSource[] = [];
    if (vectorHits.has(id)) sources.push("semantic");
    if (bm25ById.has(id)) sources.push("keyword");
    if (exactIds.has(id)) sources.push("symbol");

    return { ...chunk, score: cos, sources, semanticScore: cos, keywordScore: kw, fusionScore: fusion, rerankScore: 0 };
  });

  const fusedTop = options.debug
    ? [...scored].sort((a, b) => b.fusionScore - a.fusionScore).slice(0, retrievalConfig.debugListSize).map((chunk) => row(chunk, chunk.fusionScore))
    : [];

  // 4. Boosts and penalties.
  const maxFusion = Math.max(0, ...scored.map((chunk) => chunk.fusionScore));
  const identifiers = new Set(analysis.identifiers.map(normalizeName).filter((name) => name.length >= 4));
  const priorities = INTENT_CHUNK_PRIORITY[analysis.intent];
  for (const chunk of scored) {
    const base = maxFusion > 0 ? chunk.fusionScore / maxFusion : 0;
    const symbolMatch = chunk.symbols.some((symbol) => identifiers.has(normalizeName(symbol))) ? 1 : 0;
    const pathMatch =
      analysis.fileHints.some((hint) => chunk.path.toLowerCase().includes(hint.toLowerCase())) ||
      identifiers.has(fileStem(chunk.path))
        ? 1
        : 0;
    const priority = priorities.indexOf(chunk.chunkType ?? "other");
    const intentBoost = priority === -1 ? 0 : 1 - priority / priorities.length;
    const raw =
      base +
      retrievalConfig.symbolBoost * symbolMatch +
      retrievalConfig.pathBoost * pathMatch +
      retrievalConfig.intentBoost * intentBoost;
    chunk.rerankScore = Number((raw * lowSignalMultiplier(chunk, analysis)).toFixed(6));
  }

  scored.sort((a, b) => b.rerankScore - a.rerankScore);

  // 4b. References: for flow / dependency questions, the functions the best chunks call are
  //     looked up by name and scored as a share of the caller's score. A name declared in more
  //     than a few chunks is too generic to follow.
  const referenceAdded: RetrievalDebug["referenceAdded"] = [];
  if (useKeyword && options.followReferences && analysis.wantsReferences && retrievalConfig.referenceSeeds > 0) {
    const symbolIndex = getSymbolIndex(store.key, corpus);
    const routeIndex = analysis.crossBoundary ? getRouteIndex(store.key, corpus) : null;
    const byId = new Map(scored.map((chunk) => [chunk.id, chunk]));
    const links: { seed: RetrievedChunk; definition: ChunkRecord; name: string }[] = [];
    for (const seed of scored.slice(0, retrievalConfig.referenceSeeds)) {
      for (const { name, own } of calledNames(seed.content)) {
        if (seed.symbols.includes(name)) continue;
        const definitions = (symbolIndex.get(name) ?? []).filter((definition) => !own || definition.path === seed.path);
        if (definitions.length === 0 || definitions.length > retrievalConfig.referenceMaxDefinitions) continue;
        for (const definition of definitions) if (definition.id !== seed.id) links.push({ seed, definition, name });
      }
      // Cross-stack questions: a chunk that mentions a route path ("/auth/login") pulls in
      // every other chunk mentioning the same path (the route registration on one side, the
      // fetch/axios call on the other) — the one link symbol-name matching cannot make.
      if (routeIndex) {
        for (const path of routePathsIn(seed.content)) {
          const definitions = routeIndex.get(path) ?? [];
          if (definitions.length === 0 || definitions.length > retrievalConfig.routeMaxDefinitions) continue;
          for (const definition of definitions) if (definition.id !== seed.id) links.push({ seed, definition, name: path });
        }
      }
    }

    const unseen = [...new Set(links.map(({ definition }) => definition.id).filter((id) => !byId.has(id)))];
    const vectors =
      queryVectors[0] && unseen.length > 0
        ? await store.embeddings(unseen).catch(() => new Map<string, number[]>())
        : new Map<string, number[]>();
    const ownCosine = (id: string): number => {
      const vector = vectors.get(id);
      return byId.get(id)?.semanticScore ?? (vector && queryVectors[0] ? dot(queryVectors[0], vector) : 0);
    };
    // A called function gets a share of its caller's score, scaled by how well it matches the
    // question itself. Without that, every helper a top chunk happens to call (logging,
    // readiness checks) ranked just below it and pushed real evidence out of the top K.
    const weight = retrievalConfig.referenceSimilarityWeight;
    const fresh = new Map<string, { chunk: ChunkRecord; score: number; cos: number; via: string; name: string }>();
    for (const { seed, definition, name } of links) {
      const cos = ownCosine(definition.id);
      const similarity = Math.min(1, Math.max(0, normCos(cos)));
      const score =
        seed.rerankScore *
        retrievalConfig.referenceDecay *
        (1 - weight + weight * similarity) *
        lowSignalMultiplier(definition, analysis);
      const existing = byId.get(definition.id);
      if (existing) {
        if (!existing.sources.includes("reference")) existing.sources.push("reference");
        if (score > existing.rerankScore) existing.rerankScore = Number(score.toFixed(6));
      } else if (score > (fresh.get(definition.id)?.score ?? 0)) {
        fresh.set(definition.id, { chunk: definition, score, cos, via: label(seed), name });
      }
    }
    for (const { chunk, score, cos, via, name } of fresh.values()) {
      scored.push({
        ...chunk,
        score: cos,
        sources: ["reference"],
        semanticScore: cos,
        keywordScore: 0,
        fusionScore: 0,
        rerankScore: Number(score.toFixed(6)),
      });
      referenceAdded.push({ ...row(chunk, score), via, name });
    }
    scored.sort((a, b) => b.rerankScore - a.rerankScore);
  }

  // 4c. Cross-encoder rerank: the best candidates are read together with the question by a small
  //     model, and its verdict is blended with the rule-based score. Off unless enabled.
  let rerankMs = 0;
  if (options.rerank && scored.length > 1 && retrievalConfig.rerankTopN > 0) {
    const rerankStartedAt = Date.now();
    try {
      const head = scored.slice(0, retrievalConfig.rerankTopN);
      const logits = await rerankScores(
        analysis.query,
        head.map((chunk) => `${chunk.path}
${chunk.content.slice(0, retrievalConfig.rerankChunkChars)}`),
      );
      const lo = Math.min(...logits);
      const hi = Math.max(...logits);
      const norm = (value: number) => (hi - lo > 1e-9 ? (value - lo) / (hi - lo) : 0.5);
      const top = scored[0]!.rerankScore || 1;
      const w = retrievalConfig.rerankWeight;
      head.forEach((chunk, i) => {
        chunk.rerankScore = Number(((1 - w) * (chunk.rerankScore / top) + w * norm(logits[i]!) * lowSignalMultiplier(chunk, analysis)).toFixed(6));
      });
      // Candidates the cross-encoder did not see keep their old order, below its picks.
      for (const chunk of scored.slice(head.length)) chunk.rerankScore = Number(((1 - w) * (chunk.rerankScore / top)).toFixed(6));
      scored.sort((a, b) => b.rerankScore - a.rerankScore);
    } catch (error) {
      console.warn("Rerank skipped:", error instanceof Error ? error.message : error);
    }
    rerankMs = Date.now() - rerankStartedAt;
  }

  // 5. Top K, diverse across files.
  const best = scored[0]?.rerankScore ?? 0;
  const selected: RetrievedChunk[] = [];
  const perFile = new Map<string, number>();
  const cappedOut = new Set<RetrievedChunk>();
  // Parts of a declaration that already has a selected part join that excerpt instead of
  // taking a result slot of their own (see step 5c).
  const partIndex = options.mergeParts && corpus.length > 0 ? getPartIndex(store.key, corpus) : null;
  const slots = new Map<string, { lead: RetrievedChunk; lo: number; hi: number; joined: RetrievedChunk[] }>();
  const joined = new Set<RetrievedChunk>();
  const take = (chunk: RetrievedChunk): boolean => {
    if (selected.includes(chunk) || joined.has(chunk)) return false;
    const position = partIndex?.get(chunk.id);
    const slot = position ? slots.get(position.group.key) : undefined;
    if (position && slot) {
      const lo = Math.min(slot.lo, position.index);
      const hi = Math.max(slot.hi, position.index);
      if (partsChars(position.group, lo, hi) <= retrievalConfig.mergedChunkMaxChars) {
        slot.lo = lo;
        slot.hi = hi;
        slot.joined.push(chunk);
        joined.add(chunk);
        return true;
      }
    }
    const count = perFile.get(chunk.path) ?? 0;
    if (selected.length >= options.topK) return false;
    if (count >= options.maxPerFile) {
      cappedOut.add(chunk);
      return false;
    }
    selected.push(chunk);
    perFile.set(chunk.path, count + 1);
    if (position && !slot) slots.set(position.group.key, { lead: chunk, lo: position.index, hi: position.index, joined: [] });
    return true;
  };

  // 5a. Every step of a multi-part question gets its best few chunks first, so one strong step
  //     (often the one the docs talk about most) can't crowd out the others. A single
  //     guaranteed chunk per step was too thin for steps whose evidence itself spans more than
  //     one chunk/file (e.g. "backend token generation" needs both the route and the service).
  subQueries.forEach((_, i) => {
    const stepCosine = subCosine[i]!;
    const normStep = minMax(ids.map((id) => stepCosine.get(id) ?? 0));
    const stepScore = (chunk: RetrievedChunk) =>
      (options.alpha * normStep(stepCosine.get(chunk.id) ?? 0) + (1 - options.alpha) * (subKeyword[i]?.get(chunk.id) ?? 0)) *
      lowSignalMultiplier(chunk, analysis);
    const ranked = [...scored].sort((a, b) => stepScore(b) - stepScore(a));
    let takenForStep = 0;
    for (const chunk of ranked) {
      if (takenForStep >= retrievalConfig.stepGuaranteedChunks) break;
      if (take(chunk)) takenForStep += 1;
    }
  });

  // 5b. The rest by overall score.
  for (const chunk of scored) {
    if (selected.length >= options.topK) break;
    if (best > 0 && chunk.rerankScore < best * options.minRelativeScore) break;
    take(chunk);
  }

  // 5c. One excerpt per declaration: the selected parts and the parts between them, or the
  //     whole declaration when it fits the size limit.
  for (const slot of slots.values()) {
    const { group } = partIndex!.get(slot.lead.id)!;
    let { lo, hi } = slot;
    if (partsChars(group, 0, group.members.length - 1) <= retrievalConfig.mergedChunkMaxChars) {
      lo = 0;
      hi = group.members.length - 1;
    }
    if (lo === hi) continue;
    const members = group.members.slice(lo, hi + 1);
    const found = [slot.lead, ...slot.joined];
    const first = members[0]!;
    const last = members.at(-1)!;
    const merged: RetrievedChunk = {
      ...slot.lead,
      id: `${first.path}:${first.startLine}-${last.endLine}:parts`,
      startLine: first.startLine,
      endLine: last.endLine,
      content: joinParts(members),
      symbols: [...new Set(members.flatMap((member) => member.symbols))],
      sources: [...new Set(found.flatMap((chunk) => chunk.sources))],
      score: Math.max(...found.map((chunk) => chunk.score)),
      semanticScore: Math.max(...found.map((chunk) => chunk.semanticScore)),
      keywordScore: Math.max(...found.map((chunk) => chunk.keywordScore)),
      rerankScore: Math.max(...found.map((chunk) => chunk.rerankScore)),
    };
    delete merged.part;
    delete merged.parts;
    selected[selected.indexOf(slot.lead)] = merged;
  }
  selected.sort((a, b) => b.rerankScore - a.rerankScore);

  let debug: RetrievalDebug | undefined;
  if (options.debug) {
    const n = retrievalConfig.debugListSize;
    const lastScore = selected.at(-1)?.rerankScore ?? 0;
    debug = {
      vectorTop: [...vectorHits.values()]
        .map((chunk) => ({ chunk, cos: cosine.get(chunk.id) ?? chunk.score }))
        .sort((a, b) => b.cos - a.cos)
        .slice(0, n)
        .map(({ chunk, cos }) => row(chunk, cos)),
      keywordTop: keywordHits.slice(0, n).map(({ chunk, score }) => row(chunk, score)),
      exactHits: exactHits.map((chunk) => row(chunk, 1)),
      fusedTop,
      rerankedTop: scored.slice(0, n).map((chunk) => row(chunk, chunk.rerankScore)),
      referenceAdded,
      droppedByFileCap: [...cappedOut]
        .filter((chunk) => !selected.includes(chunk) && chunk.rerankScore >= lastScore)
        .map((chunk) => row(chunk, chunk.rerankScore)),
    };
    if (retrievalConfig.debug) console.log("[retrieval]", query, JSON.stringify(debug, null, 2));
  }

  return {
    chunks: selected,
    analysis,
    queryEmbedding: queryVectors[0] ?? [],
    trace: {
      mode: options.mode,
      fusion: options.fusion,
      intent: analysis.intent,
      vectorCandidates: vectorHits.size,
      keywordCandidates: keywordHits.length,
      exactCandidates: exactHits.length,
      referenceCandidates: referenceAdded.length,
      candidates: candidates.size + referenceAdded.length,
      returned: selected.length,
      topK: options.topK,
      maxPerFile: options.maxPerFile,
      vectorError,
      timingsMs: { embed: embedMs, vector: vectorMs, keyword: keywordMs, rerank: rerankMs, total: Date.now() - startedAt },
      ...(debug ? { debug } : {}),
    },
  };
};

/* =======================================================
   CONTEXT BUILDER
======================================================= */

export type ContextEntry = {
  index: number;
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  chunkType: string | null;
  symbols: string[];
};

export type BuiltContext = {
  text: string;
  entries: ContextEntry[];
  truncated: boolean;
  // Chunks left out because the character budget ran out ("path:start-end").
  dropped: string[];
};

export const buildContext = (
  chunks: RetrievedChunk[],
  maxChars = retrievalConfig.contextMaxChars,
): BuiltContext => {
  const blocks: string[] = [];
  const entries: ContextEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let truncated = false;
  const dropped: string[] = [];

  for (const chunk of chunks) {
    if (seen.has(chunk.id)) continue;
    seen.add(chunk.id);
    if (truncated) {
      dropped.push(label(chunk));
      continue;
    }

    const index = entries.length + 1;
    const header =
      `[${index}] File: ${chunk.path}\n` +
      `Lines: ${chunk.startLine}-${chunk.endLine}\n` +
      `Type: ${chunk.chunkType ?? "other"}` +
      (chunk.symbols.length > 0 ? `\nSymbols: ${chunk.symbols.join(", ")}` : "") +
      (chunk.parentSymbol ? `\nParent: ${chunk.parentSymbol}` : "") +
      "\nCode:\n";

    const limit = Math.max(retrievalConfig.contextChunkMaxChars, retrievalConfig.mergedChunkMaxChars);
    const body = chunk.content.length > limit ? `${chunk.content.slice(0, limit)}\n… (truncated)` : chunk.content;
    const block = `${header}${body}`;

    if (total + block.length > maxChars && entries.length > 0) {
      truncated = true;
      dropped.push(label(chunk));
      continue;
    }

    blocks.push(block);
    entries.push({
      index,
      id: chunk.id,
      path: chunk.path,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      chunkType: chunk.chunkType,
      symbols: chunk.symbols,
    });
    total += block.length;
  }

  if (dropped.length > 0) console.warn(`[context] budget of ${maxChars} chars dropped ${dropped.length} chunk(s): ${dropped.join(", ")}`);
  return { text: blocks.join("\n\n---\n\n"), entries, truncated, dropped };
};
