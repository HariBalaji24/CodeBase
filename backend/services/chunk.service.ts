import path from "node:path";
import { Parser, Language } from "web-tree-sitter";
import { getWasmPath } from "tree-sitter-wasm";
import type { RepoFile } from "./unzip.service.ts";

/*
 * Structure-aware chunking (v2).
 *
 * Goal: every meaningful line of a file ends up in exactly one chunk, each chunk is a
 * coherent unit of code or prose, and no chunk is so large that the embedding model or the
 * answer context truncates it.
 *
 *   1. Parse the file with tree-sitter when a grammar exists (most languages), otherwise use
 *      a heading-aware Markdown chunker or a paragraph chunker for plain text.
 *   2. Turn the top-level nodes into items: declarations (functions, classes, types, consts)
 *      keep their leading doc comments; other statements (imports, router.route(...),
 *      app.use(...), CSS rules, JSON keys ...) become "module" glue instead of being dropped.
 *   3. Split oversized items recursively along their own structure (class members, function
 *      statements, JSX children ...) into consecutive line ranges, falling back to line
 *      windows that prefer blank lines. Later parts repeat the signature in the embedding text
 *      and start with the last few lines of the part before them.
 *   4. Merge small neighbours and glue up to a size budget, so one-line helpers don't become
 *      noisy chunks of their own.
 *
 * This is the split-then-merge idea of cAST (structural chunking via the AST), adapted to keep
 * exact source line ranges for citations. Chunk content is always the original source lines.
 */

// ======================================================
// TYPES
// ======================================================

export type ChunkType =
  | "function"
  | "method"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "constant"
  | "module"
  | "doc"
  | "config"
  | "other";

type Scope = "global" | "class" | "function" | "block";

export type StructureChunk = {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  // What gets embedded: a short context header followed by the content.
  embeddingText: string;
  tokenCount: number;

  metadata: {
    scope: Scope;
    type: ChunkType;
    symbols: string[];
    parentSymbol?: string;
    language: string;
    exported: boolean;
    // Resolved repo-relative paths for relative imports, package names otherwise.
    imports: string[];
    part?: number;
    parts?: number;
  };
};

// ======================================================
// CONFIGURATION
// ======================================================

// Bump when chunk boundaries or embedding text change; stored with every index so an index
// built by an older chunker is re-built instead of silently reused.
export const CHUNKER_VERSION = 6;

export type ChunkerOptions = {
  // Hard ceiling for one chunk (characters of source, newlines included).
  maxChars: number;
  // Merge neighbours until a chunk reaches about this size.
  targetChars: number;
  // Anything smaller is merged into a neighbour when possible.
  minChars: number;
  // A later part of a split declaration starts with up to this many characters of the lines
  // just before it, so code cut at a part boundary is whole in one of the two parts. 0 = off.
  overlapChars: number;
  // Import statements are chunk content (merged into the file's first chunk when small)
  // instead of metadata only.
  includeImports: boolean;
};

const envInt = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
};

export const DEFAULT_CHUNKER_OPTIONS: ChunkerOptions = {
  maxChars: envInt("CHUNK_MAX_CHARS", 1600),
  targetChars: envInt("CHUNK_TARGET_CHARS", 1100),
  minChars: envInt("CHUNK_MIN_CHARS", 220),
  overlapChars: process.env.CHUNK_OVERLAP_CHARS === undefined ? 250 : Math.max(0, Number(process.env.CHUNK_OVERLAP_CHARS) || 0),
  includeImports: process.env.CHUNK_INCLUDE_IMPORTS !== "0",
};

const MAX_FILE_CHARS = 500_000;
// Large JSON/CSV files are almost always data (fixtures, dumps), not code to explain.
const MAX_DATA_FILE_CHARS = 40_000;
// Per file. Large modules (a Nest AppModule) import 50+ files; a lower cap silently drops edges
// from the dependency graph.
const MAX_IMPORTS = 200;
const MAX_HEADER_SYMBOLS = 6;

// Rough token estimate for code and prose (WordPiece/BPE average ~3.5 chars per token).
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3.5);

// ======================================================
// FILE FILTERING
// ======================================================

const EXCLUDED_PATHS = [
  /(^|\/)node_modules\//i,
  /(^|\/)\.git\//i,
  /(^|\/)dist\//i,
  /(^|\/)build\//i,
  /(^|\/)coverage\//i,
  /(^|\/)vendor\//i,
  /(^|\/)\.next\//i,
  /(^|\/)out\//i,
  /(^|\/)target\//i,
  /(^|\/)storybook-static\//i,
  /(^|\/)generated\//i,
  /(^|\/)__generated__\//i,
];

const EXCLUDED_FILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "composer.lock",
  "cargo.lock",
  "gemfile.lock",
  "poetry.lock",
  "pipfile.lock",
  "license",
  "license.md",
  "license.txt",
  ".gitignore",
  ".gitattributes",
]);

export function shouldSkipFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const fileName = normalized.split("/").pop()?.toLowerCase() || "";

  if (EXCLUDED_FILES.has(fileName)) return true;
  if (EXCLUDED_PATHS.some((pattern) => pattern.test(normalized))) return true;

  if (
    /\.(min|bundle|chunk)\.(js|css)$/i.test(fileName) ||
    /\.(map|lock|log|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf|zip)$/i.test(fileName)
  ) {
    return true;
  }

  return /\.(generated|g)\.(ts|js|tsx|jsx)$/i.test(fileName);
}

// ======================================================
// LANGUAGE DETECTION
// ======================================================

