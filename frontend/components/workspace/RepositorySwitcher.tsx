"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Check, ChevronsUpDown, Loader2, Plus } from "lucide-react"
import { listRepositories, type IndexedRepo } from "@/services/analysis.service"

let cached: IndexedRepo[] | null = null

export function useRepositories(enabled = true) {
  const [repos, setRepos] = useState<IndexedRepo[] | null>(cached)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!enabled || cached) return
    let cancelled = false
    listRepositories()
      .then((r) => {
        cached = r
        if (!cancelled) setRepos(r)
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Could not load repositories."))
    return () => {
      cancelled = true
    }
  }, [enabled])
  return { repos, error }
}

export const workspaceHref = (repourl: string) => `/analysis?repo=${encodeURIComponent(repourl)}`

// owner/name in the top bar; opens a filterable list of indexed repositories.
export function RepositorySwitcher({ owner, name }: { owner: string; name: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const { repos, error } = useRepositories(open)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    document.addEventListener("pointerdown", down)
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("pointerdown", down)
      document.removeEventListener("keydown", key)
    }
  }, [open])

  const current = `${owner}/${name}`.toLowerCase()
  const list = (repos ?? []).filter((r) => `${r.owner}/${r.repo}`.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="press flex h-8 min-w-0 items-center gap-1.5 rounded-sm px-2 text-[13px] hover:bg-surface-2"
      >
        <span className="truncate text-dim max-sm:hidden">{owner}/</span>
        <span className="truncate font-medium text-fg">{name}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-faint" aria-hidden />
      </button>
      {open && (
        <div className="float pop-in absolute left-0 top-full z-50 mt-1.5 w-[300px] max-w-[calc(100vw-1.5rem)] overflow-hidden">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Switch repository…"
            aria-label="Filter repositories"
            className="h-10 w-full border-b border-line bg-transparent px-3 text-[13px] text-fg outline-none placeholder:text-faint"
          />
          <ul role="listbox" aria-label="Indexed repositories" className="max-h-72 overflow-y-auto p-1">
            {!repos && !error && (
              <li className="flex items-center gap-2 px-2.5 py-2 text-[12.5px] text-faint">
                <Loader2 size={13} className="animate-spin" aria-hidden /> Loading
              </li>
            )}
            {error && <li className="px-2.5 py-2 text-[12.5px] text-err">{error}</li>}
            {repos && list.length === 0 && <li className="px-2.5 py-2 text-[12.5px] text-faint">No match.</li>}
            {list.map((r) => {
              const on = `${r.owner}/${r.repo}`.toLowerCase() === current
              return (
                <li key={`${r.owner}/${r.repo}`} role="option" aria-selected={on}>
                  <Link
                    href={workspaceHref(r.repourl)}
                    onClick={() => setOpen(false)}
                    className={`flex h-8 items-center gap-2 rounded-sm px-2.5 text-[13px] ${on ? "text-fg" : "text-dim hover:bg-surface-2 hover:text-fg"}`}
                  >
                    <span className="truncate">
                      <span className="text-faint">{r.owner}/</span>
                      {r.repo}
                    </span>
                    {on && <Check size={13} className="ml-auto shrink-0 text-accent-text" aria-hidden />}
                  </Link>
                </li>
              )
            })}
          </ul>
          <Link href="/dashboard#import" onClick={() => setOpen(false)} className="flex h-9 items-center gap-2 border-t border-line px-3.5 text-[13px] text-dim hover:bg-surface-2 hover:text-fg">
            <Plus size={13} aria-hidden /> Import a repository
          </Link>
        </div>
      )}
    </div>
  )
}
