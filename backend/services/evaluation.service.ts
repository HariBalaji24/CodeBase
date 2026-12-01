import type { SearchHit } from "./vectorstore.service.ts";
import { chromaRetrievalStore } from "./vectorstore.service.ts";
import { embedQueries } from "./embedding.service.ts";
import { retrieveTopChunks, type RetrievalMode, type RetrieveOptions } from "./retrieval.service.ts";

/* =========================================================================
   GROUND TRUTH
========================================================================= */

// A relevant location: a file, optionally narrowed to the chunk containing `anchor`
// (a string from the answer code, e.g. "readBearer(req)"), so "found the right file"
// and "found the right code" can be told apart.
export type RelevantTarget = { path: string; anchor?: string };

export type GroundTruthItem = {
  query: string;
  relevant?: RelevantTarget[];
  // Older formats, still accepted:
  relevantPaths?: string[];
  relevantChunkIds?: string[];
  // Optional reference answer for text-overlap metrics.
  reference?: string;
};

export type RankedChunk = { id: string; path: string; content: string };

const targetsOf = (item: GroundTruthItem): RelevantTarget[] => {
  if (item.relevant?.length) return item.relevant;
  if (item.relevantPaths?.length) return item.relevantPaths.map((path) => ({ path }));
  return [];
};

/* =========================================================================
   RANKING METRICS (one query)
========================================================================= */

export type QueryScores = {
  precisionAtK: Record<number, number>;
  recallAtK: Record<number, number>;
  fileRecallAtK: Record<number, number>;
  f1AtK: Record<number, number>;
  hitRateAtK: Record<number, number>;
  ndcgAtK: Record<number, number>;
  mrr: number;
  averagePrecision: number;
  firstRelevantRank: number | null;
};

/*
 * Definitions (K = number of chunks considered, at most what was retrieved):
 *   precision@K   share of the top-K chunks that are relevant (what the LLM reads)
 *   recall@K      share of relevant targets covered by a relevant chunk in the top K
 *   fileRecall@K  share of relevant files with any chunk in the top K (ignores anchors)
 *   hitRate@K     1 if any relevant chunk is in the top K
 *   nDCG@K        binary gains; a chunk only gains when it covers a target not covered yet,
 *                 so repeating the same file is not rewarded
 *   MRR           1 / rank of the first relevant chunk
 *   AP            mean over targets of precision at the rank where each is first covered
 */
export function scoreRanking(ranked: RankedChunk[], item: GroundTruthItem, kValues: number[]): QueryScores {
  const targets = targetsOf(item);
  const chunkIds = [...new Set(item.relevantChunkIds ?? [])];
  const targetCount = targets.length || chunkIds.length || 1;

  // Which targets a chunk covers.
  const covers = (chunk: RankedChunk): number[] => {
    if (targets.length === 0) {
      const index = chunkIds.indexOf(chunk.id);
      return index === -1 ? [] : [index];
    }
    const hits: number[] = [];
    targets.forEach((target, index) => {
      if (chunk.path !== target.path) return;
      if (target.anchor && !chunk.content.includes(target.anchor)) return;
      hits.push(index);
    });
    return hits;
  };
  const relevant = ranked.map((chunk) => covers(chunk).length > 0);
  const relevantPaths = new Set(targets.map((target) => target.path));

  const at = (k: number) => {
    const top = ranked.slice(0, k);
    const covered = new Set<number>();
    top.forEach((chunk) => covers(chunk).forEach((index) => covered.add(index)));
    const files = new Set(top.filter((chunk) => relevantPaths.has(chunk.path)).map((chunk) => chunk.path));
    const precision = top.filter((_, index) => relevant[index]).length / k;
    const recall = covered.size / targetCount;
    const fileRecall = relevantPaths.size === 0 ? recall : files.size / relevantPaths.size;

    let dcg = 0;
    const credited = new Set<number>();
    top.forEach((chunk, index) => {
      const fresh = covers(chunk).filter((target) => !credited.has(target));
      if (fresh.length > 0) {
        fresh.forEach((target) => credited.add(target));
        dcg += 1 / Math.log2(index + 2);
      }
    });
    let idcg = 0;
    for (let i = 0; i < Math.min(targetCount, k); i += 1) idcg += 1 / Math.log2(i + 2);

    return {
      precision,
      recall,
      fileRecall,
      f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
      hit: covered.size > 0 ? 1 : 0,
      ndcg: idcg === 0 ? 0 : dcg / idcg,
    };
  };

  const firstIndex = relevant.findIndex(Boolean);
  let apSum = 0;
  const seen = new Set<number>();
  ranked.forEach((chunk, index) => {
    const fresh = covers(chunk).filter((target) => !seen.has(target));
    if (fresh.length === 0) return;
    fresh.forEach((target) => seen.add(target));
    apSum += seen.size / (index + 1);
  });

  const result: QueryScores = {
    precisionAtK: {},
    recallAtK: {},
    fileRecallAtK: {},
    f1AtK: {},
    hitRateAtK: {},
    ndcgAtK: {},
    mrr: firstIndex === -1 ? 0 : 1 / (firstIndex + 1),
    averagePrecision: apSum / targetCount,
    firstRelevantRank: firstIndex === -1 ? null : firstIndex + 1,
  };
  for (const k of kValues) {
    const scores = at(k);
    result.precisionAtK[k] = scores.precision;
    result.recallAtK[k] = scores.recall;
    result.fileRecallAtK[k] = scores.fileRecall;
    result.f1AtK[k] = scores.f1;
    result.hitRateAtK[k] = scores.hit;
    result.ndcgAtK[k] = scores.ndcg;
  }
  return result;
}

