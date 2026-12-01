const envNumber = (name: string, fallback: number, min: number, max: number): number => {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || process.env[name] === undefined || process.env[name] === "") return fallback;
  return Math.min(max, Math.max(min, raw));
};

// Tuning knobs for hybrid retrieval. Every value can be overridden from backend/.env.
// The defaults were chosen with the offline evaluation in eval/ (see eval/results/).
export const retrievalConfig = {
  // How many chunks are returned and sent to the LLM.
  finalTopK: envNumber("RETRIEVAL_FINAL_TOP_K", 10, 1, 20),

  // Candidate pools for the two searches.
  vectorCandidates: envNumber("RETRIEVAL_VECTOR_CANDIDATES", 60, 5, 200),
  keywordCandidates: envNumber("RETRIEVAL_KEYWORD_CANDIDATES", 60, 5, 200),
  bm25CorpusLimit: envNumber("RETRIEVAL_BM25_CORPUS_LIMIT", 5_000, 100, 50_000),

  // Hybrid score = alpha * normalised cosine + (1 - alpha) * normalised BM25.
  hybridAlpha: envNumber("RETRIEVAL_HYBRID_ALPHA", 0.6, 0, 1),
  // How many query vectors: the question, plus identifier-focused rewrites.
  queryVariants: envNumber("RETRIEVAL_QUERY_VARIANTS", 3, 1, 4),
  // Weight of synonym / related-name expansions in BM25 (the user's own words weigh 1).
  synonymWeight: envNumber("RETRIEVAL_SYNONYM_WEIGHT", 0.3, 0, 1),

  // Boosts added to the normalised hybrid score.
  symbolBoost: envNumber("RETRIEVAL_SYMBOL_BOOST", 0.15, 0, 1),
  pathBoost: envNumber("RETRIEVAL_PATH_BOOST", 0.1, 0, 1),
  intentBoost: envNumber("RETRIEVAL_INTENT_BOOST", 0.03, 0, 1),

  // Final selection.
  maxPerFile: envNumber("RETRIEVAL_MAX_PER_FILE", 4, 1, 20),
  // Multi-step / cross-file questions ("from login to refresh and logout", "frontend to
  // backend") need evidence spread across several files, so they get more chunks, a looser
  // per-file cap and a deeper candidate pool (each piece of evidence ranks lower overall
  // against the whole question than it would against its own step).
  workflowTopK: envNumber("RETRIEVAL_WORKFLOW_TOP_K", 20, 1, 20),
  workflowMaxPerFile: envNumber("RETRIEVAL_WORKFLOW_MAX_PER_FILE", 10, 1, 20),
  workflowCandidates: envNumber("RETRIEVAL_WORKFLOW_CANDIDATES", 160, 5, 200),
  // Guaranteed chunks per decomposed step before the rest are filled by overall score, so one
  // strong step can't crowd out the others.
  stepGuaranteedChunks: envNumber("RETRIEVAL_STEP_GUARANTEED_CHUNKS", 2, 1, 10),

  // Exact name lookup: chunks that declare a symbol named in the question ("AuthService",
  // "refreshToken"), or live in a file named after it ("NotificationProcessor" ->
  // notification.processor.ts), always become candidates.
  exactMatchLimit: envNumber("RETRIEVAL_EXACT_MATCH_LIMIT", 16, 0, 50),

  // Second pass for flow / dependency questions: functions called by the best chunks are
  // looked up by name and added, scored as a share of the caller's score.
  referenceSeeds: envNumber("RETRIEVAL_REFERENCE_SEEDS", 10, 0, 20),
  referenceDecay: envNumber("RETRIEVAL_REFERENCE_DECAY", 0.95, 0, 1),
  // How much of that share depends on the called function's own similarity to the question
  // (0 = none: every callee gets the full share; 1 = a callee unrelated to the question gets nothing).
  referenceSimilarityWeight: envNumber("RETRIEVAL_REFERENCE_SIMILARITY_WEIGHT", 0.5, 0, 1),
  // A name declared in more chunks than this is too generic to follow (e.g. "get", "create").
  referenceMaxDefinitions: envNumber("RETRIEVAL_REFERENCE_MAX_DEFINITIONS", 4, 1, 20),
  // Same idea for route-path references (frontend call <-> backend route registration sharing
  // a literal path like "/auth/login"): a path reused by more files than this is too generic
  // (a shared base path) to mean "these files talk to each other".
  routeMaxDefinitions: envNumber("RETRIEVAL_ROUTE_MAX_DEFINITIONS", 6, 1, 30),

  // Log each retriever's candidates, the fused ranking and per-file-cap drops (RETRIEVAL_DEBUG=1).
  debug: process.env.RETRIEVAL_DEBUG === "1",
  debugListSize: envNumber("RETRIEVAL_DEBUG_LIST_SIZE", 80, 5, 200),
  // Drop chunks scoring below this share of the best chunk's score.
  minRelativeScore: envNumber("RETRIEVAL_MIN_RELATIVE_SCORE", 0.6, 0, 1),

  // Cross-encoder rerank of the best candidates (services/reranker.service.ts).
  rerankEnabled: process.env.RERANK_ENABLED === "1",
  rerankTopN: envNumber("RERANK_TOP_N", 20, 0, 100),
  // Share of the final score that comes from the cross-encoder (the rest is the rule-based score).
  rerankWeight: envNumber("RERANK_WEIGHT", 0.5, 0, 1),
  rerankChunkChars: envNumber("RERANK_CHUNK_CHARS", 1200, 200, 4000),

  // BM25 parameters.
  bm25K1: envNumber("RETRIEVAL_BM25_K1", 1.2, 0.1, 5),
  bm25B: envNumber("RETRIEVAL_BM25_B", 0.75, 0, 1),

  // Multipliers for low-signal files (lockfiles, configs, fixtures, tests).
  genericPenalty: envNumber("RETRIEVAL_GENERIC_PENALTY", 0.35, 0, 1),
  testPenalty: envNumber("RETRIEVAL_TEST_PENALTY", 0.5, 0, 1),
  // Multiplier for documentation chunks (README, docs/) when the question is about code.
  // Prose describes code in the question's own words, so without this it outranks the code.
  docPenalty: envNumber("RETRIEVAL_DOC_PENALTY", 0.5, 0, 1),

  // Parts of one split declaration (a long function, class or document section) that are
  // retrieved together are returned as one excerpt of at most this many characters, and a
  // declaration that fits entirely is returned whole. 0 turns merging off.
  mergedChunkMaxChars: envNumber("RETRIEVAL_MERGED_CHUNK_MAX_CHARS", 3_200, 0, 20_000),

  // Answer context: per-chunk and total character budgets.
  contextChunkMaxChars: envNumber("RETRIEVAL_CONTEXT_CHUNK_MAX_CHARS", 2_000, 200, 10_000),
  contextMaxChars: envNumber("RETRIEVAL_CONTEXT_MAX_CHARS", 16_000, 1_000, 100_000),

  // Answer generation. The answer model reasons before it writes, and reasoning tokens count
  // against this limit, so it must leave room for both.
  answerMaxTokens: envNumber("LLM_ANSWER_MAX_TOKENS", 8_192, 512, 65_536),
  workflowAnswerMaxTokens: envNumber("LLM_WORKFLOW_ANSWER_MAX_TOKENS", 12_288, 512, 65_536),
};
