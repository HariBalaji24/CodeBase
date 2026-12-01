"""Ground-truth import edges for a Python repo, from the standard-library `ast` module.

usage: python py.py <repo_root>      prints {"file": ["imported/file.py", ...]} as JSON

Independent of the app's Tree-sitter chunker and resolver. Rules (Python semantics):
  - every import statement counts, at any depth (function-level and try/except too);
  - `from pkg import name` is an edge to pkg/__init__.py and, when `name` is a submodule, to it too;
  - relative imports are resolved from the importing file's package;
  - absolute names are looked up under the repo root and under src/.
"""
import ast
import json
import os
import sys

root = os.path.abspath(sys.argv[1])
files = []
for base, dirs, names in os.walk(root):
    dirs[:] = [d for d in dirs if d not in {".git", "node_modules", "__pycache__"}]
    for name in names:
        if name.endswith(".py"):
            files.append(os.path.relpath(os.path.join(base, name), root).replace(os.sep, "/"))
known = set(files)


def module_file(path):
    """repo-relative path of the module at `path` (no extension), or None."""
    path = os.path.normpath(path).replace(os.sep, "/")
    for candidate in (path + ".py", path + "/__init__.py"):
        if candidate in known:
            return candidate
    return None


edges = {}
for file in files:
    try:
        tree = ast.parse(open(os.path.join(root, file), encoding="utf8", errors="replace").read())
    except SyntaxError:
        continue
    found = set()
    here = os.path.dirname(file)
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                for prefix in ("", "src/"):
                    hit = module_file(prefix + alias.name.replace(".", "/"))
                    if hit:
                        found.add(hit)
        elif isinstance(node, ast.ImportFrom):
            module = (node.module or "").replace(".", "/")
            if node.level:
                base = here
                for _ in range(node.level - 1):
                    base = os.path.dirname(base)
                bases = [os.path.join(base, module) if module else base]
            else:
                bases = [prefix + module for prefix in ("", "src/")]
            for base in bases:
                hit = module_file(base)
                if hit:
                    found.add(hit)
                for alias in node.names:
                    sub = module_file(os.path.join(base, alias.name))
                    if sub:
                        found.add(sub)
    found.discard(file)
    edges[file] = sorted(found)

print(json.dumps(edges))
