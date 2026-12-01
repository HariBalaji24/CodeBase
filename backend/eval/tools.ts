/*
 * Runs one repository tool, or the whole agent, from the command line. The repository must
 * already be indexed.
 *
 *   npm run tools -- <owner> <repo> tree [dir]
 *   npm run tools -- <owner> <repo> search "JWT authentication logic"
 *   npm run tools -- <owner> <repo> symbol AuthService
 *   npm run tools -- <owner> <repo> refs AuthService.login
 *   npm run tools -- <owner> <repo> read src/auth/auth.service.ts [startLine] [endLine]
 *   npm run tools -- <owner> <repo> ask "How does login work?"     (the agent: the model picks the tools)
 */
import "dotenv/config";
import { answerWithAgent } from "../services/agent.service.ts";
import { findCycles, getDependencies } from "../services/graph.service.ts";
import { findReferences, findSymbol, getFileTree, readFile, searchCode } from "../services/tools.service.ts";

const [owner, repo, command, ...rest] = process.argv.slice(2);
const usage = () => {
  console.error('Usage: npm run tools -- <owner> <repo> <tree|search|symbol|refs|read|ask> [arguments]');
  process.exit(1);
};
if (!owner || !repo || !command) usage();

const first = rest[0] ?? "";
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));

try {
  switch (command) {
    case "tree": {
      const tree = await getFileTree(owner!, repo!, { path: first });
      console.log(tree.tree);
      console.log(`\n${tree.files} files`);
      break;
    }
    case "search": {
      const { results } = await searchCode(owner!, repo!, rest.join(" "));
      print({ results: results.map((hit) => ({ ...hit, content: `${hit.content.slice(0, 300)}${hit.content.length > 300 ? "…" : ""}` })) });
      break;
    }
    case "symbol":
      print(await findSymbol(owner!, repo!, first));
      break;
    case "refs":
      print(await findReferences(owner!, repo!, first));
      break;
    case "deps":
      print(await getDependencies(owner!, repo!, first));
      break;
    case "cycles":
      print(await findCycles(owner!, repo!));
      break;
    case "read": {
      const file = await readFile(owner!, repo!, first, {
        ...(rest[1] ? { startLine: Number(rest[1]) } : {}),
        ...(rest[2] ? { endLine: Number(rest[2]) } : {}),
      });
      const { content, ...info } = file;
      print(info);
      console.log(content.split("\n").map((line, i) => `${String(file.startLine + i).padStart(5)}  ${line}`).join("\n"));
      break;
    }
    case "ask": {
      const result = await answerWithAgent({
        owner: owner!,
        repo: repo!,
        query: rest.join(" "),
        onStep: (step) =>
          console.log(`  step ${step.step}  ${step.tool}(${JSON.stringify(step.args)})  ->  ${step.summary}  [${step.ms} ms]`),
      });
      console.log(`\nstopped: ${result.stopReason}   excerpts: ${result.hits.length}   time: ${result.timingsMs.total} ms`);
      if (result.llmError) console.log(`LLM error: ${result.llmError}`);
      if (result.citations) {
        console.log(`citations used: ${result.citations.usedIndices.join(", ") || "none"}   invalid: ${result.citations.invalidCitations.join(", ") || "none"}`);
      }
      console.log(`\n${result.answer ?? "(no answer: no LLM available)"}`);
      break;
    }
    default:
      usage();
  }
  process.exit(0);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
