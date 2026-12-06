"use client"

import { KIND_LABEL, type GNode, type Mode } from "./data"

const KIND_COLOR: Record<GNode["kind"], string> = {
  file: "var(--k-file)",
  function: "var(--k-function)",
  class: "var(--k-class)",
  external: "var(--k-external)",
}

// Every graph on the page carries this, so sample data is never mistaken for the user's repository.
export function DemoBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`code inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xs border border-line-strong px-2 py-0.5 text-[11px] text-dim ${className}`}>
      Preview · sample project
    </span>
  )
}

export function KindDot({ kind }: { kind: GNode["kind"] }) {
  return <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: KIND_COLOR[kind] }} />
}

export function Legend({ mode }: { mode: Mode }) {
  const line = (dashed: boolean, color: string) => (
    <svg width="22" height="8" aria-hidden className="shrink-0">
      <line x1="0" y1="4" x2="22" y2="4" stroke={color} strokeWidth="1.6" strokeDasharray={dashed ? "5 4" : undefined} />
    </svg>
  )
  return (
    <ul className="code flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] text-dim">
      {mode === "impact" ? (
        <>
          <li className="flex items-center gap-1.5">{line(false, "var(--sev-high)")}direct impact</li>
          <li className="flex items-center gap-1.5">{line(true, "var(--sev-medium)")}indirect impact</li>
        </>
      ) : mode === "dependencies" ? (
        <>
          <li className="flex items-center gap-1.5">{line(false, "var(--fg)")}direct dependency</li>
          <li className="flex items-center gap-1.5">{line(true, "var(--dim)")}indirect dependency</li>
        </>
      ) : (
        <li className="flex items-center gap-1.5">{line(false, "var(--k-function)")}relationship</li>
      )}
      {(Object.keys(KIND_LABEL) as GNode["kind"][]).map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <KindDot kind={k} />
          {KIND_LABEL[k].toLowerCase()}
        </li>
      ))}
    </ul>
  )
}
