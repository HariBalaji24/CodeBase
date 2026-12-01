"use client"

import { motion } from "framer-motion"

// A single-series horizontal bar chart: one hue, 4px rounded data end anchored at the baseline,
// a direct value label on every bar (few rows), recessive track. Hovering a row highlights it.
// Long lists fold into "Other" so the chart never grows past `max` rows.

export type Bar = { key: string; label: string; value: number }

export function BarChart({
  title,
  note,
  bars,
  color,
  unit,
  max = 6,
}: {
  title: string
  note?: string
  bars: Bar[]
  color: string
  unit: string
  max?: number
}) {
  const sorted = [...bars].sort((a, b) => b.value - a.value)
  const head = sorted.slice(0, max - 1)
  const rest = sorted.slice(max - 1)
  const rows =
    rest.length > 1
      ? [...head, { key: "__other", label: `${rest.length} others`, value: rest.reduce((s, b) => s + b.value, 0) }]
      : sorted
  const top = Math.max(1, ...rows.map((r) => r.value))
  const total = rows.reduce((s, r) => s + r.value, 0)

  return (
    <figure className="m-0 min-w-0 rounded-lg border border-line bg-surface p-5 sm:p-6">
      <figcaption>
        <h3 className="h-section">{title}</h3>
        <p className="mt-1 text-sm text-faint">
          {total.toLocaleString("en-US")} {unit} in total{note ? ` · ${note}` : ""}
        </p>
      </figcaption>

      <ul className="mt-5 grid gap-1">
        {rows.map((row, i) => {
          const pct = (row.value / top) * 100
          return (
            <li
              key={row.key}
              className="group grid grid-cols-[minmax(0,140px)_minmax(0,1fr)_64px] items-center gap-3 rounded-md px-2 py-2 transition-colors duration-150 hover:bg-surface-2 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_72px]"
              title={`${row.label}: ${row.value.toLocaleString("en-US")} ${unit}`}
            >
              <span className="code truncate text-dim group-hover:text-fg">{row.label}</span>
              <span className="h-2.5 overflow-hidden rounded-r-[4px] bg-surface-2" aria-hidden>
                <motion.span
                  className="block h-full rounded-r-[4px]"
                  style={{ background: color }}
                  initial={{ width: 0 }}
                  whileInView={{ width: `${Math.max(pct, 1.5)}%` }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.8, delay: 0.1 + i * 0.07, ease: [0.23, 1, 0.32, 1] }}
                />
              </span>
              <span className="code text-right text-fg">{row.value.toLocaleString("en-US")}</span>
            </li>
          )
        })}
      </ul>
    </figure>
  )
}
