import { retrievalConfig } from "../config/retrieval.config.ts";
import { embedQueries } from "./embedding.service.ts";
import { fetchRaw } from "./github.service.ts";
import { retrieveTopChunks } from "./retrieval.service.ts";
import { chromaRetrievalStore, getCorpusChunks, getIndexInfo, type ChunkRecord } from "./vectorstore.service.ts";

/*
 * The five repository tools the agent chooses between (agent.service.ts), also callable
 * directly (POST /repositories/:owner/:repo/tools/:tool, `npm run tools`).
 *
 *   searchCode      hybrid retrieval + reranking (the existing pipeline)
 *   readFile        a whole file or a line range
 *   findSymbol      where a function / class / interface / variable is declared
 *   findReferences  where a name is imported, called or used
 *   getFileTree     the directory structure
 *
 * Everything except readFile works from the chunks already in the index (their Tree-sitter
 * metadata: symbols, parent, type, line range). readFile downloads the file from GitHub at
 * the indexed commit, and rebuilds it from the chunks when that is not possible.
 */

// A bad argument (unknown file, empty name). Reported to the caller, not logged as a failure.
export class ToolInputError extends Error {}

const corpusOf = async (owner: string, repo: string): Promise<ChunkRecord[]> => {
  const chunks = await getCorpusChunks(owner, repo, retrievalConfig.bm25CorpusLimit);
  if (chunks.length === 0) throw new ToolInputError(`"${owner}/${repo}" has not been indexed yet.`);
  return chunks;
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isTestPath = (path: string) => /(^|\/)(tests?|__tests__|spec|e2e|fixtures?)\/|\.(test|spec)\.[a-z]+$/i.test(path);

/* ---------------------------------- searchCode ---------------------------------- */

export type CodeSearchResult = {
  id: string;
  file: string;
  symbol: string | null;
  symbols: string[];
  type: string | null;
  startLine: number;
  endLine: number;
  score: number;
  content: string;
};

export const searchCode = async (
  owner: string,
  repo: string,
  query: string,
  topK = 6,
): Promise<{ results: CodeSearchResult[] }> => {
  if (!query.trim()) throw new ToolInputError("query is required.");
  const { chunks } = await retrieveTopChunks(
    chromaRetrievalStore(owner, repo),
    query.trim(),
    (texts) => embedQueries(texts),
    { topK: Math.min(Math.max(Math.round(topK), 1), 20) },
  );
  return {
    results: chunks.map((chunk) => ({
      id: chunk.id,
      file: chunk.path,
      symbol: chunk.symbols[0] ?? null,
      symbols: chunk.symbols,
      type: chunk.chunkType,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      score: Number(chunk.rerankScore.toFixed(4)),
      content: chunk.content,
    })),
  };
};

/* ----------------------------------- readFile ----------------------------------- */

export type FileContent = {
  path: string;
  content: string;
  totalLines: number;
  // The lines `content` covers (1-based, inclusive).
  startLine: number;
  endLine: number;
  // "github": the real file at the indexed commit. "index": rebuilt from indexed chunks.
  source: "github" | "index";
  // False when rebuilt from chunks that do not cover every line (the gaps are blank).
  complete: boolean;
  // True when maxLines cut the requested range short.
  truncated: boolean;
};

const normalisePath = (path: string) => path.trim().replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "");

// Accepts a full path or an unambiguous ending of one ("auth.service.ts").
const resolvePath = (chunks: ChunkRecord[], requested: string): string | null => {
  const wanted = normalisePath(requested);
  const paths = [...new Set(chunks.map((chunk) => chunk.path))];
  if (paths.includes(wanted)) return wanted;
  const lower = wanted.toLowerCase();
  const matches = paths.filter((path) => {
    const candidate = path.toLowerCase();
    return candidate === lower || candidate.endsWith(`/${lower}`);
  });
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    throw new ToolInputError(`"${requested}" matches several files: ${matches.slice(0, 10).join(", ")}. Use the full path.`);
  }
  return null;
};

const fileCache = new Map<string, { lines: string[]; source: "github" | "index"; complete: boolean }>();
const FILE_CACHE_SIZE = 200;