// Language name -> how the file is chunked. A tree-sitter grammar name means AST chunking.
const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ".ts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".kt": "kotlin",
  ".swift": "swift",
  ".scala": "scala",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".hpp": "cpp",
  ".cs": "c_sharp",
  ".php": "php",
  ".rb": "ruby",
  ".json": "json",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".toml": "toml",
  ".xml": "xml",
  ".html": "html",
  ".css": "css",
  ".scss": "css",
  ".vue": "vue",
  ".svelte": "svelte",
  ".sql": "sql",
  ".graphql": "graphql",
  ".prisma": "prisma",
  ".sh": "bash",
  ".md": "markdown",
  ".mdx": "markdown",
  ".txt": "text",
};

const LANGUAGE_BY_BASENAME: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "make",
  readme: "markdown",
  ".env.example": "text",
};

// Languages parsed with a tree-sitter grammar (name as published by tree-sitter-wasm).
const GRAMMARS: Record<string, string> = {
  typescript: "typescript",
  tsx: "tsx",
  javascript: "javascript",
  python: "python",
  go: "go",
  rust: "rust",
  java: "java",
  kotlin: "kotlin",
  swift: "swift",
  scala: "scala",
  c: "c",
  cpp: "cpp",
  c_sharp: "c_sharp",
  php: "php",
  ruby: "ruby",
  json: "json",
  yaml: "yaml",
  toml: "toml",
  xml: "xml",
  html: "html",
  css: "css",
  vue: "vue",
  svelte: "svelte",
  sql: "sql",
  graphql: "graphql",
  prisma: "prisma",
  bash: "bash",
  dockerfile: "dockerfile",
  make: "make",
};

const CONFIG_LANGUAGES = new Set(["json", "yaml", "toml", "xml", "dockerfile", "make"]);

export function getLanguageForFile(filePath: string): string | null {
  const fileName = (filePath.split(/[\\/]/).pop() || "").toLowerCase();
  if (LANGUAGE_BY_BASENAME[fileName]) return LANGUAGE_BY_BASENAME[fileName] ?? null;
  const index = fileName.lastIndexOf(".");
  if (index <= 0) return null;
  return LANGUAGE_BY_EXTENSION[fileName.slice(index)] ?? null;
}

// ======================================================
// TREE-SITTER
// ======================================================

let parserRuntimePromise: Promise<void> | null = null;
const languageCache = new Map<string, Promise<Language | null>>();

async function initializeRuntime(): Promise<void> {
  if (!parserRuntimePromise) {
    parserRuntimePromise = Parser.init().catch((error) => {
      parserRuntimePromise = null;
      throw error;
    });
  }
  return parserRuntimePromise;
}

async function loadLanguage(name: string): Promise<Language | null> {
  const grammar = GRAMMARS[name];
  if (!grammar) return null;

  let promise = languageCache.get(grammar);
  if (!promise) {
    promise = Language.load(getWasmPath(grammar as Parameters<typeof getWasmPath>[0])).catch((error) => {
      console.error(`Failed to load tree-sitter grammar "${grammar}":`, error);
      return null;
    });
    languageCache.set(grammar, promise);
  }
  return promise;
}

// ======================================================
// NODE CLASSIFICATION (covers the common grammars; unknown nodes become glue)
// ======================================================

const FUNCTION_TYPES = new Set([
  "function_declaration",
  "function_definition",
  "function_item",
  "function_signature",
  "generator_function_declaration",
  "function",
  "arrow_function",
  "function_expression",
  "generator_function",
  "method_declaration",
  "method_definition",
  "method",
  "singleton_method",
  "constructor_declaration",
  "abstract_method_signature",
]);

const METHOD_TYPES = new Set([
  "method_declaration",
  "method_definition",
  "method",
  "singleton_method",
  "constructor_declaration",
  "abstract_method_signature",
]);

const CLASS_TYPES = new Set([
  "class_declaration",
  "abstract_class_declaration",
  "class_definition",
  "class",
  "class_specifier",
  "struct_specifier",
  "struct_item",
  "struct_declaration",
  "union_item",
  "impl_item",
  "object_declaration",
  "record_declaration",
  "module", // ruby `module Foo`
]);

const INTERFACE_TYPES = new Set(["interface_declaration", "interface", "trait_item", "protocol_declaration"]);
const TYPE_TYPES = new Set(["type_alias_declaration", "type_definition", "type_item", "type_declaration"]);
const ENUM_TYPES = new Set(["enum_declaration", "enum", "enum_item", "enum_specifier"]);

// Containers whose members are processed like a file's top level when they are large.
const CONTAINER_TYPES = new Set([
  "internal_module", // TS namespace
  "module_declaration",
  "namespace_declaration",
  "namespace_definition",
  "file_scoped_namespace_declaration",
  "mod_item",
]);

const IMPORT_TYPES = new Set([
  "import_statement",
  "import_declaration",
  "import_from_statement",
  "future_import_statement",
  "use_declaration",
  "using_directive",
  "package_clause",
  "package_declaration",
  "import_header",
  "import_list",
  "preproc_include",
]);

const VARIABLE_TYPES = new Set([
  "lexical_declaration",
  "variable_declaration",
  "const_declaration",
  "var_declaration",
  "const_item",
  "static_item",
  "let_declaration",
]);

const COMMENT_TYPES = new Set(["comment", "line_comment", "block_comment", "html_comment"]);

const isComment = (node: any) => COMMENT_TYPES.has(node.type);

type Classified = { type: ChunkType; names: string[]; container?: boolean };

// ======================================================
// LINE BOOKKEEPING
// ======================================================

class SourceLines {
  readonly lines: string[];
  private readonly prefix: number[];

  constructor(source: string) {
    this.lines = source.split("\n");
    this.prefix = [0];
    for (const line of this.lines) this.prefix.push((this.prefix[this.prefix.length - 1] ?? 0) + line.length + 1);
  }

  get last(): number {
    return this.lines.length - 1;
  }

  size(start: number, end: number): number {
    if (end < start) return 0;
    return (this.prefix[end + 1] ?? 0) - (this.prefix[start] ?? 0) - 1;
  }

