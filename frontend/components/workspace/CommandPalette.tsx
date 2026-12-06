"use client"

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { CornerDownLeft, Search } from "lucide-react"

export type Command = {
  id: string
  group: string
  label: string
  hint?: string
  icon?: ReactNode
  keywords?: string
  run: () => void
}

// Subsequence match with a score: consecutive and word-start hits rank higher.
function score(text: string, q: string) {
  if (!q) return 1
  const t = text.toLowerCase()
  const direct = t.indexOf(q)
  if (direct >= 0) return 100 - direct + (direct === 0 || /[\s/._-]/.test(t[direct - 1] ?? "") ? 20 : 0)
  let i = 0
  let s = 0
  for (const ch of t) {
    if (ch === q[i]) {
      i += 1
      s += 1
      if (i === q.length) return s
    }
  }
  return 0
}

// Keyboard-first navigation for the workspace: actions, files, questions, repositories.
// ↑/↓ to move, Enter to run, Esc to close. Opens with ⌘K / Ctrl+K.
export function CommandPalette({ open, onClose, commands, placeholder = "Search files, questions and actions" }: { open: boolean; onClose: () => void; commands: Command[]; placeholder?: string }) {
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const restore = useRef<HTMLElement | null>(null)
  const id = useId()

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    const scored = commands
      .map((c) => ({ c, s: Math.max(score(c.label, q), score(c.keywords ?? "", q) * 0.6) }))
      .filter((r) => r.s > 0)
    if (q) scored.sort((a, b) => b.s - a.s)
    // Without a query each group stays short; with one, files can fill the list.
    const perGroup = new Map<string, number>()
    return scored
      .filter(({ c }) => {
        const n = (perGroup.get(c.group) ?? 0) + 1
        perGroup.set(c.group, n)
        return n <= (q ? 12 : 6)
      })
      .map((r) => r.c)
  }, [commands, query])

  useEffect(() => {
    if (!open) return
    restore.current = document.activeElement as HTMLElement | null
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when reopened
    setQuery("")
    setActive(0)
    requestAnimationFrame(() => inputRef.current?.focus())
    return () => restore.current?.focus?.()
  }, [open])

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" })
  }, [active])

  if (!open) return null

  const run = (c?: Command) => {
    if (!c) return
    onClose()
    c.run()
  }

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-start justify-center px-3 pt-[12vh]" role="presentation">
      <div className="fade-in absolute inset-0 bg-black/45" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="float pop-in relative w-full max-w-[600px] overflow-hidden">
        <div className="flex items-center gap-2.5 border-b border-line px-3.5">
          <Search size={16} className="shrink-0 text-faint" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1))
              else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0))
              else if (e.key === "Enter") run(results[active])
              else if (e.key === "Escape") onClose()
              else return
              e.preventDefault()
            }}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={results[active] ? `${id}-${active}` : undefined}
            aria-label="Search commands"
            placeholder={placeholder}
            className="h-12 min-w-0 flex-1 bg-transparent text-[14.5px] text-fg outline-none placeholder:text-faint"
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div ref={listRef} id={`${id}-list`} role="listbox" aria-label="Results" className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
          {results.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-faint">Nothing matches “{query}”.</p>}
          {results.map((c, i) => {
            const header = i === 0 || results[i - 1]!.group !== c.group
            return (
              <div key={c.id}>
                {header && <p className="px-2.5 pb-1 pt-2.5 text-[11px] font-medium text-faint">{c.group}</p>}
                <div
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  onMouseMove={() => setActive(i)}
                  onClick={() => run(c)}
                  className={`flex h-9 cursor-pointer items-center gap-2.5 rounded-sm px-2.5 text-[13.5px] ${i === active ? "bg-surface-2 text-fg" : "text-dim"}`}
                >
                  <span className="grid w-4 shrink-0 place-items-center text-faint">{c.icon}</span>
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  {c.hint && <span className="shrink-0 truncate font-mono text-[11.5px] text-faint">{c.hint}</span>}
                  {i === active && <CornerDownLeft size={13} className="shrink-0 text-faint" aria-hidden />}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// The shortcuts the workspace answers to, shown with "?".
export const SHORTCUTS: [string, string][] = [
  ["⌘ K  /  Ctrl K", "Command palette"],
  ["/", "Focus the question box"],
  ["Enter", "Ask"],
  ["Shift Enter", "New line"],
  ["@", "Reference a file in a question"],
  ["[  ]", "Previous / next source"],
  ["Esc", "Close the source inspector"],
  ["Ctrl \\", "Show or hide the sidebar"],
  ["?", "This list"],
]

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center px-4">
      <div className="fade-in absolute inset-0 bg-black/45" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" className="float pop-in relative w-full max-w-sm p-4">
        <h2 id="shortcuts-title" className="text-[14px] font-semibold text-fg">
          Keyboard shortcuts
        </h2>
        <dl className="mt-3 divide-y divide-line">
          {SHORTCUTS.map(([k, v]) => (
            <div key={v} className="flex items-center justify-between gap-4 py-2 text-[13px]">
              <dt className="text-dim">{v}</dt>
              <dd className="font-mono text-[12px] text-fg">{k}</dd>
            </div>
          ))}
        </dl>
        <button type="button" autoFocus onClick={onClose} className="press mt-3 h-8 w-full rounded-sm border border-line-strong text-[13px] text-fg hover:bg-surface-2">
          Close
        </button>
      </div>
    </div>,
    document.body,
  )
}
