"use client"

import { memo, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { ChevronRight, FileCode2, Folder, FolderOpen } from "lucide-react"

type Node = { name: string; path: string; dir: boolean; children: Node[] }
type Row = { node: Node; depth: number }

function buildTree(paths: string[]): Node {
  const root: Node = { name: "", path: "", dir: true, children: [] }
  for (const p of paths) {
    let cur = root
    const parts = p.split("/").filter(Boolean)
    parts.forEach((part, i) => {
      const leaf = i === parts.length - 1
      let child = cur.children.find((c) => c.name === part && c.dir === !leaf)
      if (!child) {
        child = { name: part, path: cur.path ? `${cur.path}/${part}` : part, dir: !leaf, children: [] }
        cur.children.push(child)
      }
      cur = child
    })
  }
  const sort = (n: Node) => {
    n.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    n.children.forEach(sort)
  }
  sort(root)
  return root
}

// File-type icons (VS Code Icons, MIT) in public/icons/files, by extension or exact name.
const FILE_ICONS: Record<string, string> = {
  ts: "typescript-official", mts: "typescript-official", cts: "typescript-official", tsx: "reactts",
  js: "js-official", mjs: "js-official", cjs: "js-official", jsx: "reactjs",
  py: "python", md: "markdown", mdx: "markdown", json: "json", css: "css", scss: "scss", sass: "scss",
  html: "html", htm: "html", yml: "yaml", yaml: "yaml", go: "go", rs: "rust", java: "java", sql: "sql",
  sh: "shell", bash: "shell", zsh: "shell", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp",
  php: "php", rb: "ruby", svg: "svg", txt: "text",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", ico: "image",
  toml: "config", ini: "config", env: "config", lock: "config", xml: "config", conf: "config",
  dockerfile: "docker", ".gitignore": "git", ".gitattributes": "git",
}

export function FileIcon({ name }: { name: string }) {
  const lower = name.toLowerCase()
  const icon = FILE_ICONS[lower] ?? FILE_ICONS[lower.split(".").pop() ?? ""]
  return icon ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/icons/files/${icon}.svg`} alt="" width={14} height={14} loading="lazy" className="h-3.5 w-3.5 shrink-0 object-contain" />
  ) : (
    <FileCode2 size={14} className="shrink-0 text-faint" aria-hidden />
  )
}

// The repository's indexed files as a keyboard-navigable tree (ARIA tree pattern):
// ↑/↓ move, → opens a folder, ← closes it or goes to the parent, Enter opens a file.
export const FileExplorer = memo(function FileExplorer({
  paths,
  active,
  filter = "",
  onOpen,
}: {
  paths: string[]
  active?: string | null
  filter?: string
  onOpen: (path: string) => void
}) {
  const tree = useMemo(() => buildTree(paths), [paths])
  const [open, setOpen] = useState<Set<string>>(() => new Set(tree.children.filter((c) => c.dir).slice(0, 1).map((c) => c.path)))
  const [focus, setFocus] = useState<string | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const q = filter.trim().toLowerCase()

  const rows = useMemo<Row[]>(() => {
    if (q) {
      return paths
        .filter((p) => p.toLowerCase().includes(q))
        .slice(0, 200)
        .map((p) => ({ node: { name: p, path: p, dir: false, children: [] }, depth: 0 }))
    }
    const out: Row[] = []
    const walk = (n: Node, depth: number) => {
      for (const c of n.children) {
        out.push({ node: c, depth })
        if (c.dir && open.has(c.path)) walk(c, depth + 1)
      }
    }
    walk(tree, 0)
    return out
  }, [tree, open, q, paths])

  const toggle = (path: string, to?: boolean) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (to ?? !next.has(path)) next.add(path)
      else next.delete(path)
      return next
    })

  const move = (path: string) => {
    setFocus(path)
    listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus()
  }

  const onKey = (e: KeyboardEvent, row: Row, i: number) => {
    const { node } = row
    if (e.key === "ArrowDown" && rows[i + 1]) move(rows[i + 1]!.node.path)
    else if (e.key === "ArrowUp" && rows[i - 1]) move(rows[i - 1]!.node.path)
    else if (e.key === "ArrowRight" && node.dir) {
      if (open.has(node.path) && rows[i + 1]) move(rows[i + 1]!.node.path)
      else toggle(node.path, true)
    }
    else if (e.key === "ArrowLeft") {
      if (node.dir && open.has(node.path)) toggle(node.path, false)
      else {
        const parent = node.path.split("/").slice(0, -1).join("/")
        if (parent) move(parent)
      }
    } else if (e.key === "Enter" || e.key === " ") {
      if (node.dir) toggle(node.path)
      else onOpen(node.path)
    }
    else return
    e.preventDefault()
  }

  if (q && rows.length === 0) return <p className="px-3 py-2 text-[12.5px] text-faint">No file matches “{filter}”.</p>

  const tabStop = focus && rows.some((r) => r.node.path === focus) ? focus : (rows[0]?.node.path ?? null)

  return (
    <ul ref={listRef} role="tree" aria-label="Repository files" className="pb-2">
      {rows.map((row, i) => {
        const { node, depth } = row
        const isOpen = node.dir && open.has(node.path)
        const isActive = !node.dir && node.path === active
        return (
          <li key={node.path} role="none">
            <button
              type="button"
              role="treeitem"
              aria-expanded={node.dir ? isOpen : undefined}
              aria-selected={isActive}
              aria-level={depth + 1}
              data-path={node.path}
              tabIndex={node.path === tabStop ? 0 : -1}
              onFocus={() => setFocus(node.path)}
              onClick={() => (node.dir ? toggle(node.path) : onOpen(node.path))}
              onKeyDown={(e) => onKey(e, row, i)}
              title={node.path}
              className={`group flex h-7 w-full items-center gap-1.5 rounded-sm pr-2 text-left text-[13px] outline-none transition-colors duration-100 focus-visible:bg-surface-2 focus-visible:ring-1 focus-visible:ring-accent ${
                isActive ? "bg-accent-soft text-fg" : "text-dim hover:bg-surface-2 hover:text-fg"
              }`}
              style={{ paddingLeft: 8 + depth * 12 }}
            >
              {node.dir ? (
                <>
                  <ChevronRight size={12} className={`shrink-0 text-faint transition-transform duration-150 ${isOpen ? "rotate-90" : ""}`} aria-hidden />
                  {isOpen ? <FolderOpen size={14} className="shrink-0 text-faint" aria-hidden /> : <Folder size={14} className="shrink-0 text-faint" aria-hidden />}
                </>
              ) : (
                <>
                  <span className="w-3 shrink-0" aria-hidden />
                  <FileIcon name={node.name.split("/").pop() ?? node.name} />
                </>
              )}
              <span className={`truncate ${q ? "font-mono text-[12px]" : ""}`}>{node.name}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
})
