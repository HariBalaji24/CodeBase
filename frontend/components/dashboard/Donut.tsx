"use client"

import { useState } from "react"
import { motion } from "framer-motion"

export type Slice = { key: string; label: string; value: number; color: string }

const R = 74
const C = 2 * Math.PI * R
const EASE = [0.23, 1, 0.32, 1] as const

// Share of a whole as a ring. Each arc draws in one after another; hovering or focusing a legend row
// lifts its arc and dims the rest. The centre holds the total.
export function Donut({ title, slices, unit }: { title: string; slices: Slice[]; unit: string }) {
  const [active, setActive] = useState<string | null>(null)
  const total = slices.reduce((sum, s) => sum + s.value, 0) || 1
  const gap = slices.length > 1 ? 3 : 0

  const arcs = slices.map((slice, index) => {
    const before = slices.slice(0, index).reduce((sum, s) => sum + s.value, 0)
    const length = (slice.value / total) * C
    return { ...slice, length: Math.max(length - gap, 0.5), offset: (before / total) * C }
  })

  return (
    <figure className="m-0 min-w-0 rounded-lg border border-line bg-surface p-5 sm:p-6">
      <figcaption>
        <h3 className="h-section">{title}</h3>
      </figcaption>

      <div className="mt-6 flex flex-col items-center gap-6 sm:flex-row sm:items-center">
        <div className="relative h-[190px] w-[190px] shrink-0">
          <svg viewBox="0 0 190 190" className="h-full w-full -rotate-90" role="img" aria-label={`${title}: ${slices.map((s) => `${s.label} ${Math.round((s.value / total) * 100)}%`).join(", ")}`}>
            <circle cx="95" cy="95" r={R} fill="none" strokeWidth="18" className="stroke-surface-2" />
            {arcs.map((arc, index) => (
              <motion.circle
                key={arc.key}
                cx="95"
                cy="95"
                r={R}
                fill="none"
                strokeWidth={active === arc.key ? 22 : 18}
                strokeLinecap="butt"
                stroke={arc.color}
                strokeDashoffset={-arc.offset}
                initial={{ strokeDasharray: `0 ${C}` }}
                animate={{ strokeDasharray: `${arc.length} ${C - arc.length}`, opacity: active && active !== arc.key ? 0.3 : 1 }}
                transition={{ strokeDasharray: { duration: 0.8, delay: 0.15 + index * 0.12, ease: EASE }, opacity: { duration: 0.2 } }}
                style={{ transition: "stroke-width 160ms ease-out" }}
              />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <div>
              <div className="tnum font-display text-[28px] font-semibold leading-none text-fg">{total.toLocaleString("en-US")}</div>
              <div className="mt-1 text-[12px] text-faint">{unit}</div>
            </div>
          </div>
        </div>

        <ul className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
          {slices.map((slice) => (
            <li key={slice.key}>
              <button
                type="button"
                onMouseEnter={() => setActive(slice.key)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(slice.key)}
                onBlur={() => setActive(null)}
                className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: slice.color }} aria-hidden />
                <span className="code min-w-0 flex-1 truncate text-dim">{slice.label}</span>
                <span className="tnum code shrink-0 text-fg">{Math.round((slice.value / total) * 100)}%</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  )
}
