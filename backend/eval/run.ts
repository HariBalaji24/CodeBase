/*
 * Offline retrieval evaluation against labelled questions (the real precision / recall).
 *
 *   npm run eval -- <owner> <repo> [--file path.json] [--k 1,3,5,10,20] [--judge]
 *
 * The ground truth defaults to eval/groundtruth/<owner>__<repo>.json:
 *   [{ "query": "...", "relevant": [{ "path": "src/a.ts", "anchor": "optional text in the chunk" }] }]
 * The repository must already be indexed. --judge also generates and judges an answer for
 * every question, and reports how well the judge's per-excerpt relevance (the numbers shown
 * in the UI) agrees with the labels.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateRetrieval, printMetrics, type GroundTruthItem } from "../services/evaluation.service.ts";
import { answerRepositoryQuestion } from "../services/rag.service.ts";
import { chromaRetrievalStore } from "../services/vectorstore.service.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const [owner, repo] = args.filter((arg, i) => !arg.startsWith("--") && !["--k", "--file"].includes(args[i - 1] ?? ""));
if (!owner || !repo) {
  console.error("Usage: npm run eval -- <owner> <repo> [--file path.json] [--k 1,3,5,10,20] [--judge]");
  process.exit(1);
}

const file = option("file") ?? path.join(here, "groundtruth", `${owner}__${repo}.json`);
const kValues = (option("k") ?? "1,3,5,10,20").split(",").map(Number);
const groundTruth = JSON.parse(fs.readFileSync(file, "utf8")) as GroundTruthItem[];

const covers = (target: { path: string; anchor?: string }, chunk: { path: string; content: string }) =>
  chunk.path === target.path && (!target.anchor || chunk.content.includes(target.anchor));

// A label that matches nothing in the index (renamed file, changed code) can never be
// retrieved and would silently lower recall, so it is reported instead.
const corpus = await chromaRetrievalStore(owner, repo).corpus(50_000);
if (corpus.length === 0) {
  console.error(`${owner}/${repo} is not indexed.`);
  process.exit(1);
}
let stale = 0;
for (const item of groundTruth) {
  for (const target of item.relevant ?? []) {
    if (corpus.some((chunk) => covers(target, chunk))) continue;
    stale += 1;
    console.warn(`Label matches no indexed chunk: "${item.query}" -> ${JSON.stringify(target)}`);
  }
}

const result = await evaluateRetrieval(owner, repo, groundTruth, kValues);
console.log(`\n${owner}/${repo}: ${corpus.length} chunks, ${groundTruth.length} questions${stale ? `, ${stale} stale labels` : ""}`);
console.log(printMetrics(result));

console.log("\nWorst questions (no relevant chunk early):");
for (const row of [...result.perQuery].sort((a, b) => a.scores.mrr - b.scores.mrr).slice(0, 8)) {
  const rank = row.scores.firstRelevantRank;
  console.log(`  ${rank === null ? "miss  " : `rank ${String(rank).padEnd(2)}`} ${row.query}`);
}

if (args.includes("--judge")) {
  // Does the judge's verdict on each excerpt (what the UI shows as precision) match the labels?
  const avg = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  let agree = 0;
  let total = 0;
  const labelled: number[] = [];
  const judged: number[] = [];
  for (const item of groundTruth) {
    const answer = await answerRepositoryQuestion({ owner, repo, query: item.query });
    if (answer.metrics.precision === null) {
      console.warn(`  no verdict (${answer.llmError ?? "LLM unavailable"}): ${item.query}`);
      continue;
    }
    // The judge numbers the excerpts that fit the answer context, in order.
    const dropped = new Set(answer.pipeline.contextDropped);
    const shown = answer.hits.filter((hit) => !dropped.has(`${hit.path}:${hit.startLine}-${hit.endLine}`));
    const truth = shown.map((hit) => (item.relevant ?? []).some((target) => covers(target, hit)));
    const verdict = new Set(answer.metrics.relevantExcerpts ?? []);
    truth.forEach((isRelevant, i) => {
      total += 1;
      if (isRelevant === verdict.has(i + 1)) agree += 1;
    });
    labelled.push(avg(truth.map(Number)));
    judged.push(answer.metrics.precision);
    console.log(`  labelled ${(labelled.at(-1)! * 100).toFixed(0).padStart(3)}%  judged ${(judged.at(-1)! * 100).toFixed(0).padStart(3)}%  ${item.query}`);
  }
  console.log(`\nJudge vs labels over ${labelled.length} questions:`);
  console.log(`  precision  labelled ${(avg(labelled) * 100).toFixed(1)}%  judged ${(avg(judged) * 100).toFixed(1)}%`);
  console.log(`  per-excerpt agreement ${total ? ((agree / total) * 100).toFixed(1) : "0"}% of ${total} excerpts`);
}
process.exit(0);
