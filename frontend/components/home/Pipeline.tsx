"use client"

import { useRef, useState, type KeyboardEvent } from "react"

// "How it works": the five stages from a GitHub URL to a cited answer, as an SVG you can step through.
// Every detail describes what the backend does today.

const STAGES = [
  {
    key: "github",
    name: "GitHub",
    sub: "fetch",
    title: "Fetch the repository",
    body: "Reads the default branch's latest commit and its file list through the GitHub API, then downloads only the files worth indexing. Dependency and build folders, non-text files and oversized files are skipped.",
    seen: "The import form checks the URL and shows the repository before anything starts.",
  },
  {
    key: "parse",
    name: "Parsing",
    sub: "tree-sitter",
    title: "Read the structure",
    body: "Each source file is parsed with tree-sitter and split along declarations. Every chunk keeps its file path, line range and the symbols it defines or calls.",
    seen: "The indexing timeline shows each stage as the worker reports it, with its log.",
  },
  {
    key: "index",
    name: "Indexing",
    sub: "vectors + BM25",
    title: "Build the index",
    body: "Chunks are embedded locally (bge-small-en-v1.5 by default) and stored in a vector index, next to the text that keyword search ranks.",
    seen: "When indexing finishes, the workspace opens with the file tree and a first question.",
  },
  {
    key: "retrieve",
    name: "Retrieval",
    sub: "hybrid search",
    title: "Find the relevant code",
    body: "Your question is scored against every candidate by meaning and by keywords together, with boosts for exact symbol and file names. An optional reranker reads the best ones with the question.",
    seen: "Search mode returns these chunks directly, each with its file and lines.",
  },
  {
    key: "answer",
    name: "Answer",
    sub: "with sources",
    title: "Answer from the sources",
    body: "The model writes only from the retrieved chunks and numbers every claim. Each number maps back to a file and line range. Without a model key you still get the ranked chunks.",
    seen: "Click a number in an answer to open those lines in the source inspector.",
  },
] as const

const W = 960
const NODE_W = 148
const NODE_H = 64
const GAP = (W - 40 - NODE_W * 5) / 4

