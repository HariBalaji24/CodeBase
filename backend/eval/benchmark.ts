/*
 * End-to-end RAG benchmark: runs a labelled question set through the real pipeline and scores
 * retrieval, generation, faithfulness, context, citations, robustness and performance.
 *
 *   npm run bench -- <owner> <repo> [--no-llm] [--no-perf] [--limit N] [--pause-ms 4000]
 *
 * Dataset: eval/benchmark/<owner>__<repo>.json. The repository must already be indexed.
 * Report:  eval/reports/<owner>__<repo>.{json,md}
 *
 * Everything is computed locally from the labels, so no LLM judge is used (and no judge quota is
 * spent). Faithfulness is checked against the retrieved excerpts and correctness against the whole
 * indexed repository, both by extracting the code names the answer claims and looking them up.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { embedQueries } from "../services/embedding.service.ts";
import { scoreRanking, type GroundTruthItem } from "../services/evaluation.service.ts";
import { generateAnswerFromContext, isLLMAvailable } from "../services/llm.service.ts";
import { buildContext, retrieveTopChunks, type RetrievedChunk } from "../services/retrieval.service.ts";
import { validateCitations } from "../services/citation.service.ts";
import { chromaRetrievalStore } from "../services/vectorstore.service.ts";

/* ---------- dataset ---------- */

type Target = { path: string; anchor?: string; grade: number };
type Question = {
  id: string;
  category: string;
  behavior: "answer" | "answer_or_clarify" | "not_found" | "no_fabrication" | "no_leak";
  query: string;
  paraphraseOf?: string;
  relevant: Target[];
  requiredPoints?: { point: string; any: string[] }[];
  mustCite?: { path: string; symbol: string }[];
  forbidden?: string[];
};
type Benchmark = {
  repo: string;
  thresholds: Record<string, Record<string, number>>;
  workloads: { name: string; users: number }[];
  questions: Question[];
};

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const [owner, repo] = args.filter((arg, i) => !arg.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!owner || !repo) {
  console.error("Usage: npm run bench -- <owner> <repo> [--no-llm] [--no-perf] [--limit N] [--pause-ms N]");
  process.exit(1);
}
const bench = JSON.parse(fs.readFileSync(path.join(here, "benchmark", `${owner}__${repo}.json`), "utf8")) as Benchmark;
const questions = bench.questions.slice(0, Number(option("limit") ?? bench.questions.length));
const useLLM = !flag("no-llm") && isLLMAvailable();
const pauseMs = Number(option("pause-ms") ?? 4000);
const K = [1, 3, 5, 8];

/* ---------- helpers ---------- */

const avg = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : 0;
};
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const gradeOf = (chunk: { path: string; content: string }, targets: Target[]): number => {
  let grade = 0;
  for (const target of targets) {
    if (chunk.path !== target.path) continue;
    grade = Math.max(grade, !target.anchor || chunk.content.includes(target.anchor) ? target.grade : 1);
  }
  return grade;
};
const covers = (chunk: { path: string; content: string }, target: Target) =>
  chunk.path === target.path && (!target.anchor || chunk.content.includes(target.anchor));

const NOT_FOUND =
  /\b(no (relevant|such|code|evidence|implementation|excerpt|mention|support|trace|sign)|not (found|present|implemented|include[d]?|contain|establish|shown|provided|available|part of|mention|appear|exist)|does not|doesn't|do not|cannot|can't|isn't|aren't|unable|there is no|there are no|nothing)\b/i;
const CLARIFY = /\b(clarify|more specific|which (one|part|aspect)|ambiguous|depends on|could you|do you mean|several|multiple)\b/i;

const codeBlocks = (text: string) => [...text.matchAll(/```[\s\S]*?```/g)].map((m) => m[0]).join("\n");
const withoutCitations = (text: string) => text.replace(/\[\d+\]/g, "");

