/*
 * Checks the dependency graph (services/graph.service.ts) against ground truth computed by
 * independent tools: Python's `ast`, the TypeScript compiler's module resolution, and a
 * package-level Go import parser (see eval/graph-truth/).
 *
 *   npm run graph-check -- <owner> <repo> <py|ts|go> <path-to-clone> [path-to-typescript-5]
 *
 * The clone must be checked out at the commit the repo was indexed at. Only files that are in
 * the index are compared, so a file the indexer skipped is not counted as a miss.
 * Prints precision (how many of the graph's edges are real) and recall (how many real edges the
 * graph has), with examples of each kind of error, and writes eval/reports/graph_check_<repo>.json.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildDependencyGraph } from "../services/graph.service.ts";

const [owner, repo, kind, clone, tsPath] = process.argv.slice(2);
if (!owner || !repo || !clone || !["py", "ts", "go"].includes(kind ?? "")) {
  console.error("usage: npm run graph-check -- <owner> <repo> <py|ts|go> <path-to-clone> [path-to-typescript-5]");
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const truthDir = resolve(here, "graph-truth");
const run = (command: string, args: string[]) =>
  JSON.parse(execFileSync(command, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })) as Record<string, string[]>;

const truthRaw =
  kind === "py"
    ? run("python", ["-I", resolve(truthDir, "py.py"), clone])
    : kind === "ts"
      ? run("node", [resolve(truthDir, "ts.cjs"), tsPath ?? "typescript", clone])
      : run("node", [resolve(truthDir, "go.cjs"), clone]);

const graph = await buildDependencyGraph(owner, repo);
const indexed = new Set(graph.files);
const isTest = (file: string) => /(_test\.go|\.(test|spec)\.[a-z]+|(^|\/)test_[^/]+\.py)$/i.test(file);
const dirOf = (file: string) => file.split("/").slice(0, -1).join("/");

// An edge is "source -> target": a file for py/ts, a package directory for go.
const truth = new Set<string>();
const mine = new Set<string>();

if (kind === "go") {
  const packages = new Set([...indexed].filter((file) => !isTest(file)).map(dirOf));
  for (const [file, dirs] of Object.entries(truthRaw)) {
    if (!indexed.has(file)) continue;
    for (const dir of dirs) if (packages.has(dir)) truth.add(`${file} -> ${dir || "(root)"}`);
  }
  for (const file of indexed) {
    for (const target of graph.imports.get(file) ?? []) mine.add(`${file} -> ${dirOf(target) || "(root)"}`);
  }
} else {
  for (const [file, targets] of Object.entries(truthRaw)) {
    if (!indexed.has(file)) continue;
    for (const target of targets) if (indexed.has(target)) truth.add(`${file} -> ${target}`);
  }
  for (const file of indexed) {
    for (const target of graph.imports.get(file) ?? []) mine.add(`${file} -> ${target}`);
  }
}

const missed = [...truth].filter((edge) => !mine.has(edge)).sort();
const spurious = [...mine].filter((edge) => !truth.has(edge)).sort();
const correct = truth.size - missed.length;
const precision = mine.size ? correct / mine.size : 1;
const recall = truth.size ? correct / truth.size : 1;
const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

console.log(`\n${owner}/${repo} (${kind}): ${indexed.size} indexed files`);
console.log(`  ground-truth edges ${truth.size}   graph edges ${mine.size}   correct ${correct}`);
console.log(`  precision ${pct(precision)}   recall ${pct(recall)}   F1 ${pct(f1)}`);
const show = (title: string, edges: string[]) => {
  console.log(`\n${title} (${edges.length})`);
  for (const edge of edges.slice(0, 15)) console.log(`  ${edge}`);
  if (edges.length > 15) console.log(`  … ${edges.length - 15} more`);
};
show("MISSED: real edges the graph does not have", missed);
show("SPURIOUS: graph edges that are not real", spurious);

const out = resolve(here, "reports", `graph_check_${repo}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ owner, repo, kind, files: indexed.size, truthEdges: [...truth].sort(), truth: truth.size, graph: mine.size, correct, precision, recall, f1, missed, spurious }, null, 2));
console.log(`\nSaved ${out}`);
process.exit(0);
