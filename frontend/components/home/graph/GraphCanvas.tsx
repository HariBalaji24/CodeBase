"use client"

import { memo, useId, useMemo, useSyncExternalStore, type KeyboardEvent } from "react"
import {
  COMPACT,
  COMPACT_POS,
  EDGES,
  KIND_LABEL,
  NODES,
  NODE_H,
  NODE_W,
  VIEW_H,
  VIEW_W,
  edgeKey,
  highlight,
  type GEdge,
  type GNode,
  type Mode,
} from "./data"

const KIND_COLOR: Record<GNode["kind"], string> = {
  file: "var(--k-file)",
  function: "var(--k-function)",
  class: "var(--k-class)",
  external: "var(--k-external)",
}

type Tone = "selected" | "direct" | "indirect" | "none"

function nodeColor(node: GNode, tone: Tone, mode: Mode) {
  if (mode === "impact" && tone === "direct") return "var(--sev-high)"
  if (mode === "impact" && tone === "indirect") return "var(--sev-medium)"
  return KIND_COLOR[node.kind]
}

// Edge geometry: right side of the source to the left side of the target, or bottom to top in the same column.
type Pos = Record<string, { x: number; y: number }>

function edgePath(e: GEdge, pos: Pos, nodeW: number) {
  const a = pos[e.from]
  const b = pos[e.to]
  if (Math.abs(a.x - b.x) < 8) {
    const down = b.y > a.y
    const x1 = a.x
    const y1 = a.y + (down ? NODE_H / 2 : -NODE_H / 2)
    const y2 = b.y + (down ? -NODE_H / 2 : NODE_H / 2)
    return { d: `M${x1},${y1} L${x1},${y2}`, mx: x1, my: (y1 + y2) / 2 }
  }
  const dir = b.x > a.x ? 1 : -1
  const x1 = a.x + (dir * nodeW) / 2
  const x2 = b.x - (dir * nodeW) / 2
  const c = Math.abs(x2 - x1) * 0.5
  return {
    d: `M${x1},${a.y} C${x1 + dir * c},${a.y} ${x2 - dir * c},${b.y} ${x2},${b.y}`,
    mx: (x1 + x2) / 2,
    my: (a.y + b.y) / 2,
  }
}

function edgeStyle(tone: "direct" | "indirect" | undefined, mode: Mode) {
  if (!tone) return { stroke: "var(--line-strong)", width: 1, dash: undefined, marker: "muted" }
  if (mode === "impact") {
    return tone === "direct"
      ? { stroke: "var(--sev-high)", width: 1.8, dash: undefined, marker: "high" }
      : { stroke: "var(--sev-medium)", width: 1.5, dash: "5 4", marker: "medium" }
  }
  if (mode === "relationships") return { stroke: "var(--k-function)", width: 1.6, dash: undefined, marker: "rel" }
  return tone === "direct"
    ? { stroke: "var(--fg)", width: 1.7, dash: undefined, marker: "fg" }
    : { stroke: "var(--dim)", width: 1.4, dash: "5 4", marker: "dim" }
}

const MARKER_FILL: Record<string, string> = {
  muted: "var(--line-strong)",
  fg: "var(--fg)",
  dim: "var(--dim)",
  high: "var(--sev-high)",
  medium: "var(--sev-medium)",
  rel: "var(--k-function)",
}

type Props = {
  mode: Mode
  selected: string
  onSelect: (id: string) => void
  /** dependencies and impact: also light up indirect (transitive) nodes */
  transitive?: boolean
  /** print the relationship kind on highlighted edges */
  edgeLabels?: boolean
  label?: string
}

const DESKTOP_POS: Pos = Object.fromEntries(NODES.map((n) => [n.id, { x: n.x, y: n.y }]))
const COMPACT_W = 140

// Below 640px the compact two-column layout is used.
const query = "(max-width: 639px)"
function useCompact() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query)
      m.addEventListener("change", cb)
      return () => m.removeEventListener("change", cb)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