const rebuildFromChunks = (chunks: ChunkRecord[], path: string) => {
  const lines: (string | undefined)[] = [];
  for (const chunk of chunks) {
    if (chunk.path !== path) continue;
    chunk.content.split("\n").forEach((line, offset) => {
      lines[chunk.startLine - 1 + offset] ??= line;
    });
  }
  if (lines.length === 0) return null;
  let complete = true;
  const filled = Array.from(lines, (line) => {
    if (line === undefined) complete = false;
    return line ?? "";
  });
  return { lines: filled, source: "index" as const, complete };
};

const loadFile = async (owner: string, repo: string, path: string, chunks: ChunkRecord[]) => {
  const commitSha = (await getIndexInfo(owner, repo))?.commitSha ?? null;
  const key = `${owner}/${repo}@${commitSha ?? "index"}:${path}`;
  const cached = fileCache.get(key);
  if (cached) return cached;

  let file: { lines: string[]; source: "github" | "index"; complete: boolean } | null = null;
  if (commitSha) {
    try {
      const text = (await fetchRaw(owner, repo, commitSha, path)).toString("utf8");
      file = { lines: text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"), source: "github", complete: true };
    } catch (error) {
      console.warn(`[tools] readFile falls back to indexed chunks for ${path}: ${(error as Error).message}`);
    }
  }
  file ??= rebuildFromChunks(chunks, path);
  if (!file) return null;

  if (fileCache.size >= FILE_CACHE_SIZE) fileCache.delete(fileCache.keys().next().value!);
  fileCache.set(key, file);
  return file;
};

export const readFile = async (
  owner: string,
  repo: string,
  requestedPath: string,
  { startLine, endLine, maxLines }: { startLine?: number | undefined; endLine?: number | undefined; maxLines?: number | undefined } = {},
): Promise<FileContent> => {
  if (!requestedPath?.trim()) throw new ToolInputError("path is required.");
  const chunks = await corpusOf(owner, repo);
  // A path that is not in the index may still exist in the repository (skipped file types).
  const path = resolvePath(chunks, requestedPath) ?? normalisePath(requestedPath);
  const file = await loadFile(owner, repo, path, chunks);
  if (!file) throw new ToolInputError(`File not found: ${requestedPath}. Use getFileTree to see the available paths.`);

  const totalLines = file.lines.length;
  const first = Math.min(Math.max(Math.round(Number(startLine) || 1), 1), totalLines);
  const wantedLast = Math.min(Math.max(Math.round(Number(endLine) || totalLines), first), totalLines);
  const last = maxLines && maxLines > 0 ? Math.min(wantedLast, first + maxLines - 1) : wantedLast;

  return {
    path,
    content: file.lines.slice(first - 1, last).join("\n"),
    totalLines,
    startLine: first,
    endLine: last,
    source: file.source,
    complete: file.complete,
    truncated: last < wantedLast,
  };
};

/* ---------------------------------- findSymbol ---------------------------------- */

export type SymbolDefinition = {
  symbol: string;
  type: string;
  file: string;
  // The line the declaration starts on, then the indexed chunk that contains it.
  line: number;
  startLine: number;
  endLine: number;
  parent: string | null;
  signature: string;
  chunkId: string;
};

// "AuthService.login" -> parent AuthService, name login. Also accepts "#" and "::".
const splitSymbolName = (symbolName: string) => {
  const parts = symbolName.trim().replace(/\(\)$/, "").split(/\.|#|::/).filter(Boolean);
  return { name: parts[parts.length - 1] ?? "", parent: parts.length > 1 ? parts[parts.length - 2]! : null };
};

const DECLARATION_KEYWORDS =
  "class|interface|type|enum|function|def|fn|func|struct|trait|impl|module|namespace|const|let|var|val|async|public|private|protected|static|export|abstract|readonly|get|set";

// Tests whether a line declares `name` (rather than using it).
const declarationMatcher = (name: string) => {
  const escaped = escapeRegExp(name);
  const keyworded = new RegExp(`\\b(${DECLARATION_KEYWORDS})\\b[^\\n=(]*?(^|[^\\w$.])${escaped}(?![\\w$])`);
  // A method or property with no keyword: `login(email) {`, `login = async () =>`, `login: () =>`.
  const bare = new RegExp(`^\\s*(async\\s+|\\*\\s*)?${escaped}\\s*(<[^>]*>)?\\s*[(=:]`);
  return { keyworded, bare, any: (line: string) => keyworded.test(line) || (bare.test(line) && !/;\s*$/.test(line)) };
};

// The line inside a chunk where `name` is declared.
const declarationIn = (chunk: ChunkRecord, name: string): { line: number; text: string } | null => {
  const { keyworded, bare } = declarationMatcher(name);
  const lines = chunk.content.split("\n");
  let index = lines.findIndex((line) => keyworded.test(line));
  if (index === -1) index = lines.findIndex((line) => bare.test(line));
  return index === -1 ? null : { line: chunk.startLine + index, text: lines[index]!.trim().slice(0, 200) };
};

const KIND_FROM_KEYWORD: Array<[RegExp, string]> = [
  [/\bclass\b/, "class"],
  [/\binterface\b/, "interface"],
  [/\benum\b/, "enum"],
  [/\b(struct|trait)\b/, "class"],
  [/\btype\b/, "type"],
  [/\b(function|def|fn|func)\b/, "function"],
];

const kindOf = (chunk: ChunkRecord, name: string, text: string): string => {
  const before = text.slice(0, Math.max(text.indexOf(name), 0));
  const member = Boolean(chunk.parentSymbol && chunk.parentSymbol !== name);
  for (const [pattern, kind] of KIND_FROM_KEYWORD) {
    if (pattern.test(before)) return kind === "function" && member ? "method" : kind;
  }
  if (chunk.parentSymbol && chunk.parentSymbol !== name) return /[(]/.test(text) ? "method" : chunk.chunkType ?? "property";
  if (/=\s*(async\s*)?(\(|function\b|[\w$]+\s*=>)/.test(text)) return "function";
  if (/\b(const|let|var|val)\b/.test(before)) return chunk.chunkType === "function" ? "function" : "variable";
  return chunk.chunkType ?? "other";
};

export const findSymbol = async (
  owner: string,
  repo: string,
  symbolName: string,
  limit = 10,
): Promise<{ symbol: string; definitions: SymbolDefinition[]; suggestions: string[] }> => {
  const { name, parent: wantedParent } = splitSymbolName(symbolName ?? "");
  if (!name) throw new ToolInputError("symbolName is required.");
  const chunks = await corpusOf(owner, repo);

  const collect = (same: (a: string, b: string) => boolean, parent: string | null) => {
    const found = new Map<string, SymbolDefinition>();
    for (const chunk of chunks) {
      if (chunk.chunkType === "doc") continue;
      const declared = chunk.symbols.find((symbol) => same(symbol, name));
      if (!declared) continue;
      if (parent && !(chunk.parentSymbol && same(chunk.parentSymbol, parent)) && !chunk.symbols.some((s) => same(s, parent))) {
        continue;
      }
      const declaration = declarationIn(chunk, declared);
      // A later part of a split declaration carries the name but not the declaration line.
      if (!declaration) continue;
      const key = `${chunk.path}:${declaration.line}`;
      if (found.has(key)) continue;
      const type = kindOf(chunk, declared, declaration.text);
      // A long declaration is indexed as several chunks. A class runs to its last member's
      // chunk; a long function to the last chunk that holds nothing but its continuation.
      const container = type === "class" || type === "interface";
      const endLine = chunks.reduce(
        (end, other) =>
          other.path === chunk.path &&
          other.startLine > chunk.startLine &&
          (container
            ? other.parentSymbol === declared
            : other.symbols.length === 1 && other.symbols[0] === declared && !declarationIn(other, declared))
            ? Math.max(end, other.endLine)
            : end,
        chunk.endLine,
      );
      found.set(key, {
        symbol: declared,
        type,
        file: chunk.path,
        line: declaration.line,
        startLine: chunk.startLine,
        endLine,
        parent: chunk.parentSymbol && chunk.parentSymbol !== declared ? chunk.parentSymbol : null,
        signature: declaration.text,
        chunkId: chunk.id,
      });
    }
    return [...found.values()];
  };

  const exact = (a: string, b: string) => a === b;
  const anyCase = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  let definitions = collect(exact, wantedParent);
  if (definitions.length === 0) definitions = collect(anyCase, wantedParent);
  // "AuthService.login" when login is declared elsewhere: the class was a guess, so show
  // every declaration of the name (each row says which class it belongs to).
  if (definitions.length === 0 && wantedParent) definitions = collect(exact, null);
  // Production code before tests.
  definitions.sort((a, b) => Number(isTestPath(a.file)) - Number(isTestPath(b.file)) || a.file.localeCompare(b.file));
  // Nothing declared under this name: offer declared names that differ by a plural or contain it
  // (UserService -> UsersService), so the next call can use the right one.
  let suggestions: string[] = [];
  if (definitions.length === 0) {
    const stem = (s: string) => s.toLowerCase().replace(/s(?=service|controller|module|repository|store)/g, "");
    const wanted = stem(name);
    const declared = new Set<string>();
    for (const chunk of chunks) {
      if (chunk.chunkType === "doc") continue;
      for (const symbol of chunk.symbols) {
        const s = stem(symbol);
        if (symbol !== name && s.length >= 4 && (s === wanted || s.includes(wanted))) declared.add(symbol);
      }
    }
    suggestions = [...declared].sort((a, b) => a.length - b.length).slice(0, 5);
  }
  return { symbol: symbolName.trim(), definitions: definitions.slice(0, limit), suggestions };
};

/* -------------------------------- findReferences -------------------------------- */

export type Relationship = "defines" | "imports" | "extends" | "injects" | "calls" | "uses";

export type SymbolReference = {
  file: string;
  line: number;
  relationship: Relationship;
  text: string;
  // The declaration the line sits in, when the index knows it.
  within: string | null;
};

const RELATIONSHIP_ORDER: Relationship[] = ["defines", "imports", "extends", "injects", "calls", "uses"];
const IMPORT_LINE = /^\s*(import\b|from\s+\S+\s+import\b|export\s+(\*|\{[^}]*\})\s+from\b|use\s|#include\b|using\s)|\brequire\s*\(/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;

/*
 * Textual references: every line where the name appears as a whole word, classified by how it
 * is used on that line. Names are matched, not types, so "AuthService.login" finds every
 * `login` reference, with the ones that also mention `AuthService` nearby listed first.
 */
export const findReferences = async (
  owner: string,
  repo: string,
  symbolName: string,
  limit = 60,
): Promise<{ symbol: string; total: number; truncated: boolean; references: SymbolReference[]; note?: string }> => {
  const { name, parent } = splitSymbolName(symbolName ?? "");
  if (!name) throw new ToolInputError("symbolName is required.");
  const chunks = await corpusOf(owner, repo);

  const escaped = escapeRegExp(name);
  const word = new RegExp(`(^|[^\\w$])${escaped}(?![\\w$])`);
  const call = new RegExp(`(^|[^\\w$])${escaped}\\s*(<[^<>()]*>)?\\s*\\(`);
  const inherits = new RegExp(`\\b(extends|implements)\\b[^{]*[^\\w$]${escaped}(?![\\w$])`);
  const injection = new RegExp(`^\\s*(?:(?:private|public|protected|readonly)\\s+)+[\\w$]+\\??\\s*:\\s*${escaped}(?![\\w$])`);

  const declaration = declarationMatcher(name);
  const qualified = parent ? new RegExp(`${escapeRegExp(parent)}\\??\\.${escaped}(?![\\w$])`, "i") : null;
  const mentionsParent = parent ? new RegExp(escapeRegExp(parent), "i") : null;

  const seen = new Map<string, SymbolReference & { related: number }>();
  for (const chunk of chunks) {
    if (chunk.chunkType === "doc" || !chunk.content.includes(name)) continue;
    const declares = chunk.symbols.includes(name);
    // 1 when the chunk belongs to or mentions the parent; 2 (below) when the line itself
    // reads `parent.name` in any case, e.g. `authService.login(`.
    const nearParent = !parent ? 0 : chunk.parentSymbol === parent || mentionsParent!.test(chunk.content) ? 1 : 0;
    chunk.content.split("\n").forEach((text, offset) => {
      if (!word.test(text) || COMMENT_LINE.test(text)) return;
      const line = chunk.startLine + offset;
      const key = `${chunk.path}:${line}`;
      const related = qualified?.test(text) ? 2 : nearParent;
      const relationship: Relationship =
        // A small class is one chunk that lists only the class name, so its methods are
        // recognised by the line: a keyword before the name, or `name(...) {`.
        // `private readonly usersService: UsersService,` receives the symbol; it does not declare it.
        injection.test(text)
          ? "injects"
          : declaration.keyworded.test(text) || (declaration.bare.test(text) && (declares ? !/;\s*$/.test(text) : /\{\s*$/.test(text)))
          ? "defines"
          : IMPORT_LINE.test(text)
            ? "imports"
            : inherits.test(text)
              ? "extends"
              : call.test(text)
                ? "calls"
                : "uses";
      const existing = seen.get(key);
      // Overlapping chunks report the same line twice; keep the more specific reading.
      if (existing && RELATIONSHIP_ORDER.indexOf(existing.relationship) <= RELATIONSHIP_ORDER.indexOf(relationship)) return;
      seen.set(key, {
        file: chunk.path,
        line,
        relationship,
        text: text.trim().slice(0, 200),
        within: chunk.symbols.find((symbol) => symbol !== name) ?? chunk.parentSymbol ?? null,
        related,
      });
    });
  }

  const all = [...seen.values()].sort(
    (a, b) =>
      b.related - a.related ||
      RELATIONSHIP_ORDER.indexOf(a.relationship) - RELATIONSHIP_ORDER.indexOf(b.relationship) ||
      Number(isTestPath(a.file)) - Number(isTestPath(b.file)) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line,
  );
  return {
    symbol: symbolName.trim(),
    total: all.length,
    truncated: all.length > limit,
    references: all.slice(0, limit).map(({ related: _related, ...reference }) => reference),
    ...(parent
      ? { note: `Matched by the name "${name}" (types are not resolved); lines near "${parent}" are listed first.` }
      : {}),
  };
};

/* ---------------------------------- getFileTree --------------------------------- */

type TreeNode = { dirs: Map<string, TreeNode>; files: string[] };

const countFiles = (node: TreeNode): number =>
  node.files.length + [...node.dirs.values()].reduce((sum, dir) => sum + countFiles(dir), 0);

const renderTree = (node: TreeNode, maxDepth: number, depth = 0, prefix = ""): string[] => {
  const dirs = [...node.dirs.entries()].sort(([a], [b]) => a.localeCompare(b));
  const entries: Array<{ label: string; child?: TreeNode }> = [
    ...dirs.map(([name, child]) =>
      depth + 1 >= maxDepth && countFiles(child) > 0
        ? { label: `${name}/ (${countFiles(child)} files)` }
        : { label: `${name}/`, child },
    ),
    ...[...node.files].sort().map((name) => ({ label: name })),
  ];
  return entries.flatMap((entry, index) => {
    const last = index === entries.length - 1;
    const line = `${prefix}${last ? "└── " : "├── "}${entry.label}`;
    return entry.child
      ? [line, ...renderTree(entry.child, maxDepth, depth + 1, `${prefix}${last ? "    " : "│   "}`)]
      : [line];
  });
};

// The indexed files as a directory tree. With maxEntries, deep directories are collapsed to
// "dir/ (N files)" until the tree fits; pass `path` to open one of them.
export const getFileTree = async (
  owner: string,
  repo: string,
  { path = "", maxEntries }: { path?: string; maxEntries?: number } = {},
): Promise<{ root: string; files: number; tree: string; collapsed: boolean }> => {
  const chunks = await corpusOf(owner, repo);
  const root = normalisePath(path).replace(/\/+$/, "");
  const paths = [...new Set(chunks.map((chunk) => chunk.path))].filter(
    (file) => !root || file === root || file.startsWith(`${root}/`),
  );
  if (paths.length === 0) throw new ToolInputError(`No indexed files under "${path}".`);

  const top: TreeNode = { dirs: new Map(), files: [] };
  for (const file of paths) {
    const parts = (root ? file.slice(root.length).replace(/^\//, "") || file.split("/").pop()! : file).split("/");
    let node = top;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir)!;
    }
    node.files.push(parts[parts.length - 1]!);
  }

  let depth = 64;
  let lines = renderTree(top, depth);
  if (maxEntries && lines.length > maxEntries) {
    for (depth = 8; depth > 1; depth -= 1) {
      lines = renderTree(top, depth);
      if (lines.length <= maxEntries) break;
    }
    lines = lines.slice(0, maxEntries);
  }
  return {
    root: root ? `${root}/` : `${repo}/`,
    files: paths.length,
    tree: [root ? `${root}/` : `${repo}/`, ...lines].join("\n"),
    collapsed: depth < 64,
  };
};
