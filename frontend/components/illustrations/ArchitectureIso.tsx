// Asset 2: isometric architecture. Three layers of a service (HTTP, domain, data) with the modules
// on each and the imports between them. Drawn from boxes in true isometric projection.

const C = Math.cos(Math.PI / 6)
const U = 15 // px per unit
const O = { x: 170, y: 232 }

type P = [number, number, number]
const iso = ([x, y, z]: P) => [O.x + (x - y) * C * U, O.y + (x + y) * 0.5 * U - z * U] as const
const pts = (ps: P[]) => ps.map((p) => iso(p).map((n) => n.toFixed(1)).join(",")).join(" ")

function Box({ x, y, z, w, d, h, tone = "base" }: { x: number; y: number; z: number; w: number; d: number; h: number; tone?: "base" | "plate" | "accent" }) {
  const fill =
    tone === "accent"
      ? { top: "var(--accent)", left: "color-mix(in srgb, var(--accent) 62%, var(--bg))", right: "color-mix(in srgb, var(--accent) 42%, var(--bg))" }
      : tone === "plate"
        ? { top: "var(--surface)", left: "var(--sidebar)", right: "var(--bg)" }
        : { top: "var(--surface-2)", left: "var(--surface)", right: "var(--sidebar)" }
  const stroke = tone === "accent" ? "none" : "var(--line-strong)"
  return (
    <g strokeWidth="0.75" strokeLinejoin="round">
      <polygon points={pts([[x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]])} fill={fill.left} stroke={stroke} />
      <polygon points={pts([[x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]])} fill={fill.right} stroke={stroke} />
      <polygon points={pts([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]])} fill={fill.top} stroke={stroke} />
    </g>
  )
}

type Mod = { x: number; y: number; w: number; d: number; h: number; accent?: boolean }
const LAYERS: { z: number; label: string; mods: Mod[] }[] = [
  { z: 13, label: "http · routes, middleware", mods: [{ x: 1, y: 1, w: 3, d: 3, h: 1.4 }, { x: 6, y: 1, w: 3, d: 3, h: 1, accent: true }, { x: 1, y: 6, w: 3, d: 3, h: 0.8 }] },
  { z: 6.5, label: "domain · services", mods: [{ x: 1, y: 1, w: 3, d: 3, h: 1, accent: true }, { x: 6, y: 1, w: 3, d: 3, h: 1.6 }, { x: 6, y: 6, w: 3, d: 3, h: 1 }] },
  { z: 0, label: "data · clients, schema", mods: [{ x: 3.5, y: 3.5, w: 3, d: 3, h: 1.2, accent: true }, { x: 7, y: 7, w: 2, d: 2, h: 0.6 }] },
]

// Import lines between module tops (from upper layer down to lower), drawn as dashed verticals + runs.
const LINKS: [P, P][] = [
  [[7.5, 2.5, 13], [2.5, 2.5, 7.5]],
  [[2.5, 2.5, 6.5], [5, 5, 1.2]],
]

export function ArchitectureIso({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 540 400" className={className} role="img" aria-label="Isometric diagram: three layers of a service, with the import path from a route through a service to the database client highlighted">
      {[...LAYERS].reverse().map((l) => {
        const [lx, ly] = iso([10, 0, l.z])
        return (
          <g key={l.label}>
            <Box x={0} y={0} z={l.z - 0.4} w={10} d={10} h={0.4} tone="plate" />
            {l.mods.map((m, i) => (
              <Box key={i} x={m.x} y={m.y} z={l.z} w={m.w} d={m.d} h={m.h} tone={m.accent ? "accent" : "base"} />
            ))}
            <line x1={lx + 6} y1={ly} x2={lx + 30} y2={ly} stroke="var(--line-strong)" strokeWidth="1" />
            <text x={lx + 36} y={ly + 4} fill="var(--dim)" fontSize="11.5" fontFamily="var(--font-geist-mono), monospace">
              {l.label}
            </text>
          </g>
        )
      })}
      {LINKS.map(([a, b], i) => {
        const [x1, y1] = iso(a)
        const [x2, y2] = iso(b)
        return <path key={i} d={`M${x1},${y1} L${x2},${y2}`} stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="4 4" className="flow-dash" fill="none" />
      })}
    </svg>
  )
}
