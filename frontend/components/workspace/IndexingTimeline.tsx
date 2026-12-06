"use client"

import type { ReactNode } from "react"
import { Check, ChevronRight, Loader2, RotateCcw, X } from "lucide-react"
import { ErrorIllustration, ImportIllustration } from "@/components/illustrations/Illustrations"
import { explainFailure } from "@/components/ui/States"
import { button } from "@/lib/ui"

// The worker's real stages, in order (backend workers/repo.worker.ts).
export const STAGE_ORDER = ["downloading", "parsing", "chunking", "embedding", "saving"] as const
export type Stage = (typeof STAGE_ORDER)[number]
export type StepStatus = "queued" | "running" | "complete" | "failed"

export const STAGES: Record<Stage, { name: string; text: string }> = {
  downloading: { name: "Download", text: "Fetch the repository archive from GitHub" },
  parsing: { name: "Parse", text: "Discover source files and read their structure with tree-sitter" },
  chunking: { name: "Chunk", text: "Split files into chunks that keep their line ranges and symbols" },
  embedding: { name: "Embed", text: "Turn each chunk into a vector for semantic search" },
  saving: { name: "Save", text: "Write vectors and metadata to the repository index" },
}

export function stageStatus(key: Stage, stage: string, failed: boolean): StepStatus {
  const cur = STAGE_ORDER.indexOf(stage as Stage)
  const idx = STAGE_ORDER.indexOf(key)
  if (failed && cur === idx) return "failed"
  if (stage === "completed" || (cur !== -1 && idx < cur)) return "complete"
  if (!failed && cur === idx) return "running"
  return "queued"
}

function Dot({ status }: { status: StepStatus }) {
  if (status === "complete")
    return (
      <span className="grid h-5 w-5 place-items-center rounded-full bg-accent-soft text-accent-text">
        <Check size={12} strokeWidth={2.5} aria-hidden />
      </span>
    )
  if (status === "failed")
    return (
      <span className="grid h-5 w-5 place-items-center rounded-full bg-err/15 text-err">
        <X size={12} strokeWidth={2.5} aria-hidden />
      </span>
    )
  if (status === "running")
    return (
      <span className="relative grid h-5 w-5 place-items-center rounded-full border border-accent">
        <span className="h-1.5 w-1.5 rounded-full bg-accent" />
        <span className="absolute inset-0 rounded-full border border-accent motion-safe:animate-[live-ring_2s_var(--ease-out)_infinite]" />
      </span>
    )
  return <span className="h-5 w-5 rounded-full border border-dashed border-line-strong" />
}

export function IndexingTimeline({
  repoLabel,
  stage,
  percent,
  message,
  elapsed,
  error,
  waiting,
  onRetry,
  onCancel,
  canCancel,
  cancelling,
  notices,
  logs,
}: {
  repoLabel: string
  stage: string
  percent: number
  message: string
  elapsed: string | null
  error: string
  waiting: boolean
  onRetry: () => void
  onCancel: () => void
  canCancel: boolean
  cancelling: boolean
  notices?: ReactNode
  logs: string[]
}) {
  const failed = Boolean(error)
  const failure = failed ? explainFailure(error) : null
  const doneCount = STAGE_ORDER.filter((k) => stageStatus(k, stage, failed) === "complete").length

  return (
    <section aria-labelledby="indexing-title" className="mx-auto w-full max-w-[680px] px-5 py-10 sm:py-14">
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <p className="font-mono text-[12px] text-faint">{repoLabel}</p>
          <h1 id="indexing-title" className="h-page mt-1.5">
            {failure ? failure.title : waiting ? "Waiting for a worker" : "Indexing the repository"}
          </h1>
          <p className="mt-2 max-w-[56ch] text-[14.5px] leading-6 text-dim">
            {failure
              ? failure.hint
              : "This runs in the background. You can leave this page and come back; questions open as soon as the index is saved."}
          </p>
        </div>
        <div className="hidden w-40 shrink-0 sm:block">{failed ? <ErrorIllustration kind="index" /> : <ImportIllustration />}</div>
      </div>

      {failed && (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onRetry} className={button("primary", "sm")}>
            <RotateCcw size={14} aria-hidden /> {/cancel/i.test(error) ? "Index again" : "Try again"}
          </button>
          <a href="/dashboard" className={button("ghost", "sm")}>
            Back to repositories
          </a>
          {failure && failure.title !== "Indexing failed" && <p className="w-full pt-1 font-mono text-[12px] text-faint">{error}</p>}
        </div>
      )}

      {/* progress summary */}
      {!failed && (
        <div className="mt-8 flex items-end justify-between gap-4">
          <div className="tnum font-mono text-[12.5px] text-dim">
            Step {Math.min(doneCount + 1, STAGE_ORDER.length)} of {STAGE_ORDER.length}
            {elapsed && <span className="text-faint"> · {elapsed} elapsed</span>}
          </div>
          <button type="button" onClick={onCancel} disabled={!canCancel} className={button("ghost", "xs")}>
            {cancelling ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <X size={13} aria-hidden />}
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        </div>
      )}

      <ol className={`relative mt-3 rounded-lg border border-line bg-surface ${failed ? "mt-8" : ""}`}>
        {STAGE_ORDER.map((key, i) => {
          const status = stageStatus(key, stage, failed)
          return (
            <li key={key} className={`relative flex gap-3.5 px-4 py-3.5 ${i > 0 ? "border-t border-line" : ""}`} aria-current={status === "running" ? "step" : undefined}>
              <span className="pt-0.5">
                <Dot status={status} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className={`text-[14px] font-medium ${status === "queued" ? "text-faint" : status === "failed" ? "text-err" : "text-fg"}`}>{STAGES[key].name}</span>
                  <span className="tnum font-mono text-[12px] text-faint">
                    {status === "complete" ? "done" : status === "failed" ? "stopped here" : status === "running" ? `${percent}%` : ""}
                  </span>
                </div>
                <p className={`mt-0.5 text-[13px] leading-5 ${status === "queued" ? "text-faint" : "text-dim"}`}>{STAGES[key].text}</p>
                {status === "running" && (
                  <div className="mt-2.5">
                    <div role="progressbar" aria-label="Overall indexing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 overflow-hidden rounded-full bg-surface-2">
                      <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-[var(--ease-out)]" style={{ width: `${Math.max(percent, 2)}%` }} />
                    </div>
                    <p className="mt-2 font-mono text-[12px] text-dim" aria-live="polite">
                      {message}
                    </p>
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>

      {!failed && stage === "queued" && (
        <p className="mt-3 font-mono text-[12px] text-dim" aria-live="polite">
          {message}
        </p>
      )}

      {notices}

      {logs.length > 0 && (
        <details className="group mt-6">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] text-dim hover:text-fg [&::-webkit-details-marker]:hidden">
            <ChevronRight size={14} className="transition-transform duration-150 group-open:rotate-90" aria-hidden />
            Worker log <span className="text-faint">({logs.length})</span>
          </summary>
          <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-line bg-bg p-3 font-mono text-[12px] leading-5 text-dim">
            {logs.map((line) => line.replace(/^\S+T(\d\d:\d\d:\d\d)\.\d+Z\s+/, "$1  ")).join("\n")}
          </pre>
        </details>
      )}
    </section>
  )
}