  text(start: number, end: number): string {
    return this.lines.slice(start, end + 1).join("\n");
  }

  isBlank(row: number): boolean {
    return !(this.lines[row] ?? "").trim();
  }

  // Shrinks a range so it neither starts nor ends on a blank line.
  trim(start: number, end: number): [number, number] {
    let s = start;
    let e = end;
    while (s <= e && this.isBlank(s)) s += 1;
    while (e >= s && this.isBlank(e)) e -= 1;
    return [s, e];
  }
}

// A range of source lines that will become (part of) a chunk.
type Piece = {
  start: number; // 0-based row, inclusive
  end: number; // 0-based row, inclusive
  type: ChunkType;
  symbols: string[];
  exported: boolean;
  scope: Scope;
  glue: boolean; // statements without a declaration, merged freely
  split: boolean; // a part of a larger declaration; never merged with neighbours
  parent?: string;
  part?: number;
  parts?: number;
  signature?: string;
  outline?: string[];
};

// ======================================================
// NAMES
// ======================================================

const text = (node: any, source: string): string => source.slice(node.startIndex, node.endIndex);

const cleanName = (value: string): string => value.replace(/\s+/g, " ").trim().slice(0, 80);

function nameOf(node: any, source: string): string | undefined {
  if (!node) return undefined;

  const named = node.childForFieldName?.("name");
  if (named) return cleanName(text(named, source));

  // C/C++ style: int foo(int a) -> declarator(function_declarator(declarator(identifier)))
  let declarator = node.childForFieldName?.("declarator");
  for (let depth = 0; declarator && depth < 6; depth += 1) {
    if (/identifier|field_identifier|qualified_identifier|operator_name|destructor_name/.test(declarator.type)) {
      return cleanName(text(declarator, source));
    }
    const inner = declarator.childForFieldName?.("name") ?? declarator.childForFieldName?.("declarator");
    if (!inner) break;
    declarator = inner;
  }

  // Rust `impl Foo for Bar`
  if (node.type === "impl_item") {
    const type = node.childForFieldName?.("type");
    const trait = node.childForFieldName?.("trait");
    if (type) return cleanName(`${trait ? `${text(trait, source)} for ` : ""}${text(type, source)}`);
  }

  // Go `type Foo struct {}` -> type_declaration(type_spec(name))
  for (const child of node.namedChildren ?? []) {
    if (/^(type_spec|type_alias|const_spec|var_spec)$/.test(child.type)) {
      const inner = child.childForFieldName?.("name");
      if (inner) return cleanName(text(inner, source));
    }
  }

  // const login = () => {} : the function's name lives on the parent declarator
  const parent = node.parent;
  if (parent && /variable_declarator|pair|assignment_expression|public_field_definition|field_definition/.test(parent.type)) {
    const target =
      parent.childForFieldName?.("name") ??
      parent.childForFieldName?.("key") ??
      parent.childForFieldName?.("left") ??
      parent.childForFieldName?.("property");
    if (target && target !== node) return cleanName(text(target, source));
  }

  return undefined;
}

// Functions assigned to variables keep the variable's name.
function functionInitializer(declarator: any): any | null {
  const value = declarator?.childForFieldName?.("value") ?? declarator?.childForFieldName?.("initializer");
  if (!value) return null;
  if (FUNCTION_TYPES.has(value.type)) return value;
  // export const handler = asyncHandler(async (req, res) => {...}) : treat the call as the function
  if (value.type === "call_expression") {
    const args = value.childForFieldName?.("arguments");
    if (args?.namedChildren?.some((child: any) => FUNCTION_TYPES.has(child.type))) return value;
  }
  return null;
}

function classify(node: any, source: string): Classified | null {
  const type: string = node.type;

  if (CONTAINER_TYPES.has(type)) {
    const name = nameOf(node, source);
    return { type: "module", names: name ? [name] : [], container: true };
  }

  if (FUNCTION_TYPES.has(type)) {
    const name = nameOf(node, source);
    return { type: METHOD_TYPES.has(type) ? "method" : "function", names: name ? [name] : [] };
  }

  if (CLASS_TYPES.has(type)) {
    // Ruby `module` and C/C++ struct references without a body are not declarations.
    if ((type === "struct_specifier" || type === "class_specifier") && !node.childForFieldName?.("body")) return null;
    const name = nameOf(node, source);
    return { type: "class", names: name ? [name] : [] };
  }

  if (INTERFACE_TYPES.has(type)) {
    const name = nameOf(node, source);
    return { type: "interface", names: name ? [name] : [] };
  }
  if (ENUM_TYPES.has(type)) {
    const name = nameOf(node, source);
    return { type: "enum", names: name ? [name] : [] };
  }
  if (TYPE_TYPES.has(type)) {
    const name = nameOf(node, source);
    return { type: "type", names: name ? [name] : [] };
  }

  if (VARIABLE_TYPES.has(type)) {
    const declarators = (node.namedChildren ?? []).filter((child: any) =>
      /variable_declarator|const_spec|var_spec/.test(child.type),
    );
    const names = declarators
      .map((declarator: any) => nameOf(declarator, source))
      .filter((value: string | undefined): value is string => Boolean(value));
    if (declarators.some((declarator: any) => functionInitializer(declarator))) {
      return { type: "function", names };
    }
    const own = nameOf(node, source);
    if (names.length === 0 && own) names.push(own);
    return names.length > 0 ? { type: "constant", names } : null;
  }

  // Python `X = ...`, Ruby/JS `module.exports = ...` keep the assigned name as a symbol.
  if (type === "expression_statement") {
    const inner = node.namedChildren?.[0];
    if (inner && /^(assignment|assignment_expression)$/.test(inner.type)) {
      const left = inner.childForFieldName?.("left");
      const name = left ? cleanName(text(left, source)) : "";
      if (name && name.length <= 60 && !/\n/.test(name)) return { type: "constant", names: [name] };
    }
  }

  return null;
}

