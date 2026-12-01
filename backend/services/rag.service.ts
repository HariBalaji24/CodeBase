import { embedQueries } from "./embedding.service.ts";
import {
  generateAnswerFromContext,
  isLLMAvailable,
  judgeRagMetrics,
  type RagJudgeScores,
} from "./llm.service.ts";
import type { QueryAnalysis } from "./queryAnalysis.service.ts";
import { buildContext, retrieveTopChunks, type RetrievalTrace } from "./retrieval.service.ts";
import { validateCitations, type CitationReport } from "./citation.service.ts";
import { chromaRetrievalStore, type SearchHit } from "./vectorstore.service.ts";

export type RagSearchInput = {
  owner: string;
  repo: string;
  query: string;
  topK?: number | undefined;
};

export type RagMetrics = {
  // Null when there is no judge verdict (no LLM key, or the request failed).
  precision: number | null;
  recall: number | null;
  f1: number | null;
  mrr: number | null;
  // 1-based numbers of the context excerpts the judge found relevant.
  relevantExcerpts: number[] | null;
  contextPrecision: number | null;
  contextRecall: number | null;
  answerRelevance: number | null;
  faithfulness: number | null;
  groundedness: number | null;
  reasoning: string | null;
};

export type RagPipelineTrace = RetrievalTrace & {
  contextChunks: number;
  contextTruncated: boolean;
  contextDropped: string[];
  timingsMs: RetrievalTrace["timingsMs"] & { llm: number; pipeline: number };
};

export type RagSearchResult = {
  hits: SearchHit[];
  answer: string | null;
  metrics: RagMetrics;
  llmAvailable: boolean;
  llmError: string | null;
  queryAnalysis: QueryAnalysis;
  pipeline: RagPipelineTrace;
  citations: CitationReport;
};

const EMPTY_CITATIONS: CitationReport = {
  valid: false,
  citations: [],
  invalidCitations: [],
  usedIndices: [],
  uncited: true,
  checkable: 0,
  supported: 0,
  accuracy: null,
  unsupported: [],
};

/*
 * Per-answer retrieval metrics. There is no ground truth at query time, so relevance comes
 * from the judge's verdict on each excerpt:
 *   precision  share of the excerpts the judge found relevant
 *   mrr        1 / rank of the first relevant excerpt
 *   recall     the judge's estimate of how much of the needed information the excerpts cover
 *              (what was NOT retrieved is unknown here, so this cannot be counted)
 * Similarity scores are not used: measured against labelled questions they did not track
 * real relevance. eval/run.ts measures retrieval against ground truth.
 */
const liveRetrievalMetrics = (judged: RagJudgeScores) => {
  const precision = judged.contextPrecision;
  const recall = judged.contextRecall;
  const first = judged.relevantExcerpts[0];
  return {
    precision,
    recall,
    f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
    mrr: first ? 1 / first : 0,
  };
};

/*
 * RAG pipeline:
 *   hybrid retrieval (cosine + BM25 + exact names, then called functions for flow questions;
 *   top 8 chunks, 12 for multi-step questions)
 *     -> context (the same chunks, numbered for citations)
 *     -> LLM answer
 *     -> citation validation (index range, plus each claim's names / lines against the chunk)
 *     -> metrics (LLM-judged relevance of each excerpt + LLM-judged answer quality)
 */
export const answerRepositoryQuestion = async ({
  owner,
  repo,
  query,
  topK,
}: RagSearchInput): Promise<RagSearchResult> => {
  const startedAt = Date.now();
  const store = chromaRetrievalStore(owner, repo);
  const retrieval = await retrieveTopChunks(store, query, (texts) => embedQueries(texts), topK ? { topK } : {});
  const selected = retrieval.chunks;
  const context = buildContext(selected);

  let answer: string | null = null;
  let llmError: string | null = null;
  let citations = EMPTY_CITATIONS;
  let judged: RagJudgeScores | null = null;
  const llmStartedAt = Date.now();

  if (isLLMAvailable()) {
    try {
      const rawAnswer = await generateAnswerFromContext(query, context.text, context.entries.length, {
        multiStep: retrieval.analysis.subQueries.length >= 2 || retrieval.analysis.crossBoundary,
      });
      const validated = validateCitations(
        rawAnswer,
        context.entries,
        new Map(selected.map((chunk) => [chunk.id, chunk.content])),
      );
      answer = validated.answer;
      citations = validated.report;
      // Judged on exactly the excerpts the answer was written from, numbered the same way.
      const byId = new Map(selected.map((chunk) => [chunk.id, chunk]));
      const shown = context.entries.flatMap((entry) => byId.get(entry.id) ?? []);
      judged = await judgeRagMetrics(query, shown, answer);
    } catch (error) {
      llmError = error instanceof Error ? error.message : "The LLM request failed.";
    }
  }
  const llmMs = Date.now() - llmStartedAt;
  const live = judged ? liveRetrievalMetrics(judged) : null;

  const hits: SearchHit[] = selected.map((chunk) => ({
    id: chunk.id,
    path: chunk.path,
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    content: chunk.content,
    score: Number(chunk.rerankScore.toFixed(4)),
  }));

  return {
    hits,
    answer,
    metrics: {
      precision: live?.precision ?? null,
      recall: live?.recall ?? null,
      f1: live?.f1 ?? null,
      mrr: live?.mrr ?? null,
      relevantExcerpts: judged?.relevantExcerpts ?? null,
      contextPrecision: judged?.contextPrecision ?? null,
      contextRecall: judged?.contextRecall ?? null,
      answerRelevance: judged?.answerRelevance ?? null,
      faithfulness: judged?.faithfulness ?? null,
      groundedness: judged?.groundedness ?? null,
      reasoning: judged?.reasoning ?? null,
    },
    llmAvailable: isLLMAvailable(),
    llmError,
    queryAnalysis: retrieval.analysis,
    pipeline: {
      ...retrieval.trace,
      contextChunks: context.entries.length,
      contextTruncated: context.truncated,
      contextDropped: context.dropped,
      timingsMs: { ...retrieval.trace.timingsMs, llm: llmMs, pipeline: Date.now() - startedAt },
    },
    citations,
  };
};
