// Index state of a repository: a dot plus a word, never colour alone.

export type IndexState = "queued" | "indexing" | "ready" | "failed"

const TONE: Record<IndexState, { dot: string; text: string; label: string }> = {
  queued: { dot: "bg-faint", text: "text-dim", label: "Queued" },
  indexing: { dot: "bg-accent", text: "text-dim", label: "Indexing" },
  ready: { dot: "bg-ok", text: "text-dim", label: "Indexed" },
  failed: { dot: "bg-err", text: "text-err", label: "Failed" },
}

export function StatusChip({ state, label, className = "" }: { state: IndexState; label?: string; className?: string }) {
  const tone = TONE[state]
  return (
    <span className={`inline-flex items-center gap-2 text-[13px] font-medium ${tone.text} ${className}`}>
      <span className="relative grid h-2 w-2 place-items-center" aria-hidden>
        {state === "indexing" && (
          <span className="absolute inset-0 rounded-full bg-accent motion-safe:animate-[live-ring_2.4s_var(--ease-out)_infinite]" />
        )}
        <span className={`relative h-2 w-2 rounded-full ${tone.dot}`} />
      </span>
      {label ?? tone.label}
    </span>
  )
}
