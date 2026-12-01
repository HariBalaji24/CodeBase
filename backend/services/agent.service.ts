import { retrievalConfig } from "../config/retrieval.config.ts";
import { validateCitations, type CitationReport } from "./citation.service.ts";
import {
  chatWithTools,
  generateAnswerFromContext,
  isLLMAvailable,
  type ChatMessage,
  type ToolCall,
  type ToolSchema,
} from "./llm.service.ts";
import { analyzeQuery } from "./queryAnalysis.service.ts";
import type { ContextEntry } from "./retrieval.service.ts";
import { ToolInputError, findReferences, findSymbol, getFileTree, readFile, searchCode } from "./tools.service.ts";
import { getDependencies } from "./graph.service.ts";
import { getCorpusChunks, type SearchHit } from "./vectorstore.service.ts";

/*
 * Agentic question answering. Instead of one fixed retrieval, the model is given five tools
 * and decides, turn by turn, which one to call based on the question and what it still needs:
 *
 *   question -> model -> tool call(s) -> results -> model -> ... -> "done"
 *            -> answer written from everything the tools returned, with [n] citations
 *
 * Each tool result is stored as a numbered excerpt. The investigation runs on a short prompt
 * (it is resent every turn); the answer is then written once, with the full answer prompt,
 * from those excerpts, so citations and their validation work exactly as in rag.service.ts.
 */

const MAX_STEPS = Math.min(Math.max(Number(process.env.AGENT_MAX_STEPS) || 6, 1), 12);
const MAX_CALLS_PER_STEP = 4;
// Characters of tool output kept as answer context, in total and per excerpt.
const EVIDENCE_BUDGET = Math.min(retrievalConfig.contextMaxChars, Number(process.env.AGENT_EVIDENCE_CHARS) || 15_000);
const EXCERPT_MAX_CHARS = 2_000;
const FILE_EXCERPT_MAX_CHARS = 4_500;
const READ_MAX_LINES = 120;
// Results per searchCode call: fewer than plain RAG, because the model can search again.
const SEARCH_TOP_K = 4;
const TREE_MAX_ENTRIES = 200;

