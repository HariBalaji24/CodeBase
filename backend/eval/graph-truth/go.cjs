/*
 * Ground-truth imports for a Go repo, at package level (no Go toolchain needed).
 *
 *   node go.cjs <repo_root>     prints {"file.go": ["pkg/dir", ...]}   ("" = the module root package)
 *
 * Reads the module path from go.mod, parses each file's import declarations, and keeps the
 * imports that start with the module path. The compared unit is the package directory, because
 * a Go import names a package, not a file.
 */
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);

const mod = fs.readFileSync(path.join(root, "go.mod"), "utf8").match(/^module\s+(\S+)/m)?.[1];
if (!mod) throw new Error("no module line in go.mod");

const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "vendor", "node_modules"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".go")) files.push(full);
  }
};
walk(root);

const edges = {};
for (const file of files) {
  const source = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const specs = [];
  for (const block of source.matchAll(/^import\s*\(([\s\S]*?)\)/gm)) for (const m of block[1].matchAll(/"([^"]+)"/g)) specs.push(m[1]);
  for (const m of source.matchAll(/^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) specs.push(m[1]);
  const dirs = new Set();
  for (const spec of specs) {
    if (spec === mod) dirs.add("");
    else if (spec.startsWith(`${mod}/`)) dirs.add(spec.slice(mod.length + 1));
  }
  const self = path.relative(root, path.dirname(file)).split(path.sep).join("/");
  dirs.delete(self);
  edges[path.relative(root, file).split(path.sep).join("/")] = [...dirs].sort();
}
console.log(JSON.stringify(edges));
