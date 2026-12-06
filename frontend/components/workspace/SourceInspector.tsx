"use client"

import { useEffect, useState } from "react"
import { ArrowLeft, ChevronLeft, ChevronRight, Copy, FileText, GitFork, Loader2, Maximize2, Minimize2, Paperclip, X } from "lucide-react"
import { CodeViewer } from "@/components/code/CodeViewer"
import { copyText } from "@/components/ui/Toast"
import { iconButton, button } from "@/lib/ui"
import { readRepositoryFile, type FileContent, type SearchHit } from "@/services/analysis.service"
import { FileIcon } from "./FileExplorer"

export type InspectorTarget =
  | { kind: "cite"; hits: SearchHit[]; index: number; turn: number }
  | { kind: "file"; path: string }

// Files already read this session, so stepping between sources does not refetch.
const cache = new Map<string, FileContent>()
const keyOf = (owner: string, repo: string, path: string) => `${owner}/${repo}:${path}`

export function githubUrl(repoUrl: string, path: string, range?: { start: number; end: number }) {
  const base = repoUrl.replace(/\.git$/, "").replace(/\/+$/, "")
  return `${base}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}${range ? `#L${range.start}-L${range.end}` : ""}`
}

// The evidence panel: a cited excerpt (or a whole file) with its lines highlighted.
// Step through an answer's sources with the arrows, or [ and ].
export function SourceInspector({
  owner,
  repo,
  repoUrl,
  target,
  expanded,
  onExpand,
  onNavigate,
  onClose,
  onDependencies,
  onAttach,
  mobile = false,
}: {
  owner: string
  repo: string
  repoUrl: string
  target: InspectorTarget
  expanded: boolean
  onExpand: (on: boolean) => void
  onNavigate: (index: number) => void
  onClose: () => void
  onDependencies: (path: string) => void
  onAttach: (path: string, range?: { start: number; end: number }) => void
  mobile?: boolean
}) {
  const hit = target.kind === "cite" ? target.hits[target.index] : null
  const path = hit ? hit.path : target.kind === "file" ? target.path : ""
  const range = hit ? { start: hit.startLine, end: hit.endLine } : null

  // Citations open on the excerpt; "Full file" loads the file around it. Files always open whole.
  const [wantFull, setWantFull] = useState(false)
  const showFull = target.kind === "file" || wantFull
  const key = keyOf(owner, repo, path)
  const [loaded, setLoaded] = useState<{ key: string; file: FileContent | null; error: string } | null>(() =>
    cache.has(key) ? { key, file: cache.get(key)!, error: "" } : null,
  )
  const current = loaded?.key === key ? loaded : cache.has(key) ? { key, file: cache.get(key)!, error: "" } : null

  useEffect(() => {
    if (!showFull || !path || cache.has(key)) return
    let cancelled = false
    readRepositoryFile(owner, repo, path)
      .then((file) => {
        cache.set(key, file)
        if (!cancelled) setLoaded({ key, file, error: "" })
      })
      .catch((err) => !cancelled && setLoaded({ key, file: null, error: err instanceof Error ? err.message : "Could not read the file." }))
    return () => {
      cancelled = true
    }
  }, [showFull, owner, repo, path, key])

  const loading = showFull && !current
  const code = showFull ? (current?.file?.content ?? null) : (hit?.content ?? null)
  const firstLine = showFull ? (current?.file?.startLine ?? 1) : (hit?.startLine ?? 1)
  const dir = path.split("/").slice(0, -1).join("/")
  const name = path.split("/").pop() ?? path
  const count = target.kind === "cite" ? target.hits.length : 0

  return (
    <section aria-label="Source inspector" className="flex h-full min-h-0 flex-col bg-sidebar">
      {/* header: which source, where it lives */}
      <header className="shrink-0 border-b border-line">
        <div className="flex h-11 items-center gap-1 pl-2 pr-1.5">
          {mobile && (
            <button type="button" onClick={onClose} aria-label="Back to conversation" className={iconButton("", "sm")}>
              <ArrowLeft size={16} aria-hidden />
            </button>
          )}
          {target.kind === "cite" ? (
            <div className="flex items-center gap-0.5">
              <button type="button" onClick={() => onNavigate(target.index - 1)} disabled={target.index === 0} aria-label="Previous source" title="Previous source  [" className={iconButton("disabled:opacity-30", "sm")}>
                <ChevronLeft size={15} aria-hidden />
              </button>
              <span className="tnum min-w-[4.5rem] text-center font-mono text-[12px] text-dim" aria-live="polite">
                Source <span className="text-fg">{target.index + 1}</span>/{count}
              </span>
              <button type="button" onClick={() => onNavigate(target.index + 1)} disabled={target.index >= count - 1} aria-label="Next source" title="Next source  ]" className={iconButton("disabled:opacity-30", "sm")}>
                <ChevronRight size={15} aria-hidden />
              </button>
            </div>
          ) : (
            <span className="flex items-center gap-1.5 pl-1 text-[12.5px] text-dim">
              <FileText size={14} aria-hidden /> File
            </span>
          )}
          <div className="ml-auto flex items-center">
            {!mobile && (
              <button type="button" onClick={() => onExpand(!expanded)} aria-label={expanded ? "Exit full screen" : "Full screen"} title={expanded ? "Exit full screen" : "Full screen"} className={iconButton("", "sm")}>
                {expanded ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
              </button>
            )}
            {!mobile && (
              <button type="button" onClick={onClose} aria-label="Close source inspector" title="Close  Esc" className={iconButton("", "sm")}>
                <X size={15} aria-hidden />
              </button>
            )}
          </div>
        </div>

        <div className="px-3 pb-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileIcon name={name} />
            <h2 className="min-w-0 truncate font-mono text-[13px] font-medium text-fg" title={path}>
              {name}
            </h2>
            {range && (
              <span className="tnum shrink-0 rounded-xs bg-accent-soft px-1.5 py-px font-mono text-[11.5px] text-accent-text">
                L{range.start}–{range.end}
              </span>
            )}
          </div>
          {dir && (
            <button type="button" onClick={() => copyText(path, "Path copied")} title="Copy path" className="mt-1 block max-w-full truncate text-left font-mono text-[11.5px] text-faint hover:text-dim">
              {dir}/
            </button>
          )}
        </div>

        {/* actions */}
        <div className="flex flex-wrap items-center gap-1 border-t border-line px-2 py-1.5">
          {target.kind === "cite" && (
            <div role="group" aria-label="Extent" className="mr-1 flex rounded-sm border border-line p-0.5">
              {[
                { on: !wantFull, label: "Excerpt", set: false },
                { on: wantFull, label: "Full file", set: true },
              ].map((o) => (
                <button key={o.label} type="button" aria-pressed={o.on} onClick={() => setWantFull(o.set)} className={`press h-6 rounded-[4px] px-2 text-[12px] ${o.on ? "bg-surface-2 text-fg" : "text-dim hover:text-fg"}`}>
                  {o.label}
                </button>
              ))}
            </div>
          )}
          <button type="button" onClick={() => onAttach(path, range ?? undefined)} className={button("ghost", "xs")} title="Add this file to your next question">
            <Paperclip size={13} aria-hidden /> Ask about
          </button>
          <div className="ml-auto flex items-center">
            <button type="button" disabled={!code} onClick={() => code && copyText(code, "Code copied")} aria-label="Copy code" title="Copy code" className={iconButton("", "sm")}>
              <Copy size={14} aria-hidden />
            </button>
            <button type="button" onClick={() => onDependencies(path)} aria-label="Dependencies of this file" title="Imports, importers and change impact" className={iconButton("", "sm")}>
              <GitFork size={14} aria-hidden />
            </button>
            {repoUrl && (
              <a href={githubUrl(repoUrl, path, range ?? undefined)} target="_blank" rel="noopener noreferrer" title="Open on GitHub (default branch)" className={iconButton("", "sm")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/github.svg" alt="" width={14} height={14} className="mark-ink h-3.5 w-3.5 opacity-80" />
                <span className="sr-only">Open on GitHub (opens in a new tab)</span>
              </a>
            )}
          </div>
        </div>
      </header>

      {/* code */}
      <div data-code-scroll tabIndex={0} aria-label="Source code" className="min-h-0 flex-1 overflow-auto bg-bg">
        {loading && (
          <p className="flex items-center gap-2 p-4 text-[13px] text-dim" role="status">
            <Loader2 size={14} className="animate-spin" aria-hidden /> Reading {name}…
          </p>
        )}
        {showFull && current?.error && (
          <div className="p-4 text-[13px] leading-6" role="alert">
            <p className="text-fg">This file could not be read.</p>
            <p className="text-dim">{current.error}</p>
            {hit && (
              <button type="button" onClick={() => setWantFull(false)} className={button("tonal", "xs", "mt-3")}>
                Show the cited excerpt
              </button>
            )}
          </div>
        )}
        {code !== null && <CodeViewer key={`${key}:${showFull}`} code={code} path={path} firstLine={firstLine} hit={range} />}
      </div>

      {/* provenance: where these lines come from */}
      <footer className="flex shrink-0 items-center gap-2 border-t border-line px-3 py-1.5 font-mono text-[11px] text-faint">
        {showFull && current?.file ? (
          <>
            <span>{current.file.totalLines.toLocaleString()} lines</span>
            <span aria-hidden>·</span>
            <span>{current.file.source === "github" ? "file at the indexed commit" : "rebuilt from the index"}</span>
            {!current.file.complete && <span className="text-warn">· some lines missing</span>}
          </>
        ) : hit ? (
          <span>Excerpt retrieved for this answer · {hit.endLine - hit.startLine + 1} lines</span>
        ) : null}
      </footer>
    </section>
  )
}