const TOOLS: ToolSchema[] = [
  {
    type: "function",
    function: {
      name: "searchCode",
      description:
        "Search the repository by meaning and keywords (hybrid retrieval with reranking). Use for conceptual questions when you do not know the file or symbol name yet, e.g. \"JWT authentication logic\".",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "What to look for, in plain words or identifiers." } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "readFile",
      description: `Read a file, or a line range of it (at most ${READ_MAX_LINES} lines per call). Use when you know the file and need code that search results did not include.`,
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Repository-relative path, e.g. src/auth/auth.service.ts" },
          startLine: { type: "integer", description: "First line to read (1-based). Optional." },
          endLine: { type: "integer", description: "Last line to read. Optional." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "findSymbol",
      description:
        "Find where a function, class, interface, type or variable is declared, by exact name. Returns its file, lines and code. Use when the question or earlier results name a symbol.",
      parameters: {
        type: "object",
        properties: { symbolName: { type: "string", description: "e.g. AuthService or AuthService.login" } },
        required: ["symbolName"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "findReferences",
      description:
        "Find where a symbol is imported, called, extended or used across the repository. Use for \"who calls X\", \"what breaks if I change X\" and to follow a flow to its callers.",
      parameters: {
        type: "object",
        properties: { symbolName: { type: "string", description: "e.g. login or AuthService.login" } },
        required: ["symbolName"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getDependencies",
      description:
        "Dependency graph of one file: the files it imports, the files that import it, and every file that is transitively affected if it changes (with import distance). Use for \"what depends on X\", \"what breaks if I change X\", \"how are these modules connected\".",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Repository-relative file path, e.g. src/users/users.service.ts" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getFileTree",
      description:
        "Show the repository's directory structure. Use for architecture or \"where does X live\" questions, or to find a path to read.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Only this directory, e.g. src/auth. Optional." } },
      },
    },
  },
];

const INVESTIGATION_PROMPT = `
You are investigating a source code repository to answer a developer's question. You cannot see the repository; you learn about it only by calling tools.

Each turn, decide what you still need to know and call the tool that gets it:
- searchCode: you do not know where something is. Start here for conceptual questions. Search a name once; do not repeat it with small spelling changes.
- For "where is X used / every place X is used / who calls X": call findReferences with the exact name first, then readFile on the files that matter.
- findSymbol: you know a function / class / variable name and need its definition.
- findReferences: you need callers, importers or users of a symbol (flows, impact of a change).
- readFile: you know the file and need more of it than you have seen. Pass a line range when you can.
- getDependencies: you need the import graph of a file: what it imports, what imports it, and what a change to it would reach.
- getFileTree: you need the layout of the repository or a directory.

Rules:
- Tool results are numbered excerpts like [3]. They are kept; do not request the same thing twice.
- When a search shows a file that matters for the question (a service, strategy, controller, handler), read that file (readFile) or look up its symbol (findSymbol) instead of searching more variations of the same words.
- Follow the code: when a result calls a function you have not seen and it matters for the question, look it up.
- You may call several tools in one turn when they are independent.
- Stop as soon as the excerpts are enough to answer. Usually 2 to 4 calls are enough; you have at most ${MAX_STEPS} turns.
- When you are finished, reply with the single word DONE and nothing else. Do not write the answer; it is written afterwards from the excerpts.
`.trim();

export type AgentStep = {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  // One line for the UI / logs: what came back.
  summary: string;
  // Numbers of the excerpts this call produced.
  excerpts: number[];
  ok: boolean;
  ms: number;
};

type Evidence = ContextEntry & { content: string; score: number };

export type AgentResult = {
  mode: "agent";
  hits: SearchHit[];
  answer: string | null;
  llmAvailable: boolean;
  llmError: string | null;
  citations: CitationReport | null;
  steps: AgentStep[];
  // Why the investigation ended.
  stopReason: "done" | "max_steps" | "budget" | "no_tools" | "error" | "no_llm";
  timingsMs: { investigation: number; answer: number; total: number };
};

class EvidenceStore {
  readonly items: Evidence[] = [];
  private readonly byKey = new Map<string, number>();
  private chars = 0;

  get full() {
    return this.chars >= EVIDENCE_BUDGET;
  }

  // Returns the excerpt's number, or null when the budget is used up.
  add(item: Omit<Evidence, "index">, maxChars = EXCERPT_MAX_CHARS): number | null {
    const known = this.byKey.get(item.id);
    if (known) return known;
    if (this.full) return null;
    const content = item.content.length > maxChars ? `${item.content.slice(0, maxChars)}\n… (truncated)` : item.content;
    const index = this.items.length + 1;
    this.items.push({ ...item, content, index });
    this.byKey.set(item.id, index);
    this.chars += content.length;
    return index;
  }

  // Same layout as retrieval.service.ts buildContext, so the answer prompt reads it the same way.
  render(indices: number[]): string {
    return indices
      .map((index) => {
        const item = this.items[index - 1]!;
        return (
          `[${item.index}] File: ${item.path}\nLines: ${item.startLine}-${item.endLine}\nType: ${item.chunkType ?? "other"}` +
          (item.symbols.length > 0 ? `\nSymbols: ${item.symbols.join(", ")}` : "") +
          `\nCode:\n${item.content}`
        );
      })
      .join("\n\n---\n\n");
  }
}

type ToolOutcome = { text: string; summary: string; excerpts: number[] };

const BUDGET_NOTE = "\n\n(The excerpt budget is used up. Reply DONE.)";

const asString = (value: unknown) => (typeof value === "string" ? value : "");
const asLine = (value: unknown) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : undefined);