function GraphCanvasBase({ mode, selected, onSelect, transitive = true, edgeLabels = false, label = "Dependency graph preview" }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "")
  const hl = useMemo(() => highlight(mode, selected, transitive), [mode, selected, transitive])
  const compact = useCompact()
  const pos = compact ? COMPACT_POS : DESKTOP_POS
  const nodeW = compact ? COMPACT_W : NODE_W
  const [vw, vh] = compact ? [COMPACT.w, COMPACT.h] : [VIEW_W, VIEW_H]
  const edgeData = useMemo(() => EDGES.map((e) => ({ e, ...edgePath(e, pos, nodeW) })), [pos, nodeW])

  function onKey(ev: KeyboardEvent, id: string) {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault()
      onSelect(id)
    }
  }

  return (
    <svg viewBox={`0 0 ${vw} ${vh}`} role="group" aria-label={label} className={`mx-auto block h-auto w-full select-none ${compact ? "max-w-[360px]" : "min-w-[560px]"}`}>
      <defs>
        {Object.entries(MARKER_FILL).map(([k, fill]) => (
          <marker key={k} id={`${uid}-${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0,0.5 L7,4 L0,7.5 z" fill={fill} />
          </marker>
        ))}
      </defs>

      {/* edges: quiet by default, drawn in when they join the selection */}
      {edgeData.map(({ e, d, mx, my }) => {
        const tone = hl.edges.get(edgeKey(e))
        const st = edgeStyle(tone, mode)
        const common = {
          d,
          fill: "none",
          stroke: st.stroke,
          strokeWidth: st.width,
          strokeDasharray: st.dash,
          markerEnd: `url(#${uid}-${st.marker})`,
        }
        return (
          <g key={edgeKey(e)}>
            {tone ? (
              // re-keyed per selection so the edge draws in each time it joins the highlight
              st.dash ? (
                <path key={`${selected}-${mode}-${tone}`} {...common} className="edge-fade" />
              ) : (
                <path key={`${selected}-${mode}-${tone}`} {...common} pathLength={1} strokeDasharray="1" className="edge-draw" />
              )
            ) : (
              <path {...common} opacity={0.7} />
            )}
            {tone && edgeLabels && (
              <g transform={`translate(${mx},${my})`} aria-hidden>
                <rect x={-31} y={-9} width={62} height={17} rx={2} fill="var(--surface)" stroke="var(--line-strong)" />
                <text y={3} textAnchor="middle" style={{ fontFamily: "var(--font-mono)", fontSize: 9.5 }} fill="var(--dim)">
                  {e.rel}
                </text>
              </g>
            )}
          </g>
        )
      })}

      {/* nodes */}
      {NODES.map((n) => {
        const tone: Tone = hl.nodes.get(n.id) ?? "none"
        const dimmed = tone === "none"
        const color = nodeColor(n, tone, mode)
        const isSel = tone === "selected"
        return (
          <g
            key={n.id}
            className="graph-node"
            transform={`translate(${pos[n.id].x - nodeW / 2},${pos[n.id].y - NODE_H / 2})`}
            role="button"
            tabIndex={0}
            aria-pressed={isSel}
            aria-label={`${n.label}, ${KIND_LABEL[n.kind].toLowerCase()}${isSel ? ", selected" : ""}`}
            onClick={() => onSelect(n.id)}
            onKeyDown={(ev) => onKey(ev, n.id)}
            style={{ opacity: dimmed ? 0.42 : 1, transition: "opacity 200ms cubic-bezier(0.23,1,0.32,1)" }}
          >
            <rect
              key={isSel ? `sel-${selected}` : "rest"}
              className={`node-box ${isSel ? "node-pop" : ""}`}
              width={nodeW}
              height={NODE_H}
              rx={4}
              fill={isSel ? `color-mix(in oklab, ${color} 18%, var(--surface))` : "var(--surface-2)"}
              stroke={isSel ? "var(--fg)" : color}
              strokeWidth={isSel ? 1.8 : 1}
              strokeDasharray={n.kind === "external" ? "3 3" : tone === "indirect" ? "4 3" : undefined}
              style={{ transition: "fill 200ms, stroke 200ms" }}
            />
            <circle cx={11} cy={NODE_H / 2} r={3.5} fill={color} />
            <text x={21} y={NODE_H / 2 + 3.6} style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }} fill="var(--fg)">
              {n.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

export const GraphCanvas = memo(GraphCanvasBase)
