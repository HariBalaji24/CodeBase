"use client"

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { Minus, Plus, RotateCcw } from "lucide-react"
import { GraphCanvas } from "./graph/GraphCanvas"
import { KIND_LABEL, byId, incoming, outgoing, reach, type Mode } from "./graph/data"
import { DemoBadge, ImpactPanel, KindDot, Legend, RelationshipPanel } from "./graph/panels"
import { setPreviewTab, usePreviewTab, type PreviewTab } from "./graph/previewTab"
import { Reveal, SectionHeading, container } from "./motion"

const TABS: { id: PreviewTab; label: string; short: string }[] = [
  { id: "graph", label: "Dependency Explorer", short: "Dependencies" },
  { id: "relationships", label: "Relationship Explorer", short: "Relationships" },
  { id: "impact", label: "Impact Analysis", short: "Impact" },
]

const ZOOM = { min: 1, max: 1.8, step: 0.2 }

function SideFacts({ selected }: { selected: string }) {
  const n = byId(selected)
  const deps = reach(selected, "out")
  const dependants = reach(selected, "in")
  const rows: [string, string | number][] = [
    ["Direct dependencies", outgoing(selected).length],
    ["Indirect dependencies", deps.size - outgoing(selected).length],
    ["Direct dependants", incoming(selected).length],
    ["Affected if changed", dependants.size],
  ]
  return (
    <aside aria-label="Selected node" className="min-w-0 border-t border-line p-4 lg:border-l lg:border-t-0">
      <p className="code flex items-center gap-2 text-[11.5px] text-dim">
        <KindDot kind={n.kind} />
        {KIND_LABEL[n.kind]}
      </p>
      <p className="code mt-1 break-all text-base font-medium text-fg">{n.label}</p>
      <p className="code mt-1 break-all text-[11.5px] text-faint">{n.path}</p>
      <dl className="mt-5 divide-y divide-line border-y border-line">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 py-2.5">
            <dt className="text-sm text-dim">{k}</dt>
            <dd className="code text-fg">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm leading-6 text-faint">The selection carries across all three views.</p>
    </aside>
  )
}

function GraphView({ mode, selected, onSelect }: { mode: Mode; selected: string; onSelect: (id: string) => void }) {
  const [zoom, setZoom] = useState(1)
  const btn = "press grid h-9 w-9 place-items-center rounded-sm border border-line-strong text-dim hover:bg-surface-2 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 p-3 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <Legend mode={mode} />
          <div className="flex items-center gap-1.5" role="group" aria-label="Zoom">
            <button type="button" aria-label="Zoom out" className={btn} disabled={zoom <= ZOOM.min} onClick={() => setZoom((z) => Math.max(ZOOM.min, +(z - ZOOM.step).toFixed(1)))}>
              <Minus className="h-4 w-4" aria-hidden />
            </button>
            <span className="code w-12 text-center text-[12px] text-dim" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <button type="button" aria-label="Zoom in" className={btn} disabled={zoom >= ZOOM.max} onClick={() => setZoom((z) => Math.min(ZOOM.max, +(z + ZOOM.step).toFixed(1)))}>
              <Plus className="h-4 w-4" aria-hidden />
            </button>
            <button type="button" aria-label="Reset zoom" className={btn} disabled={zoom === 1} onClick={() => setZoom(1)}>
              <RotateCcw className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
        <div className="overflow-x-auto rounded-sm bg-bg p-2 sm:max-h-[460px] sm:overflow-auto" tabIndex={0} aria-label="Graph canvas, scrollable">
          <div style={{ width: `${zoom * 100}%`, minWidth: zoom > 1 ? 560 * zoom : undefined, transition: "width 200ms cubic-bezier(0.23,1,0.32,1)" }}>
            <GraphCanvas mode={mode} selected={selected} onSelect={onSelect} edgeLabels={mode !== "impact"} label="Interactive graph" />
          </div>
        </div>
      </div>
      <SideFacts selected={selected} />
    </div>
  )
}