const runTool = async (
  owner: string,
  repo: string,
  name: string,
  args: Record<string, unknown>,
  evidence: EvidenceStore,
): Promise<ToolOutcome> => {
  switch (name) {
    case "searchCode": {
      const { results } = await searchCode(owner, repo, asString(args.query), SEARCH_TOP_K);
      const excerpts = results.flatMap(
        (hit) =>
          evidence.add({
            id: hit.id,
            path: hit.file,
            startLine: hit.startLine,
            endLine: hit.endLine,
            chunkType: hit.type,
            symbols: hit.symbols,
            content: hit.content,
            score: hit.score,
          }) ?? [],
      );
      return {
        text: results.length === 0 ? "No results. Try other words, or findSymbol with an exact name." : evidence.render(excerpts),
        summary: `${results.length} result${results.length === 1 ? "" : "s"}: ${[...new Set(results.map((hit) => hit.file))].slice(0, 4).join(", ")}`,
        excerpts,
      };
    }

    case "readFile": {
      const file = await readFile(owner, repo, asString(args.path), {
        startLine: asLine(args.startLine ?? args.start_line ?? args.line_start ?? args.start ?? args.from),
        endLine: asLine(args.endLine ?? args.end_line ?? args.line_end ?? args.end ?? args.to),
        maxLines: READ_MAX_LINES,
      });
      const index = evidence.add(
        {
          id: `file:${file.path}:${file.startLine}-${file.endLine}`,
          path: file.path,
          startLine: file.startLine,
          endLine: file.endLine,
          chunkType: "file",
          symbols: [],
          content: file.content,
          score: 1,
        },
        FILE_EXCERPT_MAX_CHARS,
      );
      const more = file.truncated || file.endLine < file.totalLines || file.startLine > 1;
      return {
        text:
          (index ? evidence.render([index]) : "") +
          `\n\n(${file.path} has ${file.totalLines} lines; shown ${file.startLine}-${file.endLine}.` +
          (more ? " Call readFile with startLine/endLine for another part." : "") +
          (file.complete ? ")" : " Rebuilt from the index; blank lines may be gaps.)"),
        summary: `${file.path} lines ${file.startLine}-${file.endLine} of ${file.totalLines}`,
        excerpts: index ? [index] : [],
      };
    }

    case "findSymbol": {
      const { definitions, suggestions } = await findSymbol(owner, repo, asString(args.symbolName));
      if (definitions.length === 0) {
        return {
          text:
            `No declaration named "${asString(args.symbolName)}" in the index.` +
            (suggestions.length ? ` Similar names that are declared: ${suggestions.join(", ")}. Try one of them.` : " Try searchCode."),
          summary: "not found",
          excerpts: [],
        };
      }
      const corpus = await getCorpusChunks(owner, repo, retrievalConfig.bm25CorpusLimit);
      const byId = new Map(corpus.map((chunk) => [chunk.id, chunk]));
      const excerpts: number[] = [];
      const lines = definitions.map((definition, position) => {
        const chunk = byId.get(definition.chunkId);
        // The code of the first three declarations; the rest are listed by location only.
        const index =
          chunk && position < 3
            ? evidence.add({
                id: chunk.id,
                path: chunk.path,
                startLine: chunk.startLine,
                endLine: chunk.endLine,
                chunkType: chunk.chunkType,
                symbols: chunk.symbols,
                content: chunk.content,
                score: 1,
              })
            : null;
        if (index) excerpts.push(index);
        return (
          `${definition.symbol} (${definition.type}${definition.parent ? ` of ${definition.parent}` : ""}) ` +
          `declared at ${definition.file}:${definition.line}` +
          (index ? ` -> excerpt [${index}]` : ` (lines ${definition.startLine}-${definition.endLine}; readFile to see it)`)
        );
      });
      return {
        text: `${lines.join("\n")}\n\n${evidence.render([...new Set(excerpts)])}`,
        summary: definitions.slice(0, 3).map((d) => `${d.type} at ${d.file}:${d.line}`).join("; "),
        excerpts: [...new Set(excerpts)],
      };
    }

    case "findReferences": {
      const symbolName = asString(args.symbolName);
      const result = await findReferences(owner, repo, symbolName, 40);
      if (result.references.length === 0) {
        return { text: `No references to "${symbolName}" in the index.`, summary: "no references", excerpts: [] };
      }
      const rows = result.references.map(
        (ref) => `${ref.file}:${ref.line}  ${ref.relationship}${ref.within ? ` (in ${ref.within})` : ""}  ${ref.text}`,
      );
      const content =
        rows.join("\n") +
        (result.truncated ? `\n… ${result.total - result.references.length} more not shown` : "") +
        (result.note ? `\n${result.note}` : "");
      const index = evidence.add(
        {
          id: `refs:${symbolName}`,
          path: `References to ${symbolName}`,
          startLine: 1,
          endLine: rows.length,
          chunkType: "references",
          symbols: [symbolName],
          content,
          score: 1,
        },
        FILE_EXCERPT_MAX_CHARS,
      );
      const counts = new Map<string, number>();
      for (const ref of result.references) counts.set(ref.relationship, (counts.get(ref.relationship) ?? 0) + 1);
      return {
        text:
          (index ? evidence.render([index]) : content) +
          "\n\n(Each row is file:line, how the name is used there, and the line. readFile around a row to see its code.)",
        summary: `${result.total} reference${result.total === 1 ? "" : "s"} (${[...counts].map(([k, n]) => `${n} ${k}`).join(", ")})`,
        excerpts: index ? [index] : [],
      };
    }

    case "getDependencies": {
      const dep = await getDependencies(owner, repo, asString(args.path));
      const list = (title: string, items: string[]) => (items.length ? `${title}:\n${items.map((i) => `  ${i}`).join("\n")}` : `${title}: none`);
      const content = [
        `Dependency graph of ${dep.file}`,
        list("Imports (files)", dep.imports),
        list("Imported by (files)", dep.importedBy),
        list("External packages", dep.external),
        ...[...new Set(dep.impacted.map((i) => i.distance))]
          .sort((x, y) => x - y)
          .map((distance) =>
            list(
              `Affected at distance ${distance} (${distance === 1 ? "imports the file directly" : `${distance} import hops`})`,
              dep.impacted.filter((i) => i.distance === distance).map((i) => `${i.file}  (via ${i.via})`),
            ),
          ),
        `Affected in total: ${dep.impactedTotal} file${dep.impactedTotal === 1 ? "" : "s"}${dep.impactedTotal > dep.impacted.length ? ` (${dep.impacted.length} listed above)` : ""}`,
      ].join("\n");
      const index = evidence.add(
        {
          id: `deps:${dep.file}`,
          path: `Dependency graph of ${dep.file}`,
          startLine: 1,
          endLine: content.split("\n").length,
          chunkType: "dependencies",
          symbols: [],
          content,
          score: 1,
        },
        FILE_EXCERPT_MAX_CHARS,
      );
      return {
        text: index ? evidence.render([index]) : content,
        summary: `${dep.imports.length} imports, ${dep.importedBy.length} importers, ${dep.impactedTotal} affected`,
        excerpts: index ? [index] : [],
      };
    }

    case "getFileTree": {
      const tree = await getFileTree(owner, repo, { path: asString(args.path), maxEntries: TREE_MAX_ENTRIES });
      const lines = tree.tree.split("\n").length;
      const index = evidence.add(
        {
          id: `tree:${tree.root}`,
          path: `File tree of ${tree.root}`,
          startLine: 1,
          endLine: lines,
          chunkType: "tree",
          symbols: [],
          content: tree.tree,
          score: 1,
        },
        FILE_EXCERPT_MAX_CHARS,
      );
      return {
        text:
          (index ? evidence.render([index]) : tree.tree) +
          (tree.collapsed ? "\n\n(Large directories are collapsed; call getFileTree with `path` to open one.)" : ""),
        summary: `${tree.files} files under ${tree.root}`,
        excerpts: index ? [index] : [],
      };
    }

    default:
      throw new ToolInputError(`Unknown tool "${name}". Available: ${TOOLS.map((tool) => tool.function.name).join(", ")}.`);
  }
};

