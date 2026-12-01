/*
 * Dependency-question evaluation: plain RAG versus the tool-calling agent.
 *
 *   npm run dependency-eval -- <owner> <repo> [--files 3] [--pause-ms 4000] [--only rag|agent]
 *
 * Needs eval/reports/graph_check_<repo>.json (run `npm run graph-check` first): its `truthEdges`
 * come from independent tools (Python ast, TypeScript compiler, Go import parser), not from the
 * app's own graph, so this scores the answers against something the app did not produce.
 *
 * Per repo it picks files that several others import, and asks for each:
 *   direct   "Which files directly import <file>?"                       truth: its importers
 *   impact   "What would be affected if I change <file>? List the files." truth: all transitive importers
 * An answer is scored on the files it names (full path, or a file name that is unique in the repo):
 *   precision = named files that are in the truth set / named files
 *   recall    = truth files the answer names / truth files
 * For Go the unit of an import is a package, so the subject is a package directory and the truth is
 * the files that import it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { answerWithAgent } from "../services/agent.service.ts";
import { buildDependencyGraph } from "../services/graph.service.ts";
import { answerRepositoryQuestion } from "../services/rag.service.ts";
import { ensureChromaReady } from "../services/vectorstore.service.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
const positional = args.filter((arg, i) => !arg.startsWith("--") && !args[i - 1]?.startsWith("--"));
const [owner, repo] = positional;
if (!owner || !repo) {
  console.error("usage: npm run dependency-eval -- <owner> <repo> [--files 3] [--pause-ms 4000] [--only rag|agent]");
  process.exit(1);
}
const fileCount = Number(flag("files")) || 3;
const pauseMs = Number(flag("pause-ms")) || 4000;
const only = flag("only");

const here = dirname(fileURLToPath(import.meta.url));
const truthFile = resolve(here, "reports", `graph_check_${repo}.json`);
const { kind, truthEdges } = JSON.parse(readFileSync(truthFile, "utf8")) as { kind: string; truthEdges: string[] };

/* ------------------------------ truth from the edge list ------------------------------ */

// "a -> b": file a imports b (a file, or for Go a package directory).
const importersOf = new Map<string, Set<string>>();
for (const edge of truthEdges) {
  const [from, to] = edge.split(" -> ") as [string, string];
  const key = to === "(root)" ? "" : to;
  (importersOf.get(key) ?? importersOf.set(key, new Set()).get(key)!).add(from);
}

// Everything that reaches `subject` through imports (Go: packages are expanded to their files).
const filesOfDir = new Map<string, string[]>();
const graph = await buildDependencyGraph(owner, repo);
for (const file of graph.files) {
  const dir = file.split("/").slice(0, -1).join("/");
  filesOfDir.set(dir, [...(filesOfDir.get(dir) ?? []), file]);
}
const transitiveImporters = (subject: string): Set<string> => {
  const seen = new Set<string>();
  let frontier = [subject];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const importer of importersOf.get(current) ?? []) {
        if (seen.has(importer) || importer === subject) continue;
        seen.add(importer);
        // A Go file that imports a package is part of its own package, which others import.
        if (kind === "go") next.push(importer.split("/").slice(0, -1).join("/"));
        else next.push(importer);
      }
    }
    frontier = next;
  }
  return seen;
};

/* ---------------------------------- question set ---------------------------------- */

const candidates = [...importersOf]
  .filter(([subject, importers]) => subject !== "" && importers.size >= 3 && importers.size <= 12)
  .filter(([subject]) => (kind === "go" ? filesOfDir.has(subject) : graph.imports.has(subject)))
  .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
// Spread over the range instead of taking only the busiest files.
const picked = Array.from({ length: Math.min(fileCount, candidates.length) }, (_, i) =>
  candidates[Math.floor((i * candidates.length) / Math.min(fileCount, candidates.length))]!,
);

type Question = { id: string; type: "direct" | "impact"; subject: string; text: string; truth: Set<string> };
const questions: Question[] = picked.flatMap(([subject, importers], i): Question[] => {
  const label = kind === "go" ? `the ${subject} package (directory ${subject}/)` : subject;
  return [
    {
      id: `D${i + 1}`,
      type: "direct",
      subject,
      text: `Which files directly import ${label}? List the file paths.`,
      truth: new Set(importers),
    },
    {
      id: `I${i + 1}`,
      type: "impact",
      subject,
      text: `What would be affected if I change ${label}? List the files that depend on it, directly or indirectly.`,
      truth: transitiveImporters(subject),
    },
  ];
});

/* ---------------------------------- scoring ---------------------------------- */