function ImpactView({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 p-3 sm:p-4">
        <div className="mb-3">
          <Legend mode="impact" />
        </div>
        <div className="overflow-x-auto rounded-sm bg-bg p-2" tabIndex={0} aria-label="Graph canvas, scrolls sideways on small screens">
          <GraphCanvas mode="impact" selected={selected} onSelect={onSelect} edgeLabels={false} label="Impact of the selected change" />
        </div>
      </div>
      <div className="min-w-0 border-t border-line p-4 lg:border-l lg:border-t-0">
        <ImpactPanel selected={selected} onSelect={onSelect} />
      </div>
    </div>
  )
}

export function Preview() {
  const tab = usePreviewTab()
  const [selected, setSelected] = useState("parser")
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  // The underline slides to the active tab: measured, then moved with a CSS transition.
  const [mark, setMark] = useState({ left: 0, width: 0 })
  useLayoutEffect(() => {
    const measure = () => {
      const el = tabRefs.current[TABS.findIndex((t) => t.id === tab)]
      if (el) setMark({ left: el.offsetLeft, width: el.offsetWidth })
    }
    measure()
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  }, [tab])

  function onKey(e: KeyboardEvent, i: number) {
    const move = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0
    if (!move) return
    e.preventDefault()
    const next = (i + move + TABS.length) % TABS.length
    setPreviewTab(TABS[next].id)
    tabRefs.current[next]?.focus()
  }

  return (
    <section id="preview" aria-labelledby="preview-title" className="border-t border-line py-20 lg:py-24">
      <div className={container}>
        <SectionHeading
          id="preview-title"
          label="Product preview"
          title="From a single code change to the full picture."
          lead="Three views of the same project. Pick a node in one view and it stays selected in the others, so the change you are weighing is the same change everywhere."
        />

        <Reveal delay={0.1} className="mt-12">
          <div className="overflow-hidden rounded-md border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line pr-4">
              <div role="tablist" aria-label="Preview views" className="relative flex overflow-x-auto">
                {TABS.map((t, i) => {
                  const on = tab === t.id
                  return (
                    <button
                      key={t.id}
                      ref={(el) => {
                        tabRefs.current[i] = el
                      }}
                      role="tab"
                      type="button"
                      id={`preview-tab-${t.id}`}
                      aria-selected={on}
                      aria-controls="preview-panel"
                      tabIndex={on ? 0 : -1}
                      onClick={() => setPreviewTab(t.id)}
                      onKeyDown={(e) => onKey(e, i)}
                      className={`press relative h-12 shrink-0 whitespace-nowrap px-3 text-sm font-medium transition-colors sm:px-4 sm:text-[15px] duration-150 ${on ? "text-fg" : "text-dim hover:text-fg"}`}
                    >
                      <span className="sm:hidden">{t.short}</span>
                      <span className="max-sm:hidden">{t.label}</span>
                    </button>
                  )
                })}
                <span
                  aria-hidden
                  className="absolute bottom-0 h-0.5 bg-accent transition-[left,width] duration-300 ease-[var(--ease-out)]"
                  style={{ left: mark.left, width: mark.width }}
                />
              </div>
              <DemoBadge className="my-2" />
            </div>

            <div id="preview-panel" role="tabpanel" aria-labelledby={`preview-tab-${tab}`} className="min-h-[480px]">
              <div key={tab} className="swap-in">
                  {tab === "graph" && <GraphView mode="dependencies" selected={selected} onSelect={setSelected} />}
                  {tab === "relationships" && (
                    <div className="p-4 sm:p-5">
                      <RelationshipPanel selected={selected} onSelect={setSelected} />
                    </div>
                  )}
                  {tab === "impact" && <ImpactView selected={selected} onSelect={setSelected} />}
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  )
}