// Unwraps `export ...`, decorators and `export default` so we classify the declaration itself.
function unwrap(node: any): { inner: any; exported: boolean } {
  if (node.type === "export_statement") {
    const declaration = node.childForFieldName?.("declaration");
    if (declaration) return { inner: declaration, exported: true };
    const child = (node.namedChildren ?? []).find(
      (item: any) => !isComment(item) && item.type !== "export_clause" && item.type !== "string",
    );
    return { inner: child ?? node, exported: true };
  }
  if (node.type === "decorated_definition") {
    return { inner: node.childForFieldName?.("definition") ?? node, exported: false };
  }
  return { inner: node, exported: false };
}

// `export * from "./x"` and `export { a } from "./x"` behave like imports.
const isReExport = (node: any) => node.type === "export_statement" && Boolean(node.childForFieldName?.("source"));
const isImportLike = (node: any) => IMPORT_TYPES.has(node.type) || isReExport(node);

// ======================================================
// IMPORTS (metadata only)
// ======================================================

function resolveSpecifier(fromPath: string, specifier: string): string {
  const spec = specifier.trim();
  if (!spec.startsWith(".")) return spec;
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromPath.replace(/\\/g, "/")), spec));
}

// Names of `from . import a, b as c` (or `from .. import (a, b)`): submodules of the package, which
// are dependencies of their own that the module part (".") alone does not name.
function relativeImportNames(statement: string): string[] {
  const match = statement.match(/^\s*from\s+([\w.]+)\s+import\s+([\s\S]+)$/);
  if (!match) return [];
  const module = match[1] ?? "";
  const names = (match[2] ?? "")
    .replace(/#.*$/gm, "")
    .replace(/[()\\]/g, " ")
    .split(",")
    .map((part) => part.trim().split(/\s+as\s+/)[0] ?? "")
    .filter((name) => /^\w+$/.test(name));
  if (/^\.+$/.test(module)) return names.map((name) => `${module}${name}`);
  // `from pkg import sub`: a submodule only if pkg/sub.py exists, which the chunker cannot know.
  // "?" marks it as a candidate for the dependency graph; lower-case names only, since classes and
  // constants are not modules.
  return names.filter((name) => /^[a-z_][a-z0-9_]*$/.test(name)).map((name) => `?${module}.${name}`);
}

// Blocks an import can sit in at module level without being inside a function:
// `if TYPE_CHECKING:`, `try: import x / except ImportError:`, `with ...:`.
const IMPORT_SCOPE_TYPES = new Set([
  "if_statement", "elif_clause", "else_clause", "try_statement", "except_clause", "finally_clause",
  "with_statement", "block", "statement_block",
]);

function collectImports(root: any, source: string, filePath: string): string[] {
  const found = new Set<string>();

  const visit = (node: any) => {
    if (isImportLike(node)) {
      const statement = text(node, source);
      const quoted = [...statement.matchAll(/["'`]([^"'`\n]+)["'`]/g)].map((match) => match[1] ?? "");
      const bare =
        quoted.length > 0
          ? []
          : [
              statement.match(/^\s*from\s+([\w.]+)/)?.[1],
              ...(statement.match(/^\s*import\s+([\w.,\s]+)$/m)?.[1]?.split(",") ?? []),
              statement.match(/^\s*use\s+([\w:]+)/)?.[1],
            ];
      for (const spec of [...quoted, ...bare, ...relativeImportNames(statement)]) {
        if (spec && spec.trim()) found.add(resolveSpecifier(filePath, spec.trim()));
      }
      return;
    }
    // Imports live at the top level (or one container deep); no need to walk function bodies.
    if (node === root || CONTAINER_TYPES.has(node.type) || IMPORT_SCOPE_TYPES.has(node.type) || node.type === "declaration_list" || node.type === "program") {
      for (const child of node.namedChildren ?? []) visit(child);
    }
  };

  visit(root);

  // Lazy imports, `dynamic(() => import("./x"))` or `await import("./x")`, sit inside function
  // bodies that the walk above skips. A literal specifier is a real dependency.
  if (/\.(?:[cm]?[jt]sx?)$/.test(filePath)) {
    for (const match of source.matchAll(/\bimport\(\s*["']([^"'\n]+)["']\s*\)/g)) {
      found.add(resolveSpecifier(filePath, match[1]!));
    }
  }
  return [...found].slice(0, MAX_IMPORTS);
}

// ======================================================
// SPLITTING
// ======================================================

type Range = { start: number; end: number; kids: any[] };

// The node whose children a split cuts between: a declaration's body when it has one
// (also through `const x = () => {...}` and `const x = wrap(async () => {...})`), else itself.
function bodyOf(node: any): any | null {
  const direct = node.childForFieldName?.("body") ?? node.childForFieldName?.("block");
  if (direct) return direct;
  const value = node.childForFieldName?.("value") ?? node.childForFieldName?.("initializer");
  if (value) return value.childForFieldName?.("body") ?? value;
  return null;
}

function childrenForSplit(node: any): any[] {
  const holder = bodyOf(node) ?? node;
  return holder.namedChildren ?? [];
}

class Splitter {
  constructor(
    private readonly lines: SourceLines,
    private readonly options: ChunkerOptions,
  ) {}

  // Line windows of about targetChars, cut at a blank line when one is near the end.
  windows(start: number, end: number): Range[] {
    const ranges: Range[] = [];
    let s = start;
    while (s <= end) {
      let e = s;
      while (e + 1 <= end && this.lines.size(s, e + 1) <= this.options.targetChars) e += 1;
      if (e < end) {
        const floor = s + Math.floor((e - s) * 0.6);
        for (let row = e; row > floor; row -= 1) {
          if (this.lines.isBlank(row)) {
            e = row;
            break;
          }
        }
      }
      ranges.push({ start: s, end: e, kids: [] });
      s = e + 1;
    }
    return ranges;
  }

  // Partitions [start, end] (which contains `node`) into ranges no larger than maxChars,
  // cutting only between the node's children, then re-merges neighbours that fit together
  // (closing tags and braces left between large children would otherwise become chunks).
  split(node: any, start: number, end: number): Range[] {
    return this.compact(this.splitRecursive(node, start, end, 0));
  }

  private compact(ranges: Range[]): Range[] {
    const { targetChars, minChars, maxChars } = this.options;
    const out: Range[] = [];
    for (const range of ranges) {
      const previous = out[out.length - 1];
      if (previous) {
        const together = this.lines.size(previous.start, range.end);
        const eitherTiny =
          this.lines.size(previous.start, previous.end) < minChars || this.lines.size(range.start, range.end) < minChars;
        if (together <= targetChars || (eitherTiny && together <= maxChars)) {
          previous.end = range.end;
          previous.kids.push(...range.kids);
          continue;
        }
      }
      out.push({ ...range, kids: [...range.kids] });
    }
    // A tiny first range joins the one after it.
    const first = out[0];
    const second = out[1];
    if (first && second && this.lines.size(first.start, first.end) < minChars && this.lines.size(first.start, second.end) <= maxChars) {
      second.start = first.start;
      second.kids.unshift(...first.kids);
      out.shift();
    }
    return out;
  }

  private splitRecursive(node: any, start: number, end: number, depth: number): Range[] {
    if (this.lines.size(start, end) <= this.options.maxChars) return [{ start, end, kids: [node] }];
    if (depth > 12) return this.windows(start, end);

    const kids = childrenForSplit(node).filter(
      (kid: any) => kid.endPosition.row >= start && kid.startPosition.row <= end,
    );
    if (kids.length === 0) return this.windows(start, end);

    const groups: Range[] = [];
    let groupStart = start;
    let groupKids: any[] = [];

    for (const kid of kids) {
      if (groupKids.length === 0) {
        groupKids.push(kid);
        continue;
      }
      const lastKid = groupKids[groupKids.length - 1];
      const kidEnd = Math.min(end, kid.endPosition.row);
      // Children that share a line can't be separated.
      if (kid.startPosition.row <= lastKid.endPosition.row) {
        groupKids.push(kid);
        continue;
      }
      if (this.lines.size(groupStart, kidEnd) <= this.options.targetChars) {
        groupKids.push(kid);
        continue;
      }
      const cut = Math.max(lastKid.endPosition.row, kid.startPosition.row - 1);
      groups.push({ start: groupStart, end: cut, kids: groupKids });
      groupStart = cut + 1;
      groupKids = [kid];
    }
    groups.push({ start: groupStart, end, kids: groupKids });

    // A tiny tail (often just the closing brace) joins the previous group when it fits.
    const tail = groups[groups.length - 1];
    const beforeTail = groups[groups.length - 2];
    if (
      tail &&
      beforeTail &&
      this.lines.size(tail.start, tail.end) < this.options.minChars &&
      this.lines.size(beforeTail.start, tail.end) <= this.options.maxChars
    ) {
      beforeTail.end = tail.end;
      beforeTail.kids.push(...tail.kids);
      groups.pop();
    }

    const result: Range[] = [];
    for (const group of groups) {
      const groupSize = this.lines.size(group.start, group.end);
      if (groupSize <= this.options.maxChars) {
        result.push(group);
        continue;
      }
      // Too big: descend into the child that holds most of the group (the function body,
      // the JSX tree, the object literal ...). Small neighbours on the same lines come along.
      const largest = group.kids.reduce<any>((best, kid) => {
        const size = this.lines.size(kid.startPosition.row, kid.endPosition.row);
        return !best || size > this.lines.size(best.startPosition.row, best.endPosition.row) ? kid : best;
      }, null);
      const largestSize = largest ? this.lines.size(largest.startPosition.row, largest.endPosition.row) : 0;
      if (largest && largestSize >= groupSize * 0.6 && childrenForSplit(largest).length > 0) {
        result.push(...this.splitRecursive(largest, group.start, group.end, depth + 1));
      } else {
        result.push(...this.windows(group.start, group.end));
      }
    }
    return result;
  }
}

// ======================================================
// AST CHUNKING
// ======================================================

type Item = {
  start: number;
  end: number;
  node: any;
  classified: Classified | null;
  exported: boolean;
};

function firstLine(node: any, source: string): string {
  return text(node, source).split("\n")[0]?.trim().slice(0, 160) ?? "";
}

// The declaration line itself, skipping leading decorators and comments
// ("async refreshToken(data) {" rather than "@HttpCode(200)").
function signatureOf(node: any, source: string): string {
  const line = text(node, source)
    .split("\n")
    .map((value) => value.trim())
    .find((value) => value && !/^(@|\/\/|\/\*|\*|#)/.test(value));
  return (line ?? firstLine(node, source)).slice(0, 160);
}

function itemsOf(container: any, lines: SourceLines, source: string, keepImports: boolean): Item[] {
  const items: Item[] = [];
  let pending: any[] = [];

  const pushGlue = (node: any) =>
    items.push({ start: node.startPosition.row, end: node.endPosition.row, node, classified: null, exported: false });

  for (const child of container.namedChildren ?? []) {
    if (isComment(child)) {
      pending.push(child);
      continue;
    }
    if (isImportLike(child)) {
      // Comments above imports are file headers; keep them as glue.
      for (const comment of pending) pushGlue(comment);
      pending = [];
      if (keepImports) pushGlue(child);
      continue;
    }

    const { inner, exported } = unwrap(child);
    const item: Item = {
      start: child.startPosition.row,
      end: child.endPosition.row,
      node: inner,
      classified: classify(inner, source),
      exported,
    };

    // Leading doc comments (at most one blank line away) belong to the declaration.
    let attachFrom = pending.length;
    let attachStart = item.start;
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const comment = pending[i];
      if (comment.endPosition.row < attachStart - 2) break;
      attachStart = comment.startPosition.row;
      attachFrom = i;
    }
    for (const comment of pending.slice(0, attachFrom)) pushGlue(comment);
    pending = [];
    item.start = attachStart;
    items.push(item);
  }
  for (const comment of pending) pushGlue(comment);

  // Row ranges may never overlap (two statements on one line); keep the earlier one's claim.
  items.sort((a, b) => a.start - b.start);
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1]!;
    const cur = items[i]!;
    if (cur.start <= prev.end) cur.start = prev.end + 1;
  }
  return items.filter((item) => {
    if (item.end < item.start) return false;
    const [s, e] = lines.trim(item.start, item.end);
    return e >= s;
  });
}

function piecesForItem(
  item: Item,
  lines: SourceLines,
  source: string,
  splitter: Splitter,
  options: ChunkerOptions,
  scope: Scope,
  parent?: string,
): Piece[] {
  const [start, end] = lines.trim(item.start, item.end);
  const classified = item.classified;
  const names = classified?.names ?? [];
  const base = {
    type: classified?.type ?? "module",
    symbols: names,
    exported: item.exported,
    scope,
    glue: classified === null,
    ...(parent ? { parent } : {}),
  } satisfies Partial<Piece>;

  if (lines.size(start, end) <= options.maxChars) {
    return [{ ...base, start, end, split: false }];
  }

  // Containers (namespaces, modules) and classes: their members become the units.
  const memberish = classified?.container || classified?.type === "class" || classified?.type === "interface";
  const ownName = names[0];

  if (classified?.container) {
    const body = item.node.childForFieldName?.("body") ?? item.node;
    const members = itemsOf(body, lines, source, options.includeImports);
    if (members.length > 0) {
      const innerPieces = members.flatMap((member) =>
        piecesForItem(member, lines, source, splitter, options, "block", ownName),
      );
      return mergePieces(innerPieces, lines, options, start, end);
    }
  }

  const ranges = splitter.split(item.node, start, end);
  const parts = ranges.length;
  const ownSignature = signatureOf(item.node, source);
  // A class's own members (methods, fields). Names come from these, never from the
  // statements the splitter cut between, which inside a long method are local variables.
  const members: any[] = memberish ? childrenForSplit(item.node).filter((member: any) => !isComment(member)) : [];
  const memberName = (member: any) => classify(member, source)?.names[0] ?? nameOf(member, source);
  const outline = members
    .map(memberName)
    .filter((value: string | undefined): value is string => Boolean(value))
    .slice(0, 20);
  // Split pieces of a function are inside that function; anything else (a long config
  // object, a CSS rule, a workflow file) keeps the scope it was declared in.
  const splitScope: Scope = base.type === "function" || base.type === "method" ? "function" : scope;

  return ranges.map((range, index) => {
    const [s, e] = lines.trim(range.start, range.end);
    if (!memberish) {
      return {
        ...base,
        start: s,
        end: e,
        scope: splitScope,
        glue: false,
        split: true,
        part: index + 1,
        parts,
        signature: ownSignature,
      } satisfies Piece;
    }

    const overlapping = members.filter((member) => member.startPosition.row <= e && member.endPosition.row >= s);
    // The piece is a slice of one long member: label it as that member.
    const within =
      overlapping.length === 1 && (overlapping[0].startPosition.row < s || overlapping[0].endPosition.row > e)
        ? overlapping[0]
        : null;
    const memberNames = overlapping.map(memberName).filter((value): value is string => Boolean(value));
    const hasMethods = overlapping.some((member) => METHOD_TYPES.has(member.type) || FUNCTION_TYPES.has(member.type));
    const symbols = [...new Set([...(index === 0 && ownName ? [ownName] : []), ...memberNames])];
    return {
      ...base,
      start: s,
      end: e,
      type: hasMethods ? "method" : base.type,
      symbols: symbols.length > 0 ? symbols : names,
      scope: "class",
      glue: false,
      split: true,
      ...(ownName ? { parent: ownName } : parent ? { parent } : {}),
      part: index + 1,
      parts,
      signature: within ? signatureOf(within, source) : ownSignature,
      ...(index === 0 && outline.length > 0 ? { outline } : {}),
    } satisfies Piece;
  });
}

// Merges glue and small declarations with their neighbours up to targetChars.
function mergePieces(
  pieces: Piece[],
  lines: SourceLines,
  options: ChunkerOptions,
  clampStart = 0,
  clampEnd = Number.MAX_SAFE_INTEGER,
): Piece[] {
  const small = (piece: Piece) => !piece.split && (piece.glue || lines.size(piece.start, piece.end) < options.minChars);
  // Never merge across skipped lines (imports when includeImports is off): they would become
  // part of the chunk's content.
  const adjacent = (a: Piece, b: Piece) => {
    for (let row = a.end + 1; row < b.start; row += 1) if (!lines.isBlank(row)) return false;
    return true;
  };

  const combine = (a: Piece, b: Piece): Piece => {
    const aSize = lines.size(a.start, a.end);
    const bSize = lines.size(b.start, b.end);
    const declared = [a, b].filter((piece) => !piece.glue);
    const lead = declared.sort((x, y) => lines.size(y.start, y.end) - lines.size(x.start, x.end))[0];
    return {
      start: Math.min(a.start, b.start),
      end: Math.max(a.end, b.end),
      type: lead?.type ?? (aSize >= bSize ? a.type : b.type),
      symbols: [...new Set([...a.symbols, ...b.symbols])],
      exported: a.exported || b.exported,
      scope: a.scope,
      glue: a.glue && b.glue,
      split: false,
      ...(a.parent ?? b.parent ? { parent: (a.parent ?? b.parent) as string } : {}),
    };
  };

  const merged: Piece[] = [];
  for (const piece of pieces) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      small(previous) &&
      small(piece) &&
      adjacent(previous, piece) &&
      lines.size(previous.start, piece.end) <= options.targetChars
    ) {
      merged[merged.length - 1] = combine(previous, piece);
    } else {
      merged.push(piece);
    }
  }

  // Leftover tiny pieces join a neighbour that is not part of a split declaration.
  const result: Piece[] = [];
  for (let i = 0; i < merged.length; i += 1) {
    const piece = merged[i]!;
    const previous = result[result.length - 1];
    const next = merged[i + 1];
    const tiny = !piece.split && lines.size(piece.start, piece.end) < options.minChars;
    if (tiny && previous && !previous.split && adjacent(previous, piece) && lines.size(previous.start, piece.end) <= options.maxChars) {
      result[result.length - 1] = combine(previous, piece);
      continue;
    }
    if (tiny && next && !next.split && adjacent(piece, next) && lines.size(piece.start, next.end) <= options.maxChars) {
      merged[i + 1] = combine(piece, next);
      continue;
    }
    result.push(piece);
  }

  return result
    .filter((piece) => !(piece.glue && DIRECTIVE.test(lines.text(piece.start, piece.end))))
    .map((piece) => ({
      ...piece,
      start: Math.max(piece.start, clampStart),
      end: Math.min(piece.end, clampEnd),
    }));
}

// "use client" / "use strict" on their own carry no information worth a chunk.
const DIRECTIVE = /^\s*(["'])use (client|server|strict)\1;?\s*$/;

function chunkTree(tree: any, source: string, lines: SourceLines, options: ChunkerOptions): Piece[] {
  const splitter = new Splitter(lines, options);
  const items = itemsOf(tree.rootNode, lines, source, options.includeImports);
  const pieces = items.flatMap((item) => piecesForItem(item, lines, source, splitter, options, "global"));
  return mergePieces(pieces, lines, options);
}

// ======================================================
// MARKDOWN AND PLAIN TEXT
// ======================================================

function chunkMarkdown(lines: SourceLines, fileName: string, options: ChunkerOptions): Piece[] {
  type Section = { start: number; end: number; title: string; trail: string[] };
  const sections: Section[] = [];
  const stack: { level: number; title: string }[] = [];
  let inFence = false;
  let current: Section = { start: 0, end: -1, title: fileName, trail: [fileName] };

  lines.lines.forEach((line, row) => {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      if (current.end >= current.start) sections.push(current);
      const level = heading[1]!.length;
      const title = heading[2]!.replace(/[*_`]/g, "").trim();
      while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop();
      stack.push({ level, title });
      current = { start: row, end: row, title, trail: stack.map((item) => item.title) };
    } else {
      current.end = row;
    }
  });
  if (current.end >= current.start) sections.push(current);

  const splitter = new Splitter(lines, options);
  const pieces: Piece[] = [];
  for (const section of sections) {
    const [s, e] = lines.trim(section.start, section.end);
    if (e < s) continue;
    const ranges = lines.size(s, e) <= options.maxChars ? [{ start: s, end: e, kids: [] }] : splitter.windows(s, e);
    ranges.forEach((range, index) => {
      const [rs, re] = lines.trim(range.start, range.end);
      if (re < rs) return;
      pieces.push({
        start: rs,
        end: re,
        type: "doc",
        symbols: [section.title],
        exported: false,
        scope: "global",
        glue: true,
        split: ranges.length > 1,
        ...(section.trail.length > 1 ? { parent: section.trail.slice(0, -1).join(" > ") } : {}),
        ...(ranges.length > 1 ? { part: index + 1, parts: ranges.length } : {}),
      });
    });
  }
  return mergePieces(pieces, lines, options);
}

function chunkPlain(lines: SourceLines, type: ChunkType, options: ChunkerOptions): Piece[] {
  const splitter = new Splitter(lines, options);
  const [s, e] = lines.trim(0, lines.last);
  if (e < s) return [];
  const ranges = lines.size(s, e) <= options.maxChars ? [{ start: s, end: e, kids: [] }] : splitter.windows(s, e);
  return ranges
    .map((range, index): Piece | null => {
      const [rs, re] = lines.trim(range.start, range.end);
      if (re < rs) return null;
      return {
        start: rs,
        end: re,
        type,
        symbols: [],
        exported: false,
        scope: "global",
        glue: true,
        split: ranges.length > 1,
        ...(ranges.length > 1 ? { part: index + 1, parts: ranges.length } : {}),
      };
    })
    .filter((piece): piece is Piece => piece !== null);
}

// ======================================================
// CHUNK ASSEMBLY
// ======================================================

function header(filePath: string, language: string, piece: Piece): string {
  const symbols = piece.symbols.slice(0, MAX_HEADER_SYMBOLS).join(", ");
  const part = piece.parts && piece.parts > 1 ? ` (part ${piece.part} of ${piece.parts})` : "";
  const first = `${filePath} | ${language} ${piece.type}${symbols ? ` ${symbols}` : ""}${part}`;
  const lines = [first];
  if (piece.parent) lines.push(`in ${piece.parent}`);
  if (piece.signature && piece.part && piece.part > 1) lines.push(`continues: ${piece.signature}`);
  if (piece.outline && piece.outline.length > 0) lines.push(`members: ${piece.outline.join(", ")}`);
  return lines.join("\n");
}

function toChunks(
  filePath: string,
  language: string,
  lines: SourceLines,
  pieces: Piece[],
  imports: string[],
  overlapChars: number,
): StructureChunk[] {
  const chunks: StructureChunk[] = [];
  pieces.forEach((piece, index) => {
    const [ownStart, end] = lines.trim(piece.start, piece.end);
    if (end < ownStart) return;
    // Parts after the first reach back into the previous part of the same declaration.
    let start = ownStart;
    const previous = pieces[index - 1];
    if (overlapChars > 0 && previous && piece.part && previous.part === piece.part - 1 && previous.parts === piece.parts) {
      while (start - 1 > previous.start && lines.size(start - 1, ownStart - 1) <= overlapChars) start -= 1;
      while (start < ownStart && lines.isBlank(start)) start += 1;
    }
    const content = lines.text(start, end);
    if (!content.trim()) return;

    chunks.push({
      id: `${filePath}:${start + 1}-${end + 1}:${index}`,
      path: filePath,
      startLine: start + 1,
      endLine: end + 1,
      content,
      embeddingText: `${header(filePath, language, { ...piece, start, end })}\n\n${content}`,
      tokenCount: estimateTokens(content),
      metadata: {
        scope: piece.scope,
        type: piece.type,
        symbols: piece.symbols,
        ...(piece.parent ? { parentSymbol: piece.parent } : {}),
        language,
        exported: piece.exported,
        imports,
        ...(piece.part && piece.parts && piece.parts > 1 ? { part: piece.part, parts: piece.parts } : {}),
      },
    });
  });
  return chunks;
}

// Minified or generated bundles that aren't named *.min.js: very long lines. They cost a lot
// to parse, and since chunks never cut inside a line they would become oversized chunks.
const MINIFIED_MIN_CHARS = 5_000;
const MINIFIED_LINE_CHARS = 1_000;

function looksMinified(source: string, lines: SourceLines): boolean {
  if (source.length < MINIFIED_MIN_CHARS) return false;
  let longChars = 0;
  for (const line of lines.lines) {
    if (line.length > MINIFIED_LINE_CHARS) longChars += line.length;
  }
  return longChars > source.length / 2;
}

// One parser per grammar, reused across files (parse is synchronous, so never shared mid-call).
const parsers = new Map<Language, Parser>();

function parserFor(grammar: Language): Parser {
  let parser = parsers.get(grammar);
  if (!parser) {
    parser = new Parser();
    parser.setLanguage(grammar);
    parsers.set(grammar, parser);
  }
  return parser;
}

// ======================================================
// PUBLIC API
// ======================================================

export async function chunkFileStructureAware(
  file: RepoFile,
  options: ChunkerOptions = DEFAULT_CHUNKER_OPTIONS,
): Promise<StructureChunk[]> {
  if (shouldSkipFile(file.path)) return [];
  const source = file.content.replace(/\r\n?/g, "\n");
  if (!source.trim()) return [];
  if (source.length > MAX_FILE_CHARS) {
    console.warn(`Skipping oversized file: ${file.path}`);
    return [];
  }

  const language = getLanguageForFile(file.path) ?? "text";
  if (/^(json|csv)$/.test(language) && source.length > MAX_DATA_FILE_CHARS) return [];

  const lines = new SourceLines(source);
  if (looksMinified(source, lines)) return [];
  const fileName = file.path.split("/").pop() ?? file.path;

  if (language === "markdown") {
    return toChunks(file.path, language, lines, chunkMarkdown(lines, fileName, options), [], options.overlapChars);
  }

  const fallbackType: ChunkType = CONFIG_LANGUAGES.has(language) ? "config" : language === "text" ? "doc" : "other";
  const grammar = GRAMMARS[language] ? await initializeRuntime().then(() => loadLanguage(language)) : null;

  if (!grammar) {
    return toChunks(file.path, language, lines, chunkPlain(lines, fallbackType, options), [], options.overlapChars);
  }

  const parser = parserFor(grammar);
  let tree: any = null;
  try {
    tree = parser.parse(source);
    if (!tree) return toChunks(file.path, language, lines, chunkPlain(lines, fallbackType, options), [], options.overlapChars);

    const imports = collectImports(tree.rootNode, source, file.path);
    let pieces = chunkTree(tree, source, lines, options);
    // Config files keep their own type so retrieval can treat them as configuration.
    if (CONFIG_LANGUAGES.has(language)) pieces = pieces.map((piece) => ({ ...piece, type: "config" as ChunkType }));
    return toChunks(file.path, language, lines, pieces, imports, options.overlapChars);
  } catch (error) {
    console.error(`Tree-sitter failed for ${file.path}, falling back to text chunks:`, error);
    parser.reset();
    return toChunks(file.path, language, lines, chunkPlain(lines, fallbackType, options), [], options.overlapChars);
  } finally {
    tree?.delete();
  }
}

// Chunking is synchronous CPU work (mostly tree-sitter parsing). Handing the event loop back
// every YIELD_EVERY_MS lets the process keep serving HTTP, renewing the BullMQ job lock and
// sending progress while a large repository is chunked.
const YIELD_EVERY_MS = 50;
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function chunkFilesStructureAware(
  files: RepoFile[],
  options: ChunkerOptions = DEFAULT_CHUNKER_OPTIONS,
  onProgress?: (done: number, total: number) => void | Promise<void>,
): Promise<StructureChunk[]> {
  const results: StructureChunk[] = [];
  let lastYield = Date.now();
  for (const [index, file] of files.entries()) {
    try {
      results.push(...(await chunkFileStructureAware(file, options)));
    } catch (error) {
      console.error(`Failed to chunk ${file.path}:`, error);
    }
    if (Date.now() - lastYield >= YIELD_EVERY_MS) {
      await onProgress?.(index + 1, files.length);
      await yieldToEventLoop();
      lastYield = Date.now();
    }
  }
  await onProgress?.(files.length, files.length);
  return results;
}
