import { posix } from "node:path";
import { retrievalConfig } from "../config/retrieval.config.ts";
import { getCorpusChunks } from "./vectorstore.service.ts";
import { ToolInputError } from "./tools.service.ts";

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java", ".rb", ".php", ".cs"];
const INDEX_NAMES = ["index", "__init__", "mod", "main"];

export type DependencyGraph = {
  files: string[];
  imports: Map<string, Set<string>>; // file -> files it imports
  importedBy: Map<string, Set<string>>; // file -> files that import it
  external: Map<string, Set<string>>; // file -> packages
};

const graphCache = new Map<string, { graph: DependencyGraph; expiresAt: number }>();
const GRAPH_TTL_MS = 5 * 60 * 1000;

const posixNormalize = (path: string) => posix.normalize(path).replace(/^\.\//, "");

const isTestFile = (file: string) => /(_test\.go|\.(test|spec)\.[a-z]+|(^|\/)test_[^/]+\.py)$/i.test(file);
const dirOf = (file: string) => file.split("/").slice(0, -1).join("/");
const stripExt = (file: string) => file.replace(/\.[^./]+$/, "");

// Number of leading directory segments two paths share.
const sharedPrefixLength = (a: string, b: string) => {
  const left = a.split("/");
  const right = b.split("/");
  let n = 0;
  while (n < left.length && left[n] === right[n]) n += 1;
  return n;
};

// Go imports name a package (a directory), so an import links to every non-test file in it. Only
// imports under a module path declared in an indexed go.mod count; "errors" or "net/http" are
// the standard library even when the repo has an errors.go.
const resolveGoImport = (spec: string, fromFile: string, dirs: Map<string, string[]>, modules: Index["goModules"]): string[] => {
  for (const { dir, path } of modules) {
    if (spec !== path && !spec.startsWith(`${path}/`)) continue;
    const rest = spec.slice(path.length + 1);
    const target = [dir, rest].filter(Boolean).join("/");
    return dirs.get(target)?.filter((file) => file !== fromFile && !isTestFile(file)) ?? [];
  }
  return [];
};

// The indexed file (or, for a Go package, files) a specifier refers to; [] when it is external.
type Index = {
  fileSet: Set<string>;
  dirs: Map<string, string[]>; // directory ("" = repo root) -> files in it
  goModules: { dir: string; path: string }[]; // go.mod locations and their module paths
};

// Python's module search roots as seen from `fromFile`: the repo root, each ancestor directory,
// and a `src/` inside any of them (the src layout).
const pythonRoots = (fromFile: string): string[] => {
  const ancestors = fromFile.split("/").slice(0, -1).reduce<string[]>((all, part) => [...all, [all.at(-1), part].filter(Boolean).join("/")], [""]);
  return ancestors.flatMap((dir) => [dir, [dir, "src"].filter(Boolean).join("/")]);
};

// An import the chunker could not turn into a path ("pkg/.name" for a name that is not a module).
const isUnresolvedPythonRelative = (spec: string, fromFile: string) => fromFile.endsWith(".py") && /(^|\/)\.+[\w.]*$/.test(spec);

const resolveSpecifier = (rawSpec: string, fromFile: string, { fileSet, dirs, goModules }: Index): string[] => {
  const spec = rawSpec.replace(/^\?/, "");
  if (fromFile.endsWith(".go")) return resolveGoImport(spec, fromFile, dirs, goModules);

  // Python relative imports reach us as "<dir>/.mod" / "<dir>/..mod" (the chunker joined the dots
  // onto the directory): one dot is the file's package, each further dot goes one level up.
  const pyRelative = spec.match(/^(?:(.*)\/)?(\.+)([\w.]*)$/);
  if (pyRelative && fromFile.endsWith(".py") && !spec.startsWith("./") && !spec.startsWith("../")) {
    const [, dir = "", dots = ".", module = ""] = pyRelative;
    const base = [dir, ...Array(dots.length - 1).fill(".."), module.replace(/\./g, "/")].filter(Boolean).join("/");
    return resolveSpecifier(posixNormalize(base), fromFile, { fileSet, dirs, goModules });
  }

  const bases = [spec, spec.replace(/\.(js|jsx|mjs|cjs)$/, "")];
  if (/^\w+(\.\w+)+$/.test(spec)) bases.push(spec.replace(/\./g, "/")); // Python dotted module
  for (const base of bases) {
    if (fileSet.has(base)) return base === fromFile ? [] : [base];
    for (const ext of EXTENSIONS) if (fileSet.has(base + ext)) return [base + ext];
    for (const name of INDEX_NAMES) for (const ext of EXTENSIONS) if (fileSet.has(`${base}/${name}${ext}`)) return [`${base}/${name}${ext}`];
  }

  // Python absolute import of a package in this repo (`from requests.compat import x`), found under
  // one of the module search roots.
  if (fromFile.endsWith(".py") && /^\w+(\.\w+)*$/.test(spec)) {
    const module = spec.replace(/\./g, "/");
    for (const root of pythonRoots(fromFile)) {
      const base = root ? `${root}/${module}` : module;
      for (const candidate of [`${base}.py`, `${base}/__init__.py`]) if (fileSet.has(candidate)) return candidate === fromFile ? [] : [candidate];
    }
  }

  // tsconfig path alias ("@/x", "~/x", "src/x"): the file whose path ends with the rest, preferring
  // the one that shares the longest directory prefix with the importer (monorepo apps).
  const alias = spec.match(/^(?:@|~)\/(.+)$/)?.[1];
  if (alias) {
    const endsWithAlias = (file: string) => stripExt(file).endsWith(`/${alias}`) || stripExt(file).endsWith(`/${alias}/index`);
    const hits = [...fileSet].filter((file) => file !== fromFile && endsWithAlias(file));
    hits.sort((x, y) => sharedPrefixLength(y, fromFile) - sharedPrefixLength(x, fromFile) || x.length - y.length);
    return hits.slice(0, 1);
  }

  return [];
};

// When go.mod is not in the index: the module path is the prefix that most import paths share with
// an indexed directory ("github.com/gin-gonic/gin" + "/binding" -> the binding/ directory).
const inferGoModulePath = (specs: string[], dirs: Map<string, string[]>): string | null => {
  const votes = new Map<string, number>();
  for (const spec of new Set(specs)) {
    if (!/^[^/]*\.[^/]+\//.test(spec)) continue; // the standard library has no dot in its first segment
    const parts = spec.split("/");
    for (let k = 1; k < parts.length; k += 1) {
      if (dirs.has(parts.slice(k).join("/"))) {
        const prefix = parts.slice(0, k).join("/");
        votes.set(prefix, (votes.get(prefix) ?? 0) + 1);
        break;
      }
    }
  }
  return [...votes].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
};

export const buildDependencyGraph = async (owner: string, repo: string): Promise<DependencyGraph> => {
  const key = `${owner}/${repo}`.toLowerCase();
  const cached = graphCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.graph;

  const chunks = await getCorpusChunks(owner, repo, retrievalConfig.bm25CorpusLimit);
  if (chunks.length === 0) throw new ToolInputError(`"${owner}/${repo}" has not been indexed yet.`);

  // `fileImports` (full list, newer indexes) falls back to the capped `dependencies` of older ones.
  const specifiers = new Map<string, Set<string>>();
  const goModules: Index["goModules"] = [];
  for (const chunk of chunks) {
    const set = specifiers.get(chunk.path) ?? new Set<string>();
    for (const dep of [...chunk.dependencies, ...chunk.fileImports]) set.add(dep);
    specifiers.set(chunk.path, set);
    const modulePath = chunk.path.endsWith("go.mod") && chunk.content.match(/^module\s+(\S+)/m)?.[1];
    if (modulePath) goModules.push({ dir: dirOf(chunk.path), path: modulePath });
  }
  const files = [...specifiers.keys()].sort();
  const fileSet = new Set(files);
  const dirs: Index["dirs"] = new Map();
  for (const file of files) {
    const dir = dirOf(file);
    dirs.set(dir, [...(dirs.get(dir) ?? []), file]);
  }

  if (goModules.length === 0) {
    const inferred = inferGoModulePath([...specifiers].filter(([file]) => file.endsWith(".go")).flatMap(([, specs]) => [...specs]), dirs);
    if (inferred) goModules.push({ dir: "", path: inferred });
  }
  const index: Index = { fileSet, dirs, goModules };
  const graph: DependencyGraph = { files, imports: new Map(), importedBy: new Map(), external: new Map() };
  for (const file of files) {
    graph.imports.set(file, new Set());
    graph.importedBy.set(file, new Set());
    graph.external.set(file, new Set());
  }
  for (const [file, specs] of specifiers) {
    for (const spec of specs) {
      const targets = resolveSpecifier(spec, file, index).filter((target) => target !== file);
      for (const target of targets) {
        graph.imports.get(file)!.add(target);
        graph.importedBy.get(target)!.add(file);
      }
      if (targets.length === 0 && !spec.startsWith(".") && !isUnresolvedPythonRelative(spec, file) && !spec.startsWith("?")) graph.external.get(file)!.add(spec);
    }
  }
  graphCache.set(key, { graph, expiresAt: Date.now() + GRAPH_TTL_MS });
  return graph;
};

const normalise = (path: string) => path.trim().replace(/\\/g, "/").replace(/^\.?\/+/, "");

// Accepts an exact path, or a unique suffix / extension-less form ("auth.service").
const locate = (graph: DependencyGraph, input: string): string => {
  const wanted = normalise(input);
  if (!wanted) throw new ToolInputError("path is required.");
  if (graph.imports.has(wanted)) return wanted;
  const matches = graph.files.filter((file) => file.endsWith(`/${wanted}`) || stripExt(file).endsWith(wanted));
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) throw new ToolInputError(`"${input}" is not an indexed file.`);
  throw new ToolInputError(`"${input}" matches several files: ${matches.slice(0, 8).join(", ")}. Pass the full path.`);
};

export type DependencyResult = {
  file: string;
  imports: string[];
  importedBy: string[];
  external: string[];
  // Files that transitively import `file`, with the shortest import chain length.
  impacted: { file: string; distance: number; via: string }[];
  impactedTotal: number;
};

// Breadth-first walk of "who imports me", so `distance` is the number of import hops.
export const getDependencies = async (
  owner: string,
  repo: string,
  path: string,
  { maxImpacted = 40 }: { maxImpacted?: number } = {},
): Promise<DependencyResult> => {
  const graph = await buildDependencyGraph(owner, repo);
  const file = locate(graph, path);

  const seen = new Map<string, { distance: number; via: string }>([[file, { distance: 0, via: file }]]);
  let frontier = [file];
  for (let distance = 1; frontier.length > 0; distance += 1) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const importer of graph.importedBy.get(current) ?? []) {
        if (seen.has(importer)) continue;
        seen.set(importer, { distance, via: current });
        next.push(importer);
      }
    }
    frontier = next;
  }
  const impacted = [...seen]
    .filter(([f]) => f !== file)
    .map(([f, info]) => ({ file: f, ...info }))
    .sort((a, b) => a.distance - b.distance || a.file.localeCompare(b.file));

  return {
    file,
    imports: [...(graph.imports.get(file) ?? [])].sort(),
    importedBy: [...(graph.importedBy.get(file) ?? [])].sort(),
    external: [...(graph.external.get(file) ?? [])].sort(),
    impacted: impacted.slice(0, maxImpacted),
    impactedTotal: impacted.length,
  };
};

