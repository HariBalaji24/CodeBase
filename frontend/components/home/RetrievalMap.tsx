"use client"

import { useState } from "react"

// Asset 3: semantic retrieval, schematic. Chunks of the sample repository as points; pick a question
// and the closest chunks light up in rank order. Positions are hand-placed to illustrate the idea,
// not real embeddings, and the caption says so.

type Chunk = { id: string; label: string; x: number; y: number }
const CHUNKS: Chunk[] = [
  { id: "mw", label: "auth/middleware.ts:5-14", x: 92, y: 70 },
  { id: "sess", label: "auth/session.ts:7-17", x: 132, y: 104 },
  { id: "srv-notes", label: "server.ts:12", x: 170, y: 64 },
  { id: "secret", label: "auth/session.ts:4-5", x: 62, y: 124 },
  { id: "zod", label: "notes/routes.ts:7", x: 316, y: 92 },
  { id: "post", label: "notes/routes.ts:14-19", x: 352, y: 132 },
  { id: "json", label: "server.ts:8", x: 284, y: 150 },
  { id: "get", label: "notes/routes.ts:9-12", x: 388, y: 70 },
  { id: "rl", label: "http/rateLimit.ts:4-9", x: 226, y: 236 },
  { id: "srv-rl", label: "server.ts:9", x: 268, y: 262 },
  { id: "health", label: "server.ts:11", x: 186, y: 272 },
  { id: "db", label: "db/client.ts:1-3", x: 420, y: 238 },
  { id: "listen", label: "server.ts:14", x: 110, y: 250 },
]

const QUERIES = [
  { q: "How are requests authenticated?", x: 118, y: 90, hits: ["mw", "sess", "srv-notes", "secret"] },
  { q: "Where is note input validated?", x: 330, y: 112, hits: ["zod", "post", "json", "get"] },
  { q: "Is there any rate limiting?", x: 232, y: 254, hits: ["rl", "srv-rl", "health"] },
]

export function RetrievalMap() {
  const [qi, setQi] = useState(0)
  const query = QUERIES[qi]
  const byId = (id: string) => CHUNKS.find((c) => c.id === id)!

  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface">
      <div role="radiogroup" aria-label="Question" className="flex flex-wrap gap-1 border-b border-line p-2">
        {QUERIES.map((item, i) => (
          <button
            key={item.q}
            type="button"
            role="radio"
            aria-checked={i === qi}
            onClick={() => setQi(i)}
            className={`h-8 rounded-sm px-2.5 text-[13px] transition-colors duration-100 ${i === qi ? "bg-surface-2 text-fg" : "text-dim hover:text-fg"}`}
          >
            {item.q}
          </button>
        ))}
      </div>
      <div className="grid sm:grid-cols-[minmax(0,1fr)_200px]">
        <svg viewBox="0 0 480 320" className="w-full bg-bg" role="img" aria-label={`Schematic: the ${query.hits.length} chunks closest to "${query.q}"`}>
          <defs>
            <pattern id="rm-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M24 0H0V24" fill="none" stroke="var(--line)" strokeWidth="0.6" />
            </pattern>
          </defs>
          <rect width="480" height="320" fill="url(#rm-grid)" opacity="0.6" />
          {query.hits.map((id, rank) => {
            const c = byId(id)
            return <line key={`${qi}-${id}`} x1={query.x} y1={query.y} x2={c.x} y2={c.y} stroke="var(--accent)" strokeWidth={rank === 0 ? 1.6 : 1} strokeOpacity={1 - rank * 0.18} className="fade-in" />
          })}
          {CHUNKS.map((c) => {
            const rank = query.hits.indexOf(c.id)
            const hit = rank >= 0
            return (
              <g key={c.id}>
                <rect x={c.x - 5} y={c.y - 5} width="10" height="10" rx="2" fill={hit ? "var(--accent)" : "var(--surface-2)"} stroke={hit ? "none" : "var(--line-strong)"} style={{ transition: "fill 200ms" }} />
                {hit && (
                  <text x={c.x + 9} y={c.y - 7} fontSize="10.5" fill="var(--fg)" fontFamily="var(--font-geist-mono), monospace">
                    {rank + 1}
                  </text>
                )}
              </g>
            )
          })}
          <g style={{ transform: `translate(${query.x}px, ${query.y}px)`, transition: "transform 300ms cubic-bezier(.2,.7,.2,1)" }} className="motion-reduce:!transition-none">
            <circle r="16" fill="var(--accent-soft)" />
            <circle r="6" fill="var(--bg)" stroke="var(--accent)" strokeWidth="2" />
          </g>
        </svg>
        <ol className="border-t border-line p-3 sm:border-l sm:border-t-0" aria-label="Closest chunks">
          <li className="mb-2 font-mono text-[11px] uppercase tracking-wide text-faint">Closest chunks</li>
          {query.hits.map((id, i) => (
            <li key={`${qi}-${id}`} className="fade-in flex items-baseline gap-2 py-1 font-mono text-[12px] text-dim">
              <span className="w-3 text-accent-text">{i + 1}</span>
              <span className="min-w-0 break-all text-fg">{byId(id).label}</span>
            </li>
          ))}
        </ol>
      </div>
      <p className="border-t border-line px-3 py-2 text-[12px] text-faint">Schematic. Real positions live in 384 dimensions, and keyword matches are blended in.</p>
    </div>
  )
}