const parseArgs = (call: ToolCall): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(call.function.arguments || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new ToolInputError("The arguments were not valid JSON.");
  }
};

export const answerWithAgent = async ({
  owner,
  repo,
  query,
  onStep,
}: {
  owner: string;
  repo: string;
  query: string;
  onStep?: (step: AgentStep) => void;
}): Promise<AgentResult> => {
  const startedAt = Date.now();
  const evidence = new EvidenceStore();
  const steps: AgentStep[] = [];
  let stopReason: AgentResult["stopReason"] = isLLMAvailable() ? "max_steps" : "no_llm";
  let llmError: string | null = null;

  const execute = async (step: number, name: string, args: Record<string, unknown>): Promise<string> => {
    const began = Date.now();
    let outcome: ToolOutcome;
    let ok = true;
    try {
      outcome = await runTool(owner, repo, name, args, evidence);
    } catch (error) {
      ok = false;
      if (!(error instanceof ToolInputError)) console.error(`[agent] ${name} failed:`, error);
      const message = error instanceof Error ? error.message : "The tool failed.";
      outcome = { text: `Error: ${message}`, summary: message, excerpts: [] };
    }
    const record: AgentStep = { step, tool: name, args, summary: outcome.summary, excerpts: outcome.excerpts, ok, ms: Date.now() - began };
    steps.push(record);
    onStep?.(record);
    return outcome.text + (evidence.full ? BUDGET_NOTE : "");
  };

  if (isLLMAvailable()) {
    const messages: ChatMessage[] = [
      { role: "system", content: INVESTIGATION_PROMPT },
      { role: "user", content: `Repository: ${owner}/${repo}\n\nQuestion:\n${query}` },
    ];
    const called = new Set<string>();

    try {
      for (let step = 1; step <= MAX_STEPS; step += 1) {
        const reply = await chatWithTools(messages, TOOLS, { maxTokens: 2_048, timeoutMs: 60_000 });
        if (reply.toolCalls.length === 0) {
          stopReason = steps.length === 0 ? "no_tools" : "done";
          break;
        }
        messages.push({ role: "assistant", content: reply.content, tool_calls: reply.toolCalls });

        for (const [position, call] of reply.toolCalls.entries()) {
          let result: string;
          // Searches that differ only in case or punctuation ("UsersService", "usersService.") count as one.
          const parsed = parseArgs(call);
          const signature =
            call.function.name === "searchCode"
              ? `searchCode:${asString(parsed.query).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`
              : `${call.function.name}:${call.function.arguments}`;
          if (position >= MAX_CALLS_PER_STEP) {
            result = `Skipped: at most ${MAX_CALLS_PER_STEP} tool calls per turn.`;
          } else if (called.has(signature)) {
            result = "You already made this call (or one that differs only in case or punctuation); its result is above. Use findReferences / findSymbol / readFile for more, or reply DONE.";
          } else {
            called.add(signature);
            try {
              result = await execute(step, call.function.name, parseArgs(call));
            } catch (error) {
              result = `Error: ${(error as Error).message}`;
            }
          }
          messages.push({ role: "tool", tool_call_id: call.id, content: result });
        }

        if (evidence.full) {
          stopReason = "budget";
          break;
        }
      }
    } catch (error) {
      // The investigation could not continue (every model failed). What was gathered so far
      // is still used; with nothing gathered, a plain search below takes its place.
      stopReason = "error";
      llmError = error instanceof Error ? error.message : "The LLM request failed.";
      console.warn(`[agent] investigation stopped: ${llmError}`);
    }
  }

  // The model called no tool, or failed before calling one: fall back to one search.
  if (evidence.items.length === 0) await execute(steps.length + 1, "searchCode", { query });
  const investigationMs = Date.now() - startedAt;

  let answer: string | null = null;
  let citations: CitationReport | null = null;
  const answerStartedAt = Date.now();
  if (isLLMAvailable()) {
    try {
      const analysis = analyzeQuery(query);
      const raw = await generateAnswerFromContext(
        query,
        evidence.render(evidence.items.map((item) => item.index)),
        evidence.items.length,
        { multiStep: analysis.subQueries.length >= 2 || analysis.crossBoundary },
      );
      const validated = validateCitations(
        raw,
        evidence.items,
        new Map(evidence.items.map((item) => [item.id, item.content])),
      );
      answer = validated.answer;
      citations = validated.report;
      llmError = null;
    } catch (error) {
      llmError = error instanceof Error ? error.message : "The LLM request failed.";
    }
  }

  return {
    mode: "agent",
    hits: evidence.items.map((item) => ({
      id: item.id,
      path: item.path,
      startLine: item.startLine,
      endLine: item.endLine,
      content: item.content,
      score: item.score,
    })),
    answer,
    llmAvailable: isLLMAvailable(),
    llmError,
    citations,
    steps,
    stopReason,
    timingsMs: { investigation: investigationMs, answer: Date.now() - answerStartedAt, total: Date.now() - startedAt },
  };
};