/* =========================================================================
   AGGREGATION
========================================================================= */

export type RetrievalMetrics = {
  precisionAtK: Record<number, number>;
  recallAtK: Record<number, number>;
  fileRecallAtK: Record<number, number>;
  f1AtK: Record<number, number>;
  hitRateAtK: Record<number, number>;
  ndcgAtK: Record<number, number>;
  mrr: number;
  map: number;
  meanPrecision: number;
  meanRecall: number;
  latencyMs: { p50: number; p95: number; mean: number };
  evaluatedQueries: number;
};

const average = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

const quantile = (values: number[], q: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
};

export const DEFAULT_K_VALUES = [1, 3, 5, 8];

export function validateKValues(kValues: number[]): number[] {
  const valid = [...new Set(kValues)].filter((k) => Number.isInteger(k) && k > 0).sort((a, b) => a - b);
  if (valid.length === 0) throw new Error("At least one positive integer K value is required.");
  return valid;
}

export function aggregateScores(rows: QueryScores[], kValues: number[], latencies: number[] = []): RetrievalMetrics {
  const byK = (pick: (row: QueryScores) => Record<number, number>) => {
    const out: Record<number, number> = {};
    for (const k of kValues) out[k] = average(rows.map((row) => pick(row)[k] ?? 0));
    return out;
  };
  const precisionAtK = byK((row) => row.precisionAtK);
  const recallAtK = byK((row) => row.recallAtK);
  return {
    precisionAtK,
    recallAtK,
    fileRecallAtK: byK((row) => row.fileRecallAtK),
    f1AtK: byK((row) => row.f1AtK),
    hitRateAtK: byK((row) => row.hitRateAtK),
    ndcgAtK: byK((row) => row.ndcgAtK),
    mrr: average(rows.map((row) => row.mrr)),
    map: average(rows.map((row) => row.averagePrecision)),
    meanPrecision: average(Object.values(precisionAtK)),
    meanRecall: average(Object.values(recallAtK)),
    latencyMs: { p50: quantile(latencies, 0.5), p95: quantile(latencies, 0.95), mean: average(latencies) },
    evaluatedQueries: rows.length,
  };
}

/* =========================================================================
   EVALUATE AN INDEXED REPOSITORY (POST /evaluate/:owner/:repo/retrieval)
   Runs the production retrieval pipeline, not just vector search.
========================================================================= */

export type PerQueryResult = {
  query: string;
  retrieved: { path: string; startLine: number; endLine: number; score: number; relevant: boolean }[];
  scores: QueryScores;
  latencyMs: number;
};

export async function evaluateRetrieval(
  owner: string,
  repo: string,
  groundTruth: GroundTruthItem[],
  requestedKValues: number[] = DEFAULT_K_VALUES,
  mode: RetrievalMode = "hybrid",
  overrides: Partial<RetrieveOptions> = {},
): Promise<RetrievalMetrics & { mode: RetrievalMode; perQuery: PerQueryResult[] }> {
  if (groundTruth.length === 0) throw new Error("groundTruth must contain at least one query.");
  const kValues = validateKValues(requestedKValues);
  const topK = Math.max(...kValues);
  const store = chromaRetrievalStore(owner, repo);

  const rows: QueryScores[] = [];
  const latencies: number[] = [];
  const perQuery: PerQueryResult[] = [];

  for (const item of groundTruth) {
    const startedAt = Date.now();
    const result = await retrieveTopChunks(store, item.query, (texts) => embedQueries(texts), { ...overrides, mode, topK });
    const latency = Date.now() - startedAt;
    const scores = scoreRanking(result.chunks, item, kValues);
    rows.push(scores);
    latencies.push(latency);
    const targets = targetsOf(item);
    perQuery.push({
      query: item.query,
      retrieved: result.chunks.map((chunk) => ({
        path: chunk.path,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        score: chunk.rerankScore,
        relevant: targets.some(
          (target) => target.path === chunk.path && (!target.anchor || chunk.content.includes(target.anchor)),
        ),
      })),
      scores,
      latencyMs: latency,
    });
  }

  return { ...aggregateScores(rows, kValues, latencies), mode, perQuery };
}

