/*
 * Runs the agent on the module's acceptance questions and checks its completion criteria:
 * tool use, multi-step investigations, cited evidence with file paths and line numbers, and
 * admitting when the repository does not contain the answer.
 *
 *   npm run agent-check -- <owner> <repo> [--only 1,3] [--pause-ms 20000] [--dep-file path/to/file]
 *
 * --dep-file adds a dependency question about that file. Its expected answer comes from the
 * dependency graph itself: the answer must name at least 80% of the files that import it.
 *
 * The repository must be indexed. Needs an LLM key (Groq / OpenRouter); the free tiers are
 * small, so questions run one after another with a pause.
 */
import "dotenv/config";
import { answerWithAgent } from "../services/agent.service.ts";
import { getDependencies } from "../services/graph.service.ts";

const args = process.argv.slice(2);
const [owner, repo] = args.filter((a) => !a.startsWith("--"));
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (!owner || !repo) {
  console.error("Usage: npm run agent-check -- <owner> <repo> [--only 1,3] [--pause-ms N]");
  process.exit(1);
}

type Check = { id: number; question: string; expectNotFound?: boolean; expectFiles?: string[] };
const CHECKS: Check[] = [
  { id: 1, question: "Explain how login works from the frontend to the backend." },
  { id: 2, question: "Find every place where the UserService is used." },
  { id: 3, question: "Explain how JWT tokens are generated and validated." },
  { id: 4, question: "What happens when a user logs out?" },
  { id: 5, question: "Which files participate in user registration?" },
  { id: 6, question: "How does this repository implement GraphQL subscriptions over Redis streams?", expectNotFound: true },
];
const NOT_FOUND = /\b(not found|no (code|evidence|implementation|excerpt)|does not (contain|implement|include)|do not (contain|show)|not (present|established|shown|implemented)|there is no)\b/i;

const depFile = option("dep-file");
if (depFile) {
  const dep = await getDependencies(owner!, repo!, depFile);
  if (dep.importedBy.length === 0) {
    console.error(`${depFile} has no importers in the index, so it cannot test a dependency question.`);
    process.exit(1);
  }
  CHECKS.push({
    id: 100,
    question: `Which files directly import ${depFile}, and what else would be affected if I change it?`,
    expectFiles: dep.importedBy,
  });
}

const only = option("only")?.split(",").map(Number);
const pauseMs = Number(option("pause-ms") ?? 15_000);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const rows: string[] = [];
let passed = 0;
let ran = 0;
for (const check of CHECKS.filter((c) => !only || only.includes(c.id))) {
  ran += 1;
  console.log(`\n[${check.id}] ${check.question}`);
  const result = await answerWithAgent({ owner: owner!, repo: repo!, query: check.question });
  const tools = result.steps.map((s) => s.tool);
  const distinct = new Set(tools);
  const answer = result.answer ?? "";
  const cited = [...answer.matchAll(/\[(\d+)\]/g)].length;
  const invalid = result.citations?.invalidCitations.length ?? 0;
  // A line-numbered citation: the answer text or the cited excerpts expose "file:start-end".
  const withLines = result.hits.filter((hit) => hit.startLine > 0 && hit.endLine >= hit.startLine).length;

  const problems: string[] = [];
  if (!result.answer) problems.push(`no answer (${result.llmError ?? result.stopReason})`);
  if (!check.expectNotFound && tools.length < 2) problems.push("fewer than 2 tool calls");
  if (result.answer && !check.expectNotFound && cited === 0) problems.push("answer has no citations");
  if (invalid > 0) problems.push(`${invalid} invalid citation(s)`);
  if (check.expectNotFound && result.answer && !NOT_FOUND.test(answer)) problems.push("did not say the repository lacks this");
  if (check.expectFiles && result.answer) {
    const named = check.expectFiles.filter((file) => answer.includes(file) || answer.includes(file.split("/").pop()!));
    const recall = named.length / check.expectFiles.length;
    console.log(`   dependency recall: ${named.length}/${check.expectFiles.length} importers named`);
    if (recall < 0.8) problems.push(`named ${named.length} of ${check.expectFiles.length} importers`);
  }
  const ok = problems.length === 0;
  if (ok) passed += 1;

  rows.push(
    `| ${check.id} | ${tools.length} (${[...distinct].join(", ") || "-"}) | ${result.stopReason} | ${cited} | ${invalid} | ${withLines} | ${Math.round(result.timingsMs.total / 1000)} s | ${ok ? "PASS" : "FAIL: " + problems.join("; ")} |`,
  );
  result.steps.forEach((s) => console.log(`   step ${s.step} ${s.tool}(${JSON.stringify(s.args).slice(0, 90)}) -> ${s.summary.slice(0, 110)}`));
  if (result.answer) console.log(`\n${result.answer.slice(0, 1800)}${result.answer.length > 1800 ? "\n…" : ""}`);
  if (check !== CHECKS.at(-1)) await sleep(pauseMs);
}

console.log("\n| Q | Tool calls | Stop reason | Citations | Invalid | Excerpts with lines | Time | Result |\n|---|---|---|---|---|---|---|---|");
console.log(rows.join("\n"));
console.log(`\n${passed}/${ran} passed`);
process.exit(passed === ran ? 0 : 1);