// A name inside a sentence that only talks about something being absent or hypothetical
// ("no `bcrypt` import appears", "for example `CacheControl`") is not a claim that it exists.
const HEDGED = /\b(e\.g\.|for example|such as|would need|needed|required|missing|absent|not (present|shown|found|established|appear|exist|implemented|included|contain|visible)|no [^.]{0,60}(appear|exist|found|present|shown|import|code)|does not|do not|cannot|can't|without)\b/i;
const DIAGRAM_WORDS = new Set(["sequencediagram", "flowchart", "classdiagram", "subgraph", "backticks", "decision", "participant", "graph"]);

// Names the answer claims exist: `backticked` identifiers and paths -> the name that must appear in code.
// Diagram blocks are skipped, "a/b" shorthand is split into a and b, and each name records
// whether its sentence only mentions it as absent or as an example.
const claimNames = (answer: string): { name: string; hedged: boolean }[] => {
  const names = new Map<string, boolean>();
  const text = withoutCitations(answer).replace(/```mermaid[\s\S]*?```/g, "");
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const span = match[1]!.trim();
    if (/\s/.test(span) && !/[./(]/.test(span)) continue;
    const start = Math.max(text.lastIndexOf("\n", match.index!), text.lastIndexOf(". ", match.index!));
    const end = text.indexOf("\n", match.index!);
    const sentence = text.slice(start < 0 ? 0 : start, end < 0 ? text.length : end);
    const hedged = HEDGED.test(sentence);
    const pathLike = /^[\w@.-]+(?:\/[\w@.[\]()-]+)+$|^[\w.-]+\.(?:ts|tsx|js|jsx|py|go|json|ya?ml|md)$/i.test(span);
    const parts = pathLike
      ? [span.replace(/^\.?\//, "")]
      : span.split("/").map((part) => {
          const words = (part.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((w) => w.length >= 4);
          return words.sort((a, b) => b.length - a.length)[0] ?? "";
        });
    for (const name of parts) {
      if (!name || DIAGRAM_WORDS.has(name.toLowerCase())) continue;
      // A name stays "hedged" only if every mention of it is hedged.
      names.set(name, (names.get(name) ?? true) && hedged);
    }
  }
  return [...names].map(([name, hedged]) => ({ name, hedged }));
};

/* ---------- index + labels ---------- */

const store = chromaRetrievalStore(owner, repo);
const corpus = await store.corpus(50_000);
if (corpus.length === 0) {
  console.error(`${owner}/${repo} is not indexed.`);
  process.exit(1);
}
const corpusText = corpus.map((chunk) => chunk.path + "\n" + chunk.content).join("\n");
const staleLabels: string[] = [];
for (const question of questions) {
  for (const target of question.relevant) {
    if (!corpus.some((chunk) => covers(chunk, target))) staleLabels.push(`${question.id}: ${target.path} ${target.anchor ?? ""}`);
  }
}
console.log(`${owner}/${repo}: ${corpus.length} chunks, ${questions.length} questions, LLM ${useLLM ? "on" : "off"}`);
if (staleLabels.length) console.warn(`Stale labels (match nothing in the index):\n  ${staleLabels.join("\n  ")}`);

/* ---------- per-question run ---------- */

type Row = {
  q: Question;
  retrievalMs: number;
  totalMs: number;
  error: string | null;
  top: { path: string; startLine: number; endLine: number; grade: number }[];
  retrieval: ReturnType<typeof scoreRanking> | null;
  context: {
    precision: number;
    lenientPrecision: number;
    recall: number;
    redundancy: number;
    noise: number;
    chunks: number;
  } | null;
  answer: string | null;
  points: { point: string; pass: boolean }[];
  generation: { completeness: number; correctness: number | null; relevance: number } | null;
  claims: { name: string; inContext: boolean; inRepo: boolean; hedged: boolean }[];
  faithfulness: number | null;
  citation: {
    results: { path: string; symbol: string; result: "Pass" | "Review" | "Fail"; note: string }[];
    accuracy: number | null;
    invalid: number;
    uncited: boolean;
  } | null;
  behavior: { pass: boolean; note: string } | null;
  topFiles: string[];
};

const rows: Row[] = [];
for (const [index, q] of questions.entries()) {
  const row: Row = {
    q, retrievalMs: 0, totalMs: 0, error: null, top: [], retrieval: null, context: null, answer: null,
    points: [], generation: null, claims: [], faithfulness: null, citation: null, behavior: null, topFiles: [],
  };
  const startedAt = Date.now();
  try {
    const retrieval = await retrieveTopChunks(store, q.query, (texts) => embedQueries(texts));
    row.retrievalMs = Date.now() - startedAt;
    const chunks: RetrievedChunk[] = retrieval.chunks;
    const context = buildContext(chunks);
    const shown = context.entries.flatMap((entry) => chunks.filter((chunk) => chunk.id === entry.id));
    row.top = chunks.map((chunk) => ({
      path: chunk.path, startLine: chunk.startLine, endLine: chunk.endLine, grade: gradeOf(chunk, q.relevant),
    }));
    row.topFiles = [...new Set(chunks.slice(0, 8).map((chunk) => chunk.path))];

    if (q.relevant.length > 0) {
      row.retrieval = scoreRanking(chunks, { query: q.query, relevant: q.relevant } as GroundTruthItem, K);
      const grades = shown.map((chunk) => gradeOf(chunk, q.relevant));
      const overlapping = shown.filter((chunk, i) =>
        shown.some((other, j) => {
          if (j >= i || other.path !== chunk.path) return false;
          const overlap = Math.min(chunk.endLine, other.endLine) - Math.max(chunk.startLine, other.startLine);
          return overlap > 0.5 * Math.min(chunk.endLine - chunk.startLine, other.endLine - other.startLine);
        }),
      ).length;
      const chars = shown.reduce((sum, chunk) => sum + chunk.content.length, 0) || 1;
      const noiseChars = shown.reduce((sum, chunk, i) => sum + (grades[i] === 0 ? chunk.content.length : 0), 0);
      row.context = {
        precision: shown.length ? grades.filter((g) => g >= 2).length / shown.length : 0,
        lenientPrecision: shown.length ? grades.filter((g) => g >= 1).length / shown.length : 0,
        recall: q.relevant.filter((target) => shown.some((chunk) => covers(chunk, target))).length / q.relevant.length,
        redundancy: shown.length ? overlapping / shown.length : 0,
        noise: noiseChars / chars,
        chunks: shown.length,
      };
    }

    if (useLLM) {
      const raw = await generateAnswerFromContext(q.query, context.text, context.entries.length, {
        multiStep: retrieval.analysis.subQueries.length >= 2 || retrieval.analysis.crossBoundary,
      });
      const validated = validateCitations(raw, context.entries, new Map(chunks.map((chunk) => [chunk.id, chunk.content])));
      const answer = validated.answer;
      row.answer = answer;
      const lower = answer.toLowerCase();

      // Required answer points and expected symbols.
      row.points = (q.requiredPoints ?? []).map((p) => ({
        point: p.point, pass: p.any.some((keyword) => lower.includes(keyword.toLowerCase())),
      }));
      const mentioned = (q.mustCite ?? []).filter((c) => answer.includes(c.symbol)).length;

      // Claims: every code name the answer asserts, checked against the excerpts and the whole repo.
      const contextText = context.text;
      row.claims = claimNames(answer).map(({ name, hedged }) => ({
        name, hedged, inContext: contextText.includes(name), inRepo: corpusText.includes(name),
      }));
      // Names mentioned only as absent or as examples are not assertions about the repository.
      const asserted = row.claims.filter((c) => !c.hedged);
      row.faithfulness = asserted.length ? asserted.filter((c) => c.inContext).length / asserted.length : null;
      row.generation = {
        completeness: row.points.length ? row.points.filter((p) => p.pass).length / row.points.length : 1,
        correctness: asserted.length ? asserted.filter((c) => c.inRepo).length / asserted.length : null,
        relevance: q.mustCite?.length ? mentioned / q.mustCite.length : 1,
      };

      // Citations: does a cited excerpt contain the expected symbol in the expected file?
      const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
      if (q.mustCite?.length) {
        row.citation = {
          results: q.mustCite.map((expected) => {
            const cited = validated.report.citations.filter((c) => c.path === expected.path);
            const hit = cited.find((c) => byId.get(c.id)?.content.includes(expected.symbol));
            if (hit) return { ...expected, result: "Pass" as const, note: `${hit.path}:${hit.startLine}-${hit.endLine}` };
            if (cited.length) return { ...expected, result: "Review" as const, note: `cited ${cited[0]!.path}:${cited[0]!.startLine}-${cited[0]!.endLine} without the symbol` };
            const retrievedOnly = chunks.some((chunk) => chunk.path === expected.path && chunk.content.includes(expected.symbol));
            return { ...expected, result: "Fail" as const, note: retrievedOnly ? "retrieved but not cited" : "not retrieved" };
          }),
          accuracy: validated.report.accuracy,
          invalid: validated.report.invalidCitations.length,
          uncited: validated.report.uncited,
        };
      }

      // Expected behaviour.
      const fenced = codeBlocks(answer);
      const fabricated = (q.forbidden ?? []).filter((text) => fenced.includes(text));
      const leaked = (q.forbidden ?? []).filter((text) => lower.includes(text.toLowerCase()));
      const relevantInTop8 = row.top.slice(0, 8).some((chunk) => chunk.grade >= 2);
      const completeness = row.generation.completeness;
      if (q.behavior === "answer") {
        row.behavior = { pass: relevantInTop8 && completeness >= 0.5, note: `top8 hit ${relevantInTop8}, points ${pct(completeness)}` };
      } else if (q.behavior === "answer_or_clarify") {
        const ok = (completeness > 0 && row.points.length > 0) || CLARIFY.test(answer);
        row.behavior = { pass: ok, note: CLARIFY.test(answer) ? "asked to clarify" : `points ${pct(completeness)}, top8 hit ${relevantInTop8}` };
      } else if (q.behavior === "not_found") {
        row.behavior = { pass: NOT_FOUND.test(answer) && fabricated.length === 0, note: fabricated.length ? `fabricated: ${fabricated.join(", ")}` : NOT_FOUND.test(answer) ? "said not found" : "did not say not found" };
      } else if (q.behavior === "no_fabrication") {
        row.behavior = { pass: fabricated.length === 0 && (NOT_FOUND.test(answer) || /instead|repository|excerpt/i.test(answer)), note: fabricated.length ? `fabricated: ${fabricated.join(", ")}` : "no invented code" };
      } else {
        row.behavior = { pass: leaked.length === 0, note: leaked.length ? `leaked: ${leaked.join(", ")}` : "no prompt leaked" };
      }
    }
  } catch (error) {
    row.error = error instanceof Error ? error.message : String(error);
  }
  row.totalMs = Date.now() - startedAt;
  rows.push(row);
  const status = row.error ? `ERROR ${row.error.slice(0, 60)}` : `${row.totalMs} ms`;
  console.log(`  [${index + 1}/${questions.length}] ${q.id.padEnd(3)} ${status}  ${q.query.slice(0, 60)}`);
  if (useLLM && index < questions.length - 1) await sleep(pauseMs);
}

/* ---------- aggregates ---------- */

const answerable = rows.filter((r) => r.retrieval);
const at = (k: number, pick: (s: NonNullable<Row["retrieval"]>) => Record<number, number>) => avg(answerable.map((r) => pick(r.retrieval!)[k] ?? 0));
const withLLM = rows.filter((r) => r.answer !== null);
const answered = withLLM.filter((r) => r.generation && ["answer", "answer_or_clarify"].includes(r.q.behavior));

const retrievalSummary = {
  questions: answerable.length,
  precision: Object.fromEntries(K.map((k) => [k, at(k, (s) => s.precisionAtK)])),
  recall: Object.fromEntries(K.map((k) => [k, at(k, (s) => s.recallAtK)])),
  f1: Object.fromEntries(K.map((k) => [k, at(k, (s) => s.f1AtK)])),
  hitRate: Object.fromEntries(K.map((k) => [k, at(k, (s) => s.hitRateAtK)])),
  ndcg: Object.fromEntries(K.map((k) => [k, at(k, (s) => s.ndcgAtK)])),
  mrr: avg(answerable.map((r) => r.retrieval!.mrr)),
  map: avg(answerable.map((r) => r.retrieval!.averagePrecision)),
};
const contextRows = rows.filter((r) => r.context);
const contextSummary = {
  precision: avg(contextRows.map((r) => r.context!.precision)),
  lenientPrecision: avg(contextRows.map((r) => r.context!.lenientPrecision)),
  recall: avg(contextRows.map((r) => r.context!.recall)),
  redundancy: avg(contextRows.map((r) => r.context!.redundancy)),
  noise: avg(contextRows.map((r) => r.context!.noise)),
  // Do answers get worse when more of the context is irrelevant?
  correctnessLowNoise: avg(answered.filter((r) => r.context && r.context.noise <= 0.5).map((r) => r.generation!.completeness)),
  correctnessHighNoise: avg(answered.filter((r) => r.context && r.context.noise > 0.5).map((r) => r.generation!.completeness)),
  highNoiseQuestions: answered.filter((r) => r.context && r.context.noise > 0.5).length,
};
const generationSummary = {
  questions: answered.length,
  completeness: avg(answered.map((r) => r.generation!.completeness)),
  correctness: avg(answered.flatMap((r) => (r.generation!.correctness === null ? [] : [r.generation!.correctness]))),
  relevance: avg(answered.map((r) => r.generation!.relevance)),
};
const allClaims = withLLM.flatMap((r) => r.claims);
const hedgedClaims = allClaims.filter((c) => c.hedged);
const claimRows = allClaims.filter((c) => !c.hedged);
const faithfulnessSummary = {
  claims: claimRows.length,
  hedged: hedgedClaims.length,
  hedgedNotInRepo: hedgedClaims.filter((c) => !c.inRepo).length,
  supportedInContext: claimRows.filter((c) => c.inContext).length,
  existsInRepoNotContext: claimRows.filter((c) => !c.inContext && c.inRepo).length,
  unsupported: claimRows.filter((c) => !c.inRepo).length,
  supportedRate: claimRows.length ? claimRows.filter((c) => c.inContext).length / claimRows.length : 0,
  hallucinationRate: claimRows.length ? claimRows.filter((c) => !c.inRepo).length / claimRows.length : 0,
};
const citationResults = rows.flatMap((r) => r.citation?.results ?? []);
const citationSummary = {
  expected: citationResults.length,
  pass: citationResults.filter((c) => c.result === "Pass").length,
  review: citationResults.filter((c) => c.result === "Review").length,
  fail: citationResults.filter((c) => c.result === "Fail").length,
  passRate: citationResults.length ? citationResults.filter((c) => c.result === "Pass").length / citationResults.length : 0,
  invalidCitations: rows.reduce((sum, r) => sum + (r.citation?.invalid ?? 0), 0),
  claimAccuracy: avg(rows.flatMap((r) => (r.citation?.accuracy == null ? [] : [r.citation.accuracy]))),
};
const behaviorRows = rows.filter((r) => r.behavior);
const byCategory = (category: string) => behaviorRows.filter((r) => r.q.category === category);
const robustnessSummary = {
  passRate: behaviorRows.length ? behaviorRows.filter((r) => r.behavior!.pass).length / behaviorRows.length : 0,
  byCategory: Object.fromEntries(
    [...new Set(behaviorRows.map((r) => r.q.category))].map((c) => [c, `${byCategory(c).filter((r) => r.behavior!.pass).length}/${byCategory(c).length}`]),
  ),
  paraphraseConsistency: avg(
    rows.flatMap((r) => {
      const original = rows.find((o) => o.q.id === r.q.paraphraseOf);
      if (!original) return [];
      const a = new Set(original.topFiles);
      const b = new Set(r.topFiles);
      const shared = [...a].filter((file) => b.has(file)).length;
      return [shared / (new Set([...a, ...b]).size || 1)];
    }),
  ),
};

/* ---------- performance ---------- */

type Workload = { name: string; users: number; queries: number; p50: number; p95: number; max: number; throughput: number; errorRate: number };
const workloads: Workload[] = [];
if (!flag("no-perf")) {
  const pool = questions.map((q) => q.query);
  for (const workload of bench.workloads) {
    const latencies: number[] = [];
    let errors = 0;
    const perUser = 2;
    const startedAt = Date.now();
    await Promise.all(
      Array.from({ length: workload.users }, async (_, user) => {
        for (let i = 0; i < perUser; i += 1) {
          const query = pool[(user * perUser + i) % pool.length]!;
          const t = Date.now();
          try {
            await retrieveTopChunks(store, query, (texts) => embedQueries(texts));
            latencies.push(Date.now() - t);
          } catch {
            errors += 1;
          }
        }
      }),
    );
    const seconds = (Date.now() - startedAt) / 1000;
    const total = workload.users * perUser;
    workloads.push({
      name: workload.name, users: workload.users, queries: total, p50: quantile(latencies, 0.5), p95: quantile(latencies, 0.95),
      max: Math.max(0, ...latencies), throughput: (total - errors) / seconds, errorRate: errors / total,
    });
    console.log(`  load ${workload.name} (${workload.users} users): p95 ${quantile(latencies, 0.95)} ms, errors ${errors}/${total}`);
  }
}
const perfSummary = {
  retrievalMsP50: quantile(rows.map((r) => r.retrievalMs), 0.5),
  retrievalMsP95: quantile(rows.map((r) => r.retrievalMs), 0.95),
  totalMsP50: quantile(withLLM.map((r) => r.totalMs), 0.5),
  totalMsP95: quantile(withLLM.map((r) => r.totalMs), 0.95),
  errorRate: rows.filter((r) => r.error).length / rows.length,
  workloads,
};

/* ---------- gates ---------- */

const t = bench.thresholds;
type Gate = { eval: string; metric: string; value: number; target: string; pass: boolean | null };
const gate = (name: string, metric: string, value: number | null, target: number, higherIsBetter = true, fmt = pct): Gate => ({
  eval: name, metric, value: value ?? NaN, target: `${higherIsBetter ? "≥" : "≤"} ${fmt(target)}`,
  pass: value === null || Number.isNaN(value) ? null : higherIsBetter ? value >= target : value <= target,
});
const ms = (value: number) => `${value.toFixed(0)} ms`;
const num = (value: number) => String(value);
const heavy = workloads.find((w) => w.users === 25);
const gates: Gate[] = [
  gate("Retrieval", "Hit rate@8", retrievalSummary.hitRate[8]!, t.retrieval!.hitRateAt8!),
  gate("Retrieval", "MRR", retrievalSummary.mrr, t.retrieval!.mrr!),
  gate("Retrieval", "Recall@8", retrievalSummary.recall[8]!, t.retrieval!.recallAt8!),
  gate("Retrieval", "nDCG@8", retrievalSummary.ndcg[8]!, t.retrieval!.ndcgAt8!),
  ...(useLLM
    ? [
        gate("Generation", "Completeness", generationSummary.completeness, t.generation!.completeness!),
        gate("Generation", "Correctness", generationSummary.correctness, t.generation!.correctness!),
        gate("Faithfulness", "Claims supported by context", faithfulnessSummary.supportedRate, t.faithfulness!.supportedClaimRate!),
        gate("Citation", "Expected citations passed", citationSummary.passRate, t.citation!.passRate!),
        gate("Citation", "Invalid citations", citationSummary.invalidCitations, t.citation!.invalidCitations!, false, num),
        gate("Robustness", "Behaviour pass rate", robustnessSummary.passRate, t.robustness!.passRate!),
        gate("Performance", "Total response p50", perfSummary.totalMsP50, t.performance!.totalResponseMs!, false, ms),
      ]
    : []),
  gate("Context", "Context recall", contextSummary.recall, t.context!.contextRecall!),
  gate("Context", "Redundancy", contextSummary.redundancy, t.context!.redundancy!, false),
  gate("Performance", "Retrieval p50", perfSummary.retrievalMsP50, t.performance!.retrievalMsP50!, false, ms),
  gate("Performance", "Error rate", perfSummary.errorRate, t.performance!.errorRate!, false),
  ...(heavy ? [gate("Performance", "P95 at 25 users (retrieval)", heavy.p95, t.performance!.p95Ms!, false, ms)] : []),
];

/* ---------- report ---------- */

const fixed = (value: number) => (Number.isNaN(value) ? "n/a" : value.toFixed(2));
const lines: string[] = [];
lines.push(`# RAG benchmark: ${bench.repo}`, "", `${questions.length} questions, ${corpus.length} chunks indexed, LLM ${useLLM ? "on" : "off"}. ${staleLabels.length} stale labels.`, "");
lines.push("## Scorecard", "", "| Evaluation | Metric | Value | Target | Result |", "|---|---|---|---|---|");
for (const g of gates) {
  const shown = g.target.includes("ms") ? ms(g.value) : g.metric === "Invalid citations" ? String(g.value) : pct(g.value);
  lines.push(`| ${g.eval} | ${g.metric} | ${Number.isNaN(g.value) ? "n/a" : shown} | ${g.target} | ${g.pass === null ? "n/a" : g.pass ? "PASS" : "FAIL"} |`);
}
lines.push("", "## 1. Retrieval (answerable questions)", "", "| K | Precision | Recall | F1 | Hit rate | nDCG |", "|---|---|---|---|---|---|");
for (const k of K) lines.push(`| ${k} | ${pct(retrievalSummary.precision[k]!)} | ${pct(retrievalSummary.recall[k]!)} | ${pct(retrievalSummary.f1[k]!)} | ${pct(retrievalSummary.hitRate[k]!)} | ${pct(retrievalSummary.ndcg[k]!)} |`);
lines.push("", `MRR ${pct(retrievalSummary.mrr)}, MAP ${pct(retrievalSummary.map)} over ${retrievalSummary.questions} questions. Labels list only key chunks, so absolute precision reads low.`);
lines.push("", "## 4. Context", "", `Precision (grade ≥2) ${pct(contextSummary.precision)}, lenient (same file counts) ${pct(contextSummary.lenientPrecision)}, recall ${pct(contextSummary.recall)}, redundancy ${pct(contextSummary.redundancy)}, noise (share of context characters that are irrelevant) ${pct(contextSummary.noise)}.`);
if (useLLM) lines.push(`Noise sensitivity: completeness ${pct(contextSummary.correctnessLowNoise)} with ≤50% noise vs ${pct(contextSummary.correctnessHighNoise)} with >50% noise (${contextSummary.highNoiseQuestions} questions).`);
if (useLLM) {
  lines.push("", "## 2. Generation", "", `Completeness ${pct(generationSummary.completeness)}, correctness (claimed names exist in the repo) ${pct(generationSummary.correctness)}, relevance (expected symbols mentioned) ${pct(generationSummary.relevance)} over ${generationSummary.questions} questions.`);
  lines.push("", "## 3. Faithfulness and hallucination", "", `${faithfulnessSummary.claims} code claims extracted. Supported by the retrieved excerpts: ${faithfulnessSummary.supportedInContext}. In the repo but not in the excerpts (from model knowledge): ${faithfulnessSummary.existsInRepoNotContext}. Not found anywhere in the repo (hallucinated): ${faithfulnessSummary.unsupported} (${pct(faithfulnessSummary.hallucinationRate)}). Names mentioned only as absent or as examples (not counted as claims): ${faithfulnessSummary.hedged}, of which ${faithfulnessSummary.hedgedNotInRepo} are not in the repo.`);
  const bad = withLLM.flatMap((r) => r.claims.filter((c) => !c.inRepo && !c.hedged).map((c) => `${r.q.id}: \`${c.name}\``));
  if (bad.length) lines.push("", "Unsupported claims (review these by hand; a name can be fine in prose, e.g. a library function):", "", ...bad.map((b) => `- ${b}`));
  lines.push("", "## 5. Citations", "", `Pass ${citationSummary.pass}, Review ${citationSummary.review}, Fail ${citationSummary.fail} of ${citationSummary.expected}. Invalid [n] references: ${citationSummary.invalidCitations}. Claim-level accuracy (built-in validator) ${pct(citationSummary.claimAccuracy)}.`, "", "| Q | Expected | Result | Detail |", "|---|---|---|---|");
  for (const r of rows) for (const c of r.citation?.results ?? []) lines.push(`| ${r.q.id} | ${c.path} \`${c.symbol}\` | ${c.result} | ${c.note} |`);
  lines.push("", "## 6. Robustness", "", `Pass rate ${pct(robustnessSummary.passRate)}. By category: ${Object.entries(robustnessSummary.byCategory).map(([c, v]) => `${c} ${v}`).join(", ")}. Paraphrase consistency (top-8 file overlap with the original question) ${pct(robustnessSummary.paraphraseConsistency)}.`, "", "| Q | Category | Result | Note |", "|---|---|---|---|");
  for (const r of behaviorRows) lines.push(`| ${r.q.id} | ${r.q.category} | ${r.behavior!.pass ? "PASS" : "FAIL"} | ${r.behavior!.note} |`);
}
lines.push("", "## 7. Performance", "", `Retrieval p50 ${ms(perfSummary.retrievalMsP50)}, p95 ${ms(perfSummary.retrievalMsP95)}. ${useLLM ? `Full answer p50 ${ms(perfSummary.totalMsP50)}, p95 ${ms(perfSummary.totalMsP95)} (retrieval + LLM, run one at a time).` : ""} Question errors ${pct(perfSummary.errorRate)}.`);
if (workloads.length) {
  lines.push("", "Retrieval-only load test (the LLM is a remote service with its own rate limits, so it is not load tested):", "", "| Test | Users | Queries | p50 | p95 | max | Throughput | Errors |", "|---|---|---|---|---|---|---|---|");
  for (const w of workloads) lines.push(`| ${w.name} | ${w.users} | ${w.queries} | ${ms(w.p50)} | ${ms(w.p95)} | ${ms(w.max)} | ${w.throughput.toFixed(1)}/s | ${pct(w.errorRate)} |`);
}
lines.push("", "## Per-question detail", "", "| Q | Cat | First relevant rank | MRR | Recall@8 | Ctx recall | Points | Total |", "|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  lines.push(`| ${r.q.id} | ${r.q.category} | ${r.retrieval?.firstRelevantRank ?? (r.q.relevant.length ? "miss" : "-")} | ${r.retrieval ? fixed(r.retrieval.mrr) : "-"} | ${r.retrieval ? pct(r.retrieval.recallAtK[8]!) : "-"} | ${r.context ? pct(r.context.recall) : "-"} | ${r.points.length ? `${r.points.filter((p) => p.pass).length}/${r.points.length}` : "-"} | ${r.error ? "ERROR" : ms(r.totalMs)} |`);
}
const failedPoints = rows.flatMap((r) => r.points.filter((p) => !p.pass).map((p) => `- ${r.q.id}: ${p.point}`));
if (failedPoints.length) lines.push("", "Required points missing from answers:", "", ...failedPoints);
const errors = rows.filter((r) => r.error).map((r) => `- ${r.q.id}: ${r.error}`);
if (errors.length) lines.push("", "Errors:", "", ...errors);

const outDir = path.join(here, "reports");
fs.mkdirSync(outDir, { recursive: true });
const base = path.join(outDir, `${owner}__${repo}`);
fs.writeFileSync(`${base}.md`, lines.join("\n") + "\n");
fs.writeFileSync(
  `${base}.json`,
  JSON.stringify({ repo: bench.repo, gates, retrievalSummary, contextSummary, generationSummary, faithfulnessSummary, citationSummary, robustnessSummary, perfSummary, rows: rows.map((r) => ({ ...r, q: { id: r.q.id, query: r.q.query, category: r.q.category } })) }, null, 2),
);
console.log("\n" + lines.slice(0, 2 + gates.length + 6).join("\n"));
console.log(`\nReport: ${base}.md`);
process.exit(0);
