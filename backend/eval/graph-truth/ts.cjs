/*
 * Ground-truth import edges for a TypeScript / JavaScript repo, from the TypeScript compiler's
 * own module resolution (tsconfig paths, extends, index files, .js -> .ts mapping).
 *
 *   node ts.cjs <path-to-typescript-5-module> <repo_root>      prints {"file": ["imported/file.ts"]}
 *
 * The backend's own typescript is v7 (no JS API), so pass a v5 install, e.g.
 *   npm i typescript@5.6.3 --prefix /tmp/tsgt   then   node ts.cjs /tmp/tsgt/node_modules/typescript <repo>
 */
const fs = require("fs");
const path = require("path");
const ts = require(path.resolve(process.argv[2]));
const root = path.resolve(process.argv[3]);

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", "dist", ".next"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (SOURCE.test(entry.name)) files.push(full);
  }
};
walk(root);

const rel = (file) => path.relative(root, file).split(path.sep).join("/");
const optionCache = new Map();
const optionsFor = (file) => {
  let dir = path.dirname(file);
  while (dir.startsWith(root)) {
    const config = path.join(dir, "tsconfig.json");
    if (fs.existsSync(config)) {
      if (!optionCache.has(config)) {
        const read = ts.readConfigFile(config, ts.sys.readFile);
        const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, dir);
        optionCache.set(config, { ...parsed.options, allowJs: true });
      }
      return optionCache.get(config);
    }
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return { allowJs: true, moduleResolution: ts.ModuleResolutionKind.Node10 };
};

const edges = {};
for (const file of files) {
  const info = ts.preProcessFile(fs.readFileSync(file, "utf8"), true, true);
  const options = optionsFor(file);
  const found = new Set();
  for (const ref of info.importedFiles) {
    const resolved = ts.resolveModuleName(ref.fileName, file, options, ts.sys).resolvedModule;
    if (!resolved || resolved.isExternalLibraryImport) continue;
    const target = path.resolve(resolved.resolvedFileName);
    if (target.startsWith(root) && !target.includes("node_modules") && target !== file) found.add(rel(target));
  }
  edges[rel(file)] = [...found].sort();
}
console.log(JSON.stringify(edges));