const basename = (file: string) => file.split("/").pop()!;
const lastTwo = (file: string) => file.split("/").slice(-2).join("/");
const count = (names: string[]) => names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>());
const baseCounts = count(graph.files.map(basename));
const twoCounts = count(graph.files.map(lastTwo));
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mention = (answer: string, pattern: string) => new RegExp(`(^|[^\\w./-])${escape(pattern)}(?![\\w-])`).test(answer);

// The indexed files an answer names, by full path, else by a name that is unique in the repo.
const namedFiles = (answer: string): Set<string> => {
  const named = new Set<string>();
  for (const file of graph.files) {
    if (mention(answer, file)) named.add(file);
    else if (twoCounts.get(lastTwo(file)) === 1 && mention(answer, lastTwo(file))) named.add(file);
    else if (baseCounts.get(basename(file)) === 1 && mention(answer, basename(file))) named.add(file);
  }
  return named;
};

type Score = { precision: number; recall: number; f1: number; named: number; correct: number };
const score = (answer: string, question: Question): Score => {
  const named = namedFiles(answer);
  for (const own of kind === "go" ? (filesOfDir.get(question.subject) ?? []) : [question.subject]) named.delete(own);
  const correct = [...named].filter((file) => question.truth.has(file)).length;
  const precision = named.size ? correct / named.size : 0;
  const recall = question.truth.size ? correct / question.truth.size : 1;
  return { precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0, named: named.size, correct };
};

/* ------------------------------------ run ------------------------------------ */

type Row = Score & { id: string; type: string; mode: "rag" | "agent"; subject: string; truth: number; toolCalls: number; ms: number; answer: string };
const rows: Row[] = [];
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

await ensureChromaReady();
console.log(`${owner}/${repo}: ${questions.length} questions on ${picked.length} files  (${[...new Set(picked.map(([s]) => s))].join(", ")})`);

for (const question of questions) {
  for (const mode of ["rag", "agent"] as const) {
    if (only && only !== mode) continue;
    const started = Date.now();
    let answer = "";
    let toolCalls = 0;
    try {
      if (mode === "rag") {
        answer = (await answerRepositoryQuestion({ owner, repo, query: question.text })).answer ?? "";
      } else {
        const result = await answerWithAgent({ owner, repo, query: question.text });
        answer = result.answer ?? "";
        toolCalls = result.steps.length;
      }
    } catch (error) {
      answer = `ERROR: ${error instanceof Error ? error.message : String(error)}`;
    }
    const failed = answer.startsWith("ERROR:") || answer.length === 0;
    const result = failed ? { precision: 0, recall: 0, f1: 0, named: 0, correct: 0 } : score(answer, question);
    rows.push({ id: question.id, type: question.type, mode, subject: question.subject, truth: question.truth.size, toolCalls, ms: Date.now() - started, answer, ...result });
    console.log(
      `  ${question.id} ${mode.padEnd(5)} ${failed ? answer.slice(0, 80) : `P ${(result.precision * 100).toFixed(0).padStart(3)}%  R ${(result.recall * 100).toFixed(0).padStart(3)}%  named ${result.named}/${question.truth.size} true  tools ${toolCalls}  ${((Date.now() - started) / 1000).toFixed(1)}s`}`,
    );
    await sleep(pauseMs);
  }
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const summary = (mode: string, type?: string) => {
  const part = rows.filter((row) => row.mode === mode && (!type || row.type === type) && row.answer.length > 0 && !row.answer.startsWith("ERROR:"));
  return { n: part.length, precision: mean(part.map((r) => r.precision)), recall: mean(part.map((r) => r.recall)), f1: mean(part.map((r) => r.f1)), ms: mean(part.map((r) => r.ms)) };
};
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
console.log("\nmode   type    n   precision  recall   F1     avg time");
for (const mode of ["rag", "agent"]) {
  for (const type of ["direct", "impact", undefined]) {
    const s = summary(mode, type);
    if (s.n) console.log(`${mode.padEnd(6)} ${(type ?? "all").padEnd(7)} ${String(s.n).padEnd(3)} ${pct(s.precision).padStart(9)} ${pct(s.recall).padStart(7)} ${pct(s.f1).padStart(7)}   ${(s.ms / 1000).toFixed(1)}s`);
  }
}

const out = resolve(here, "reports", `dependency_eval_${repo}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ owner, repo, kind, questions: questions.map((q) => ({ ...q, truth: [...q.truth] })), rows, summary: { rag: summary("rag"), agent: summary("agent") } }, null, 2));
console.log(`\nSaved ${out}`);
process.exit(0);