export function printMetrics(metrics: RetrievalMetrics): string {
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  const series = (label: string, values: Record<number, number>) =>
    `${label.padEnd(14)} ${Object.entries(values).map(([k, v]) => `@${k} ${pct(v)}`).join("  ")}`;
  return [
    "=== Retrieval Evaluation ===",
    `Queries: ${metrics.evaluatedQueries}`,
    series("Precision", metrics.precisionAtK),
    series("Recall", metrics.recallAtK),
    series("File recall", metrics.fileRecallAtK),
    series("F1", metrics.f1AtK),
    series("Hit rate", metrics.hitRateAtK),
    series("nDCG", metrics.ndcgAtK),
    `MRR ${pct(metrics.mrr)}  MAP ${pct(metrics.map)}`,
    `Latency p50 ${metrics.latencyMs.p50.toFixed(0)} ms, p95 ${metrics.latencyMs.p95.toFixed(0)} ms`,
  ].join("\n");
}

/* =========================================================================
   TEXT OVERLAP METRICS (answer vs reference answer)
========================================================================= */

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9_]+/g) ?? [];

const ngrams = (tokens: string[], n: number): string[] => {
  const result: string[] = [];
  for (let i = 0; i + n <= tokens.length; i += 1) result.push(tokens.slice(i, i + n).join(" "));
  return result;
};

const countMap = (items: string[]): Map<string, number> => {
  const map = new Map<string, number>();
  for (const item of items) map.set(item, (map.get(item) ?? 0) + 1);
  return map;
};

export function computeBLEU(candidate: string, reference: string, maxN = 4): number {
  const candTokens = words(candidate);
  const refTokens = words(reference);
  if (candTokens.length === 0 || maxN <= 0 || !Number.isInteger(maxN)) return 0;

  const precisions: number[] = [];
  for (let n = 1; n <= maxN; n += 1) {
    const candGrams = ngrams(candTokens, n);
    if (candGrams.length === 0) {
      precisions.push(0);
      continue;
    }
    const refCounts = countMap(ngrams(refTokens, n));
    let clipped = 0;
    for (const [gram, count] of countMap(candGrams)) clipped += Math.min(count, refCounts.get(gram) ?? 0);
    precisions.push((clipped + 1) / (candGrams.length + 1));
  }

  const logMean = precisions.reduce((sum, p) => sum + Math.log(p), 0) / maxN;
  const brevityPenalty = candTokens.length >= refTokens.length ? 1 : Math.exp(1 - refTokens.length / candTokens.length);
  return brevityPenalty * Math.exp(logMean);
}

const lcsLength = (a: string[], b: string[]): number => {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i]![j] = a[i - 1] === b[j - 1] ? (dp[i - 1]?.[j - 1] ?? 0) + 1 : Math.max(dp[i - 1]?.[j] ?? 0, dp[i]?.[j - 1] ?? 0);
    }
  }
  return dp[a.length]?.[b.length] ?? 0;
};

export function computeROUGEL(candidate: string, reference: string): number {
  const candTokens = words(candidate);
  const refTokens = words(reference);
  if (candTokens.length === 0 || refTokens.length === 0) return 0;
  const lcs = lcsLength(candTokens, refTokens);
  const precision = lcs / candTokens.length;
  const recall = lcs / refTokens.length;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}

export function computeTokenF1(candidate: string, reference: string): number {
  const candCounts = countMap(words(candidate));
  const refCounts = countMap(words(reference));
  if (candCounts.size === 0 || refCounts.size === 0) return candCounts.size === refCounts.size ? 1 : 0;
  let overlap = 0;
  for (const [token, count] of candCounts) overlap += Math.min(count, refCounts.get(token) ?? 0);
  const candTotal = [...candCounts.values()].reduce((a, b) => a + b, 0);
  const refTotal = [...refCounts.values()].reduce((a, b) => a + b, 0);
  const precision = overlap / candTotal;
  const recall = overlap / refTotal;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}
