"use client"

import { memo, useEffect, useMemo, useRef } from "react"
import { highlightLines, languageOf } from "./highlight"

// Read-only code with line numbers. `hit` marks the cited lines (absolute line numbers);
// the viewer scrolls them into view when they change.
export const CodeViewer = memo(function CodeViewer({
  code,
  path,
  firstLine = 1,
  hit,
  className = "",
  label,
}: {
  code: string
  path: string
  firstLine?: number
  hit?: { start: number; end: number } | null
  className?: string
  label?: string
}) {
  const lines = useMemo(() => highlightLines(code, languageOf(path)), [code, path])
  const ref = useRef<HTMLDivElement>(null)
  const last = firstLine + lines.length - 1
  const gutter = `calc(${Math.max(2, String(last).length)}ch + 30px)`

  useEffect(() => {
    if (!hit) return
    const row = ref.current?.querySelector<HTMLElement>(`[data-line="${hit.start}"]`)
    const box = ref.current?.closest<HTMLElement>("[data-code-scroll]") ?? ref.current?.parentElement
    if (!row || !box) return
    box.scrollTo({ top: Math.max(0, row.offsetTop - 72), behavior: "smooth" })
  }, [hit, code])

  return (
    <div
      ref={ref}
      role="region"
      data-long={lines.length > 300 ? "" : undefined}
      aria-label={label ?? `Code of ${path}`}
      className={`code-viewer hl relative min-w-max py-3 ${className}`}
      style={{ ["--gutter" as string]: gutter }}
    >
      {lines.map((html, i) => {
        const n = firstLine + i
        const inHit = Boolean(hit && n >= hit.start && n <= hit.end)
        return (
          <div key={n} className="code-row" data-line={n} data-hit={inHit || undefined}>
            <span className="ln" aria-hidden>
              {n}
            </span>
            <span className="tx" dangerouslySetInnerHTML={{ __html: html || " " }} />
          </div>
        )
      })}
    </div>
  )
})
