import type { ReactNode } from "react"

// A compact empty or error state: a small drawing, a sentence of what happened, the way forward.
export function EmptyState({
  art,
  title,
  children,
  actions,
  className = "",
  tone = "neutral",
}: {
  art?: ReactNode
  title: string
  children?: ReactNode
  actions?: ReactNode
  className?: string
  tone?: "neutral" | "error"
}) {
  return (
    <div role={tone === "error" ? "alert" : undefined} className={`flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-8 ${className}`}>
      {art && <div className="w-36 shrink-0 sm:w-40">{art}</div>}
      <div className="min-w-0 max-w-[72ch]">
        <h2 className={`text-[15px] font-semibold ${tone === "error" ? "text-fg" : "text-fg"}`}>{title}</h2>
        {children && <div className="mt-1.5 text-[14px] leading-6 text-dim">{children}</div>}
        {actions && <div className="mt-4 flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}

// Translates backend failure text into what the user can do about it.
export function explainFailure(message: string): { title: string; hint: string } {
  const m = message.toLowerCase()
  if (/not found|404|does not exist/.test(m))
    return { title: "Repository not found", hint: "Check the owner and name in the URL. Private repositories need GitHub access the backend can use." }
  if (/403|forbidden|access|denied|private|unauthori/.test(m))
    return { title: "Repository access denied", hint: "The backend could not read this repository. Make sure it is public, or that its GitHub token can read it." }
  if (/too large|size|limit|exceed/.test(m))
    return { title: "Repository too large", hint: "It is over the indexing limit. Try a smaller repository or a fork with fewer files." }
  if (/could not be reached|did not respond|network|timeout|econn/.test(m))
    return { title: "Network interruption", hint: "The backend did not respond. It may be starting up; try again in a moment." }
  if (/cancel/.test(m)) return { title: "Indexing cancelled", hint: "Nothing was saved. Start again when you are ready." }
  if (/unsupported|no source files|no files/.test(m))
    return { title: "Unsupported repository", hint: "No source files the indexer can parse were found." }
  return { title: "Indexing failed", hint: "The worker stopped before the index was saved. The log below has the details." }
}