export type GraphFileSummary = { file: string; imports: number; importedBy: number };

// Every file in the import graph with its direct fan-out and fan-in, most-imported first.
export const listGraphFiles = async (owner: string, repo: string): Promise<GraphFileSummary[]> => {
  const graph = await buildDependencyGraph(owner, repo);
  return graph.files
    .map((file) => ({
      file,
      imports: graph.imports.get(file)?.size ?? 0,
      importedBy: graph.importedBy.get(file)?.size ?? 0,
    }))
    .sort((a, b) => b.importedBy - a.importedBy || a.file.localeCompare(b.file));
};

// Import cycles (strongly connected components of more than one file), Tarjan, iterative.
export const findCycles = async (owner: string, repo: string, limit = 10): Promise<string[][]> => {
  const { files, imports } = await buildDependencyGraph(owner, repo);
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  for (const root of files) {
    if (index.has(root)) continue;
    const work: { node: string; iterator: Iterator<string> }[] = [];
    const open = (node: string) => {
      index.set(node, counter);
      low.set(node, counter);
      counter += 1;
      stack.push(node);
      onStack.add(node);
      work.push({ node, iterator: (imports.get(node) ?? new Set()).values() });
    };
    open(root);
    while (work.length > 0) {
      const top = work[work.length - 1]!;
      const step = top.iterator.next();
      if (!step.done) {
        const next = step.value;
        if (!index.has(next)) open(next);
        else if (onStack.has(next)) low.set(top.node, Math.min(low.get(top.node)!, index.get(next)!));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(top.node)!));
      if (low.get(top.node) === index.get(top.node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== top.node);
        if (component.length > 1) cycles.push(component.sort());
      }
    }
  }
  return cycles.sort((a, b) => b.length - a.length).slice(0, limit);
};
