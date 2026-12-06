"use client"

import { memo, useEffect, useState } from "react"
import { AlertTriangle, ArrowUpRight, ChevronRight, Copy, CornerDownRight, RotateCcw } from "lucide-react"
import { AnswerView } from "@/components/ai/AnswerView"
import { copyText } from "@/components/ui/Toast"
import { button } from "@/lib/ui"
import type { AgentStep, RetrievalMetrics, SearchHit } from "@/services/analysis.service"
import { FileIcon } from "./FileExplorer"

export interface ChatMessage {
  id: number
  role: "user" | "assistant"
  content: string
  hits?: SearchHit[]
  steps?: AgentStep[]
  metrics?: RetrievalMetrics
  llmError?: string | null
  failed?: boolean
  stopped?: boolean
}

export type Turn = { question: ChatMessage; answer?: ChatMessage }

export function groupTurns(messages: ChatMessage[]): Turn[] {
  const turns: Turn[] = []
  for (const m of messages) {
    if (m.role === "user") turns.push({ question: m })
    else if (turns.length > 0 && !turns[turns.length - 1]!.answer) turns[turns.length - 1]!.answer = m
  }
  return turns
}

const base = (p: string) => p.split("/").pop() ?? p
const dirOf = (p: string) => p.split("/").slice(0, -1).join("/")

// Questions that follow from what the answer actually cited.
function followUps(hits: SearchHit[]): string[] {
  const files = [...new Set(hits.map((h) => h.path))].slice(0, 2)
  const out = files.map((f) => `What depends on \`${base(f)}\`, and what would a change to it affect?`)
  if (files[0]) out.push(`Walk me through \`${base(files[0])}\` from top to bottom.`)
  return out.slice(0, 3)
}

