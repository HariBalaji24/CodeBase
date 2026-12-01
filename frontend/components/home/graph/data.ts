// PREVIEW DATA. These home-page graphs run on a small sample project, and every view that uses it says so.
// Real per-repository impact analysis lives on the /impact page; a full dependency graph and a
// relationships screen are not built yet. All counts shown on the page are computed from this data, never typed in by hand.

export type Kind = "file" | "function" | "class" | "external"
export type RelKind = "imports" | "calls" | "references"

export type GNode = { id: string; label: string; path: string; kind: Kind; x: number; y: number }
export type GEdge = { from: string; to: string; rel: RelKind } // from depends on to

export const VIEW_W = 700
export const VIEW_H = 400
export const NODE_W = 136
export const NODE_H = 30

export const NODES: GNode[] = [
  { id: "routes", label: "routes/index.ts", path: "src/routes/index.ts", kind: "file", x: 85, y: 50 },
  { id: "auth", label: "AuthController", path: "src/controllers/AuthController.ts", kind: "class", x: 85, y: 170 },
  { id: "engine", label: "core/engine.ts", path: "src/core/engine.ts", kind: "file", x: 85, y: 330 },
  { id: "verify", label: "verifyToken", path: "src/auth/verifyToken.ts", kind: "function", x: 275, y: 100 },
  { id: "user", label: "UserService", path: "src/services/UserService.ts", kind: "class", x: 275, y: 230 },
  { id: "session", label: "SessionStore", path: "src/services/SessionStore.ts", kind: "class", x: 275, y: 345 },
  { id: "parser", label: "utils/parser.ts", path: "src/utils/parser.ts", kind: "file", x: 465, y: 150 },
  { id: "db", label: "db/client.ts", path: "src/db/client.ts", kind: "file", x: 465, y: 310 },
  { id: "jwt", label: "jsonwebtoken", path: "node_modules/jsonwebtoken", kind: "external", x: 620, y: 70 },
  { id: "zod", label: "zod", path: "node_modules/zod", kind: "external", x: 620, y: 230 },
]

// Narrow screens: the same graph laid out top to bottom in two columns (dependants above what they use),
// drawn 1:1 so labels stay readable instead of shrinking or scrolling sideways.
export const COMPACT = { w: 340, h: 600 }
export const COMPACT_POS: Record<string, { x: number; y: number }> = {
  routes: { x: 80, y: 30 },
  auth: { x: 80, y: 125 },
  engine: { x: 260, y: 125 },
  verify: { x: 80, y: 225 },
  user: { x: 260, y: 225 },
  parser: { x: 80, y: 330 },
  session: { x: 260, y: 330 },
  jwt: { x: 260, y: 555 },
  db: { x: 260, y: 440 },
  zod: { x: 80, y: 440 },
}

export const EDGES: GEdge[] = [
  { from: "routes", to: "auth", rel: "imports" },
  { from: "auth", to: "user", rel: "calls" },
  { from: "auth", to: "verify", rel: "calls" },
  { from: "user", to: "db", rel: "imports" },
  { from: "user", to: "session", rel: "references" },
  { from: "session", to: "db", rel: "imports" },
  { from: "verify", to: "jwt", rel: "imports" },
  { from: "verify", to: "parser", rel: "calls" },
  { from: "engine", to: "parser", rel: "imports" },
  { from: "engine", to: "zod", rel: "imports" },
  { from: "parser", to: "zod", rel: "imports" },
]

export const KIND_LABEL: Record<Kind, string> = { file: "File", function: "Function", class: "Class", external: "External" }

export const byId = (id: string) => NODES.find((n) => n.id === id)!

export const outgoing = (id: string) => EDGES.filter((e) => e.from === id)
export const incoming = (id: string) => EDGES.filter((e) => e.to === id)

// Breadth-first walk. `dir` "out" follows what a node depends on; "in" follows what depends on it.
// Returns node id -> distance (1 = direct, 2+ = indirect).
export function reach(id: string, dir: "out" | "in"): Map<string, number> {
  const dist = new Map<string, number>()
  let frontier = [id]
  for (let d = 1; frontier.length; d++) {
    const next: string[] = []
    for (const cur of frontier) {
      for (const e of dir === "out" ? outgoing(cur) : incoming(cur)) {
        const other = dir === "out" ? e.to : e.from
        if (other !== id && !dist.has(other)) {
          dist.set(other, d)
          next.push(other)
        }
      }
    }
    frontier = next
  }
  return dist
}

// One shortest dependency path from an affected node back to the changed node, e.g. AuthController -> verifyToken -> parser.ts
export function pathTo(from: string, target: string): string[] {
  const prev = new Map<string, string>([[from, ""]])
  const queue = [from]
  while (queue.length) {
    const cur = queue.shift()!
    if (cur === target) break
    for (const e of outgoing(cur)) {
      if (!prev.has(e.to)) {
        prev.set(e.to, cur)
        queue.push(e.to)
      }
    }
  }
  const out: string[] = []
  for (let c: string | undefined = target; c; c = prev.get(c)) out.unshift(c)
  return out[0] === from ? out : [from]
}

export type Mode = "dependencies" | "relationships" | "impact"

export type Highlight = {
  nodes: Map<string, "selected" | "direct" | "indirect">
  edges: Map<string, "direct" | "indirect">
}

export const edgeKey = (e: GEdge) => `${e.from}>${e.to}`

// Which nodes and edges light up for a selection, per mode.
export function highlight(mode: Mode, selected: string, transitive: boolean): Highlight {
  const nodes: Highlight["nodes"] = new Map([[selected, "selected"]])
  const edges: Highlight["edges"] = new Map()

  if (mode === "relationships") {
    for (const e of [...outgoing(selected), ...incoming(selected)]) {
      edges.set(edgeKey(e), "direct")
      nodes.set(e.from === selected ? e.to : e.from, "direct")
    }
    return { nodes, edges }
  }

  const dir = mode === "impact" ? "in" : "out"
  const dist = reach(selected, dir)
  for (const [id, d] of dist) {
    if (d > 1 && !transitive) continue
    nodes.set(id, d === 1 ? "direct" : "indirect")
  }
  for (const e of EDGES) {
    const a = e.from
    const b = e.to
    if (!nodes.has(a) || !nodes.has(b)) continue
    // an edge belongs to the walk when it connects the selected node or two reached nodes in walk order
    const far = dir === "out" ? b : a
    const near = dir === "out" ? a : b
    const dFar = dist.get(far)
    const dNear = near === selected ? 0 : dist.get(near)
    if (dFar !== undefined && dNear !== undefined && dFar === dNear + 1) edges.set(edgeKey(e), dFar === 1 ? "direct" : "indirect")
  }
  return { nodes, edges }
}
