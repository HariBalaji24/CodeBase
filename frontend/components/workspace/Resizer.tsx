"use client"

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react"

export type PanelSize = { min: number; max: number; initial: number }

// Width of a side panel, remembered across visits.
export function readWidth(key: string, size: PanelSize) {
  if (typeof window === "undefined") return size.initial
  const saved = Number(window.localStorage.getItem(key))
  return saved ? clamp(saved, size) : size.initial
}
export const clamp = (w: number, s: PanelSize) => Math.round(Math.min(s.max, Math.max(s.min, w)))

// A grab strip on a panel's inner edge. Drag it, or focus it and use the arrow keys
// (Home / End for the limits); double-click resets. `edge` is the side of the panel it sits on.
export function Resizer({
  edge,
  width,
  size,
  label,
  controls,
  onResize,
  onCommit,
}: {
  edge: "right" | "left"
  width: number
  size: PanelSize
  label: string
  controls?: string
  onResize: (w: number) => void
  onCommit: (w: number) => void
}) {
  const drag = useRef<{ x: number; w: number; raw: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const dir = edge === "right" ? 1 : -1

  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setDragging(false)
    document.body.style.removeProperty("cursor")
    document.body.style.removeProperty("user-select")
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    onCommit(clamp(d.raw, size))
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      data-dragging={dragging}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, w: width, raw: width }
        setDragging(true)
        document.body.style.cursor = "col-resize"
        document.body.style.userSelect = "none"
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        d.raw = d.w + (e.clientX - d.x) * dir
        onResize(clamp(d.raw, size))
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onCommit(size.initial)}
      onKeyDown={(e) => {
        const step = 16 * dir
        const next =
          e.key === "ArrowLeft" ? width - step : e.key === "ArrowRight" ? width + step : e.key === "Home" ? size.min : e.key === "End" ? size.max : null
        if (next === null) return
        e.preventDefault()
        onCommit(clamp(next, size))
      }}
      className={`group absolute inset-y-0 z-10 w-[9px] cursor-col-resize touch-none ${edge === "right" ? "-right-[5px]" : "-left-[5px]"}`}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-accent opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[dragging=true]:opacity-100"
      />
    </div>
  )
}
