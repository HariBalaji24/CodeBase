"use client"

import { useId } from "react"
import { KIND_LABEL, NODES, byId, incoming, outgoing, pathTo, reach, type GNode, type Mode } from "./data"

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

function NodePicker({ label, value, onChange }: { label: string; value: string; onChange: (id: string) => void }) {
  const id = useId()
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <label htmlFor={id} className="text-sm text-dim">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="code h-10 max-w-full cursor-pointer rounded-sm border border-line-strong bg-surface-2 px-2.5 text-fg"
      >
        {NODES.map((n) => (
          <option key={n.id} value={n.id}>
            {n.label}
          </option>
        ))}
      </select>
    </div>
  )
}

// ---------------------------------------------------------------- Code relationships

function RelRow({ label, rel, kind, onClick }: { label: string; rel: string; kind: GNode["kind"]; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="press flex w-full items-center gap-2.5 rounded-sm border border-line bg-surface-2 px-3 py-2 text-left hover:border-line-strong">
        <KindDot kind={kind} />
        <span className="code min-w-0 flex-1 truncate text-fg">{label}</span>
        <span className="code shrink-0 text-[11px] text-faint">{rel}</span>
      </button>
    </li>
  )
}

export function RelationshipPanel({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  const node = byId(selected)
  const into = incoming(selected)
  const out = outgoing(selected)

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <NodePicker label="Entity" value={selected} onChange={onSelect} />
        <DemoBadge />
      </div>

      <div
          key={selected}
          className="swap-in mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)] md:items-stretch"
        >
          <div>
            <h4 className="code mb-2 text-[11.5px] uppercase tracking-wide text-faint">Incoming · {into.length}</h4>
            {into.length ? (
              <ul className="grid gap-1.5">
                {into.map((e) => (
                  <RelRow key={e.from} label={byId(e.from).label} rel={e.rel} kind={byId(e.from).kind} onClick={() => onSelect(e.from)} />
                ))}
              </ul>
            ) : (
              <p className="rounded-sm border border-dashed border-line-strong px-3 py-2 text-sm text-faint">Nothing references this entity.</p>
            )}
          </div>

          <div className="flex flex-col justify-center rounded-sm border bg-surface-2 p-4" style={{ borderColor: KIND_COLOR[node.kind] }}>
            <p className="code flex items-center gap-2 text-[11.5px] text-dim">
              <KindDot kind={node.kind} />
              {KIND_LABEL[node.kind]}
            </p>
            <p className="code mt-1 break-all text-base font-medium text-fg">{node.label}</p>
            <p className="code mt-1 break-all text-[11.5px] text-faint">{node.path}</p>
          </div>

          <div>
            <h4 className="code mb-2 text-[11.5px] uppercase tracking-wide text-faint">Outgoing · {out.length}</h4>
            {out.length ? (
              <ul className="grid gap-1.5">
                {out.map((e) => (
                  <RelRow key={e.to} label={byId(e.to).label} rel={e.rel} kind={byId(e.to).kind} onClick={() => onSelect(e.to)} />
                ))}
              </ul>
            ) : (
              <p className="rounded-sm border border-dashed border-line-strong px-3 py-2 text-sm text-faint">This entity depends on nothing here.</p>
            )}
          </div>
      </div>
      <p className="mt-4 text-sm text-faint">Select any entity to re-centre the map on it.</p>
    </div>
  )
}

// ---------------------------------------------------------------- Impact analysis

export function ImpactPanel({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  const node = byId(selected)
  const affected = [...reach(selected, "in")].sort((a, b) => a[1] - b[1] || byId(a[0]).label.localeCompare(byId(b[0]).label))
  const direct = affected.filter(([, d]) => d === 1).length
  const indirect = affected.length - direct

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <NodePicker label="If I change" value={selected} onChange={onSelect} />
        <DemoBadge />
      </div>

      <div className="mt-4 flex flex-wrap items-baseline gap-x-5 gap-y-1 border-y border-line py-3">
        <p className="code text-fg">{node.path}</p>
        <p className="code text-[12px] text-dim" aria-live="polite">
          {affected.length} affected · <span style={{ color: "var(--sev-high)" }}>{direct} direct</span> ·{" "}
          <span style={{ color: "var(--sev-medium)" }}>{indirect} indirect</span>
        </p>
      </div>

      <div key={selected} className="swap-in">
          {affected.length ? (
            <ul className="divide-y divide-line">
              {affected.map(([id, d]) => {
                const n = byId(id)
                const path = pathTo(id, selected).map((p) => byId(p).label)
                const high = d === 1
                return (
                  <li key={id} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,11rem)_9rem_minmax(0,1fr)] sm:items-center sm:gap-4">
                    <span className="flex items-center gap-2">
                      <KindDot kind={n.kind} />
                      <span className="code truncate text-fg">{n.label}</span>
                    </span>
                    <span className="code whitespace-nowrap text-[11.5px]" style={{ color: high ? "var(--sev-high)" : "var(--sev-medium)" }}>
                      {high ? "High · direct" : "Medium · indirect"}
                    </span>
                    <span className="code break-words text-[11.5px] text-faint">{path.join(" → ")}</span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="py-6 text-sm text-dim">Nothing in this project depends on {node.label}, so changing it affects no other module.</p>
          )}
      </div>
      <p className="mt-3 text-sm text-faint">Severity is a sample rule: direct dependants are high, transitive ones medium.</p>
    </div>
  )
}