export const TurnView = memo(function TurnView({
  turn,
  pending,
  last,
  activeSource,
  onCite,
  onRetry,
  onAsk,
}: {
  turn: Turn
  pending: boolean
  last: boolean
  activeSource: number | null
  onCite: (turnId: number, index: number) => void
  onRetry: (question: string) => void
  onAsk: (question: string) => void
}) {
  const { question, answer } = turn
  const hits = answer?.hits ?? []
  const files = new Set(hits.map((h) => h.path)).size
  const agent = Boolean(answer?.steps?.length)
  const ok = answer && !answer.failed

  return (
    <article id={`turn-${question.id}`} className="scroll-mt-4 py-8 first:pt-2 [&+&]:border-t [&+&]:border-line" aria-labelledby={`q-${question.id}`}>
      <h2 id={`q-${question.id}`} className="text-[17px] font-semibold leading-7 tracking-[-0.01em] text-fg">
        {question.content}
      </h2>
      {ok && (
        <p className="mt-1 font-mono text-[11.5px] text-faint">
          {agent ? `agent · ${answer.steps!.length} tool calls` : "search"}
          {hits.length > 0 && ` · ${hits.length} source${hits.length === 1 ? "" : "s"} from ${files} file${files === 1 ? "" : "s"}`}
        </p>
      )}

      <div className="mt-4 min-w-0">
        {pending && <Pending />}

        {answer?.failed && (
          <div role="alert" className="flex items-start gap-3 rounded-md border border-line bg-surface px-4 py-3 text-[14px] leading-6">
            <AlertTriangle size={16} className={`mt-1 shrink-0 ${answer.stopped ? "text-faint" : "text-err"}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-fg">{answer.stopped ? "You stopped this answer." : "This question could not be answered."}</p>
              {!answer.stopped && <p className="break-words text-dim">{answer.content}</p>}
            </div>
            <button type="button" onClick={() => onRetry(question.content)} className={button("tonal", "xs")}>
              <RotateCcw size={12} aria-hidden /> Retry
            </button>
          </div>
        )}

        {ok && answer.steps && answer.steps.length > 0 && <AgentSteps steps={answer.steps} />}

        {ok && (
          <AnswerView
            content={answer.content}
            citeLabel={(n) => {
              const h = hits[n - 1]
              return h ? `${h.path}:${h.startLine}-${h.endLine}` : null
            }}
            onCite={(n) => onCite(question.id, n - 1)}
          />
        )}
        {ok && answer.llmError && <p className="mt-4 text-[13px] text-warn">The written answer or its quality check is unavailable: {answer.llmError}</p>}
        {ok && hits.length === 0 && (
          <p className="mt-4 flex items-start gap-2 text-[13px] leading-5 text-warn">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
            No code was retrieved for this question, so nothing above is backed by a source.
          </p>
        )}
      </div>

      {ok && hits.length > 0 && (
        <section aria-label="Sources" className="mt-6">
          <h3 className="mb-1.5 text-[12px] font-medium text-faint">Sources</h3>
          <ol className="grid gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-2">
            {hits.map((h, i) => {
              const on = activeSource === i
              return (
                <li key={`${h.id}-${i}`} className="bg-bg">
                  <button
                    type="button"
                    onClick={() => onCite(question.id, i)}
                    aria-current={on ? "true" : undefined}
                    className={`group flex h-full w-full items-center gap-2.5 px-3 py-2 text-left transition-colors duration-100 ${on ? "bg-accent-soft" : "hover:bg-surface"}`}
                  >
                    <span className={`tnum grid h-[18px] min-w-[18px] place-items-center rounded-[4px] font-mono text-[10.5px] ${on ? "bg-accent text-accent-fg" : "border border-line-strong text-dim"}`}>{i + 1}</span>
                    <FileIcon name={base(h.path)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[12.5px] text-fg">{base(h.path)}</span>
                      <span className="block truncate font-mono text-[11px] text-faint">{dirOf(h.path) || "/"}</span>
                    </span>
                    <span className="tnum shrink-0 font-mono text-[11px] text-faint">
                      L{h.startLine}–{h.endLine}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {ok && (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => copyText(answer.content, "Answer copied")} className={button("ghost", "xs")}>
            <Copy size={12} aria-hidden /> Copy
          </button>
          <button type="button" onClick={() => onRetry(question.content)} className={button("ghost", "xs")} title="Ask the same question again">
            <RotateCcw size={12} aria-hidden /> Ask again
          </button>
          {answer.metrics && <Quality metrics={answer.metrics} />}
        </div>
      )}

      {ok && last && hits.length > 0 && (
        <ul className="mt-5 grid gap-1" aria-label="Follow-up questions">
          {followUps(hits).map((q) => (
            <li key={q}>
              <button type="button" onClick={() => onAsk(q.replace(/`/g, ""))} className="group flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[13.5px] text-dim hover:bg-surface hover:text-fg">
                <CornerDownRight size={13} className="shrink-0 text-faint" aria-hidden />
                <span className="min-w-0 flex-1">{q.split("`").map((part, i) => (i % 2 ? <code key={i} className="font-mono text-[12.5px] text-fg">{part}</code> : part))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
})

// Real elapsed time only: the backend answers in one response, so there are no fake stage events.
function Pending() {
  const [start] = useState(() => Date.now())
  const [now, setNow] = useState(start)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.floor((now - start) / 1000)
  return (
    <div role="status" aria-live="polite">
      <p className="flex items-center gap-2.5 text-[14px] text-dim">
        <span className="relative grid h-3 w-3 place-items-center" aria-hidden>
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          <span className="absolute inset-0 rounded-full border border-accent motion-safe:animate-[live-ring_1.8s_var(--ease-out)_infinite]" />
        </span>
        Searching the repository and writing an answer
        <span className="tnum font-mono text-[12px] text-faint">{s}s</span>
      </p>
      <div className="mt-4 space-y-2.5" aria-hidden>
        {[88, 72, 80, 46].map((w, i) => (
          <div key={i} className="h-3 animate-pulse rounded-xs bg-surface-2" style={{ width: `${w}%`, animationDelay: `${i * 120}ms` }} />
        ))}
      </div>
    </div>
  )
}

function AgentSteps({ steps }: { steps: AgentStep[] }) {
  const total = steps.reduce((t, s) => t + s.ms, 0)
  return (
    <details className="group mb-5 rounded-md border border-line">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] text-dim hover:text-fg [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} className="text-faint transition-transform duration-150 group-open:rotate-90" aria-hidden />
        Investigation
        <span className="tnum font-mono text-[11.5px] text-faint">
          {steps.length} steps · {(total / 1000).toFixed(1)}s
        </span>
      </summary>
      <ol className="border-t border-line px-3 py-2">
        {steps.map((step, i) => (
          <li key={i} className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-baseline gap-x-2 py-1.5 text-[13px]">
            <span className="tnum font-mono text-[11px] text-faint">{i + 1}</span>
            <div className="min-w-0">
              <span className={`font-mono text-[12.5px] ${step.ok ? "text-fg" : "text-err"}`}>{step.tool}</span>
              <span className="ml-2 truncate font-mono text-[12px] text-faint">{Object.values(step.args).join(", ")}</span>
              <p className="text-[12.5px] leading-5 text-dim">{step.summary}</p>
            </div>
            <span className="tnum font-mono text-[11px] text-faint">{step.ms < 1000 ? `${Math.round(step.ms)}ms` : `${(step.ms / 1000).toFixed(1)}s`}</span>
          </li>
        ))}
      </ol>
    </details>
  )
}

// LLM-judged scores (null when no judge ran). Folded away: useful to check, not to lead with.
function Quality({ metrics }: { metrics: RetrievalMetrics }) {
  const rows = [
    ["Faithfulness", "claims backed by the code", metrics.faithfulness],
    ["Groundedness", "stays inside the excerpts", metrics.groundedness],
    ["Answer relevance", "addresses the question", metrics.answerRelevance],
    ["Context precision", "excerpts that were useful", metrics.contextPrecision],
    ["Context recall", "needed code that was found", metrics.contextRecall],
    ["Retrieval precision", "results that matter", metrics.precision],
    ["Retrieval recall", "relevant code found", metrics.recall],
    ["MRR", "rank of the first good hit", metrics.mrr],
  ].filter((r): r is [string, string, number] => typeof r[2] === "number")
  if (!rows.length) return null
  const tone = (v: number) => (v >= 0.7 ? "text-ok" : v >= 0.4 ? "text-warn" : "text-err")
  return (
    <details className="group w-full sm:w-auto">
      <summary className={`${button("ghost", "xs")} list-none [&::-webkit-details-marker]:hidden`}>
        <ArrowUpRight size={12} className="transition-transform duration-150 group-open:rotate-90" aria-hidden /> Quality check
      </summary>
      <dl className="mt-2 grid gap-x-6 rounded-md border border-line p-3 sm:grid-cols-2">
        {rows.map(([label, hint, v]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 py-1 text-[12.5px]">
            <dt className="text-dim">
              {label} <span className="text-faint">· {hint}</span>
            </dt>
            <dd className={`tnum font-mono ${tone(v)}`}>{Math.round(v * 100)}%</dd>
          </div>
        ))}
        <p className="pt-1 text-[11.5px] text-faint sm:col-span-2">Scored by a second model, not measured against ground truth.</p>
      </dl>
    </details>
  )
}

// First screen of a new conversation: what this repository is, and good first questions.
export function EmptyConversation({ name, files, chunks, onAsk }: { name: string; files?: number; chunks?: number; onAsk: (q: string) => void }) {
  const groups: { title: string; items: string[] }[] = [
    { title: "Orient", items: ["Explain the repository architecture.", "What are the main entry points?", "Which files should I read first?"] },
    { title: "Trace", items: ["How does authentication work?", "Trace the request lifecycle.", "Where is the database initialized?"] },
  ]
  return (
    <section aria-labelledby="empty-title" className="py-10 sm:py-16">
      <p className="font-mono text-[12px] text-faint">
        indexed{typeof files === "number" && ` · ${files.toLocaleString()} files`}
        {typeof chunks === "number" && ` · ${chunks.toLocaleString()} chunks`}
      </p>
      <h1 id="empty-title" className="h-page mt-2">
        What do you want to know about <span className="font-mono text-[0.82em] font-medium text-accent-text">{name}</span>?
      </h1>
      <p className="mt-2 max-w-[60ch] text-[14.5px] leading-6 text-dim">
        Answers are written from code retrieved from this repository. Every claim carries a numbered source you can open beside the conversation.
      </p>
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title}>
            <h2 className="mb-1.5 text-[12px] font-medium text-faint">{g.title}</h2>
            <ul className="divide-y divide-line border-y border-line">
              {g.items.map((q) => (
                <li key={q}>
                  <button type="button" onClick={() => onAsk(q)} className="group flex w-full items-center justify-between gap-3 py-2.5 text-left text-[14px] text-dim transition-colors duration-100 hover:text-fg">
                    {q}
                    <ArrowUpRight size={14} className="shrink-0 text-faint opacity-0 transition-[opacity,transform] duration-150 group-hover:-translate-y-px group-hover:translate-x-px group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
