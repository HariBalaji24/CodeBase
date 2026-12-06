"use client"

import { useLayoutEffect, useMemo, useState, type RefObject } from "react"
import { ArrowUp, AtSign, Square, X } from "lucide-react"
import { FileIcon } from "./FileExplorer"

export type ContextChip = { path: string; range?: { start: number; end: number } }

export const chipLabel = (c: ContextChip) => `${c.path}${c.range ? `:${c.range.start}-${c.range.end}` : ""}`

// The question box. Enter asks, Shift+Enter adds a line, "@" suggests files to reference.
// Attached files (chips) are prepended to the question as plain text, which retrieval reads.
export function ChatComposer({
  textareaRef,
  value,
  onChange,
  onSubmit,
  onStop,
  ready,
  busy,
  agentMode,
  onAgentMode,
  files,
  chips,
  onRemoveChip,
  repoLabel,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>
  value: string
  onChange: (v: string) => void
  onSubmit: () => void
  onStop: () => void
  ready: boolean
  busy: boolean
  agentMode: boolean
  onAgentMode: (on: boolean) => void
  files: string[]
  chips: ContextChip[]
  onRemoveChip: (path: string) => void
  repoLabel: string
}) {
  const [caret, setCaret] = useState(0)
  const [pick, setPick] = useState(0)
  const [dismissed, setDismissed] = useState<number | null>(null)

  // "@term" directly before the caret
  const mention = useMemo(() => {
    const m = /(^|\s)@([\w./-]*)$/.exec(value.slice(0, caret))
    if (!m) return null
    return { term: m[2]!.toLowerCase(), start: caret - m[2]!.length - 1 }
  }, [value, caret])
  const suggestions = useMemo(() => {
    if (!mention || dismissed === mention.start) return []
    const t = mention.term
    return files
      .filter((f) => !t || f.toLowerCase().includes(t))
      .sort((a, b) => (a.split("/").pop()!.toLowerCase().startsWith(t) ? 0 : 1) - (b.split("/").pop()!.toLowerCase().startsWith(t) ? 0 : 1) || a.length - b.length)
      .slice(0, 6)
  }, [mention, files, dismissed])

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [value, textareaRef])

  const insert = (path: string) => {
    if (!mention) return
    const before = value.slice(0, mention.start)
    const after = value.slice(caret)
    const next = `${before}\`${path}\` ${after}`
    onChange(next)
    const pos = before.length + path.length + 3
    requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  const canSend = ready && !busy && value.trim().length > 0

  return (
    <div className="shrink-0 bg-bg px-3 pb-3 pt-2 sm:px-5" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
      <form
        className="relative mx-auto w-full max-w-[760px]"
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        {suggestions.length > 0 && (
          <ul role="listbox" aria-label="Files to reference" className="float pop-in absolute bottom-full left-0 z-20 mb-2 w-full max-w-md overflow-hidden p-1">
            {suggestions.map((f, i) => (
              <li
                key={f}
                role="option"
                aria-selected={i === pick}
                onMouseDown={(e) => {
                  e.preventDefault()
                  insert(f)
                }}
                onMouseMove={() => setPick(i)}
                className={`flex h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-[12.5px] ${i === pick ? "bg-surface-2 text-fg" : "text-dim"}`}
              >
                <FileIcon name={f.split("/").pop() ?? f} />
                <span className="truncate font-mono">{f}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="rounded-lg border border-line-strong bg-surface transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-soft)]">
          {chips.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 px-2.5 pt-2.5" aria-label="Attached context">
              {chips.map((c) => (
                <li key={c.path} className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-sm border border-line bg-surface-2 pl-1.5 pr-0.5 font-mono text-[11.5px] text-dim">
                  <FileIcon name={c.path.split("/").pop() ?? c.path} />
                  <span className="truncate">{chipLabel(c)}</span>
                  <button type="button" onClick={() => onRemoveChip(c.path)} aria-label={`Remove ${c.path}`} className="grid h-5 w-5 place-items-center rounded-[4px] text-faint hover:bg-line hover:text-fg">
                    <X size={11} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label htmlFor="ask" className="sr-only">
            Ask a question about {repoLabel}
          </label>
          <textarea
            id="ask"
            ref={textareaRef}
            value={value}
            onChange={(e) => {
              onChange(e.target.value)
              setCaret(e.target.selectionStart)
              setPick(0)
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (suggestions.length) {
                if (e.key === "ArrowDown") setPick((p) => (p + 1) % suggestions.length)
                else if (e.key === "ArrowUp") setPick((p) => (p - 1 + suggestions.length) % suggestions.length)
                else if (e.key === "Enter" || e.key === "Tab") insert(suggestions[pick]!)
                else if (e.key === "Escape") setDismissed(mention?.start ?? null)
                else return
                e.preventDefault()
                return
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                onSubmit()
              }
            }}
            disabled={!ready}
            placeholder={ready ? `Ask about ${repoLabel}…  Use @ to reference a file` : "Questions open once indexing finishes"}
            rows={1}
            className="field-in-frame block max-h-[220px] min-h-[44px] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-[14.5px] leading-6 text-fg outline-none placeholder:text-faint disabled:cursor-not-allowed"
          />
          <div className="flex items-center gap-2 px-2 pb-2">
            <div role="radiogroup" aria-label="Answer mode" className="flex rounded-sm border border-line p-0.5">
              {[
                { on: !agentMode, label: "Search", title: "Retrieve relevant code and answer. Fast.", set: false },
                { on: agentMode, label: "Agent", title: "Search, read files, follow symbols and the dependency graph before answering. Slower.", set: true },
              ].map((o) => (
                <button key={o.label} type="button" role="radio" aria-checked={o.on} title={o.title} disabled={busy} onClick={() => onAgentMode(o.set)} className={`press h-6 rounded-[4px] px-2 text-[12px] ${o.on ? "bg-surface-2 text-fg" : "text-faint hover:text-fg"}`}>
                  {o.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={!ready}
              onClick={() => {
                const el = textareaRef.current
                if (!el) return
                const pos = el.selectionStart ?? value.length
                const next = `${value.slice(0, pos)}${pos && !/\s$/.test(value.slice(0, pos)) ? " " : ""}@${value.slice(pos)}`
                onChange(next)
                const at = next.length - value.slice(pos).length
                requestAnimationFrame(() => {
                  el.focus()
                  el.setSelectionRange(at, at)
                  setCaret(at)
                })
              }}
              aria-label="Reference a file"
              title="Reference a file (@)"
              className="press grid h-7 w-7 place-items-center rounded-sm text-faint hover:bg-surface-2 hover:text-fg disabled:opacity-40"
            >
              <AtSign size={14} aria-hidden />
            </button>
            <span className="ml-auto hidden items-center gap-1 text-[11.5px] text-faint sm:flex">
              <kbd className="kbd">↵</kbd> ask <kbd className="kbd ml-1">⇧↵</kbd> new line
            </span>
            {busy ? (
              <button type="button" onClick={onStop} aria-label="Stop waiting for the answer" title="Stop" className="press grid h-8 w-8 place-items-center rounded-sm border border-line-strong text-fg hover:bg-surface-2 max-sm:ml-auto">
                <Square size={11} fill="currentColor" aria-hidden />
              </button>
            ) : (
              <button type="submit" disabled={!canSend} aria-label="Ask" className="press grid h-8 w-8 place-items-center rounded-sm bg-accent text-accent-fg hover:bg-accent-hover disabled:bg-surface-2 disabled:text-faint max-sm:ml-auto">
                <ArrowUp size={16} aria-hidden />
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  )
}