export function Pipeline() {
  const [active, setActive] = useState(0)
  const svgRefs = useRef<(SVGGElement | null)[]>([])
  const listRefs = useRef<(HTMLButtonElement | null)[]>([])
  const s = STAGES[active]

  const onKey = (e: KeyboardEvent, i: number, list: boolean) => {
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? 4 : null
    if (next === null) return
    e.preventDefault()
    const n = (next + 5) % 5
    setActive(n)
    const refs = list ? listRefs : svgRefs
    refs.current[n]?.focus()
  }

  return (
    <div className="min-w-0">
      {/* Wide: one row of stages joined by flowing connectors */}
      <svg viewBox={`0 0 ${W} 120`} className="hidden w-full md:block" role="tablist" aria-label="Pipeline stages">
        {STAGES.slice(0, -1).map((_, i) => {
          const x1 = 20 + i * (NODE_W + GAP) + NODE_W
          const done = i < active
          return (
            <g key={i}>
              <line x1={x1} y1={60} x2={x1 + GAP} y2={60} stroke="var(--line-strong)" strokeWidth="1.5" />
              <line
                x1={x1}
                y1={60}
                x2={x1 + GAP}
                y2={60}
                stroke="var(--accent)"
                strokeWidth="1.5"
                strokeDasharray="4 4"
                className="flow-dash"
                style={{ opacity: done ? 1 : 0, transition: "opacity 200ms" }}
              />
              <path d={`M${x1 + GAP - 6},55 l6,5 l-6,5`} fill="none" stroke={done ? "var(--accent)" : "var(--line-strong)"} strokeWidth="1.5" />
            </g>
          )
        })}
        {STAGES.map((st, i) => {
          const x = 20 + i * (NODE_W + GAP)
          const on = i === active
          const past = i < active
          return (
            <g
              key={st.key}
              ref={(el) => {
                svgRefs.current[i] = el
              }}
              role="tab"
              tabIndex={on ? 0 : -1}
              aria-selected={on}
              aria-controls="pipeline-detail"
              aria-label={`${i + 1}. ${st.name}`}
              onClick={() => setActive(i)}
              onKeyDown={(e) => onKey(e, i, false)}
              className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-[var(--accent)] [&:focus-visible>rect]:[stroke-width:2.5]"
            >
              <rect
                x={x}
                y={60 - NODE_H / 2}
                width={NODE_W}
                height={NODE_H}
                rx="8"
                fill={on ? "var(--accent-soft)" : "var(--surface)"}
                stroke={on ? "var(--accent)" : past ? "var(--accent-line)" : "var(--line-strong)"}
                strokeWidth={on ? 1.5 : 1}
                style={{ transition: "fill 150ms, stroke 150ms" }}
              />
              <text x={x + 14} y={52} fontSize="11" fill="var(--faint)" fontFamily="var(--font-geist-mono), monospace">
                0{i + 1}
              </text>
              <text x={x + 36} y={52} fontSize="14.5" fontWeight="550" fill="var(--fg)">
                {st.name}
              </text>
              <text x={x + 14} y={74} fontSize="11.5" fill={on ? "var(--accent-text)" : "var(--dim)"} fontFamily="var(--font-geist-mono), monospace">
                {st.sub}
              </text>
            </g>
          )
        })}
      </svg>

      {/* Narrow: the same stages as a vertical list */}
      <div role="tablist" aria-label="Pipeline stages" aria-orientation="vertical" className="grid gap-1.5 md:hidden">
        {STAGES.map((st, i) => (
          <button
            key={st.key}
            ref={(el) => {
              listRefs.current[i] = el
            }}
            type="button"
            role="tab"
            tabIndex={i === active ? 0 : -1}
            aria-selected={i === active}
            aria-controls="pipeline-detail"
            onClick={() => setActive(i)}
            onKeyDown={(e) => onKey(e, i, true)}
            className={`flex h-11 items-center gap-3 rounded-md border px-3 text-left transition-colors duration-100 ${
              i === active ? "border-accent bg-accent-soft" : "border-line bg-surface"
            }`}
          >
            <span className="font-mono text-[11px] text-faint">0{i + 1}</span>
            <span className="text-[14.5px] font-medium text-fg">{st.name}</span>
            <span className={`ml-auto font-mono text-[11.5px] ${i === active ? "text-accent-text" : "text-dim"}`}>{st.sub}</span>
          </button>
        ))}
      </div>

      <div id="pipeline-detail" role="tabpanel" aria-live="polite" className="mt-6 grid gap-6 rounded-lg border border-line bg-surface p-5 sm:p-6 md:grid-cols-[1.4fr_1fr]">
        <div key={s.key} className="fade-in">
          <p className="font-mono text-[11.5px] text-faint">
            Stage {active + 1} of 5
          </p>
          <h3 className="mt-1.5 text-[19px] font-semibold tracking-[-0.01em] text-fg">{s.title}</h3>
          <p className="mt-2 max-w-[60ch] text-[15px] leading-7 text-dim">{s.body}</p>
        </div>
        <div key={`${s.key}-seen`} className="fade-in border-line md:border-l md:pl-6">
          <p className="font-mono text-[11.5px] text-faint">What you see</p>
          <p className="mt-1.5 text-[14.5px] leading-6 text-fg">{s.seen}</p>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => setActive((active + 4) % 5)} className="h-8 rounded-sm border border-line px-2.5 text-[13px] text-dim hover:border-line-strong hover:text-fg">
              Previous
            </button>
            <button type="button" onClick={() => setActive((active + 1) % 5)} className="h-8 rounded-sm border border-line px-2.5 text-[13px] text-dim hover:border-line-strong hover:text-fg">
              Next stage
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
