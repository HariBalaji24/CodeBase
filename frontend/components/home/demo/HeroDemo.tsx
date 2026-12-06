"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { ArrowRight, ChevronRight, FolderOpen } from "lucide-react"
import { CodeViewer } from "@/components/code/CodeViewer"
import { FileIcon } from "@/components/workspace/FileExplorer"
import { SAMPLE_ANSWERS, SAMPLE_FILES, SAMPLE_REPO, fileByPath, type SampleCite } from "./sample"

// Asset 1: the product on a small made-up repository. Pick a question, click a citation,
// and the source pane jumps to the cited lines. Same CodeViewer the workspace uses.

function Inline({ text }: { text: string }) {
  return text.startsWith("`") ? <code className="code rounded-[4px] bg-surface-2 px-1 py-px text-[0.92em] text-fg">{text.slice(1, -1)}</code> : <>{text}</>
}

function Tree({ active, onOpen }: { active: string; onOpen: (path: string) => void }) {
  const groups = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const f of SAMPLE_FILES) {
      const dir = f.path.split("/").slice(0, -1).join("/")
      map.set(dir, [...(map.get(dir) ?? []), f.path])
    }
    return [...map]
  }, [])
  return (
    <nav aria-label="Sample repository files" className="py-2 text-[12.5px]">
      {groups.map(([dir, files]) => (
        <div key={dir} className="mb-1">
          <p className="flex items-center gap-1.5 px-3 py-1 font-mono text-faint">
            <FolderOpen className="h-3.5 w-3.5" aria-hidden />
            {dir}
          </p>
          <ul>
            {files.map((p) => (
              <li key={p}>
                <button
                  type="button"
                  onClick={() => onOpen(p)}
                  aria-current={p === active ? "true" : undefined}
                  className={`flex h-7 w-full items-center gap-2 pl-7 pr-3 text-left font-mono transition-colors duration-100 ${
                    p === active ? "bg-accent-soft text-fg" : "text-dim hover:bg-surface-2 hover:text-fg"
                  }`}
                >
                  <FileIcon name={p} />
                  <span className="truncate">{p.split("/").pop()}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}

export function HeroDemo() {
  const [q, setQ] = useState(0)
  const answer = SAMPLE_ANSWERS[q]
  const [view, setView] = useState<{ path: string; cite: SampleCite | null }>({ path: answer.cites[0].path, cite: answer.cites[0] })
  const file = fileByPath(view.path)

  const ask = (i: number) => {
    setQ(i)
    const first = SAMPLE_ANSWERS[i].cites[0]
    setView({ path: first.path, cite: first })
  }
  const cite = (c: SampleCite) => setView({ path: c.path, cite: c })

  return (
    <figure aria-label={`Interactive demo on the sample repository ${SAMPLE_REPO}`} className="min-w-0">
      <div className="overflow-hidden rounded-lg border border-line-strong bg-surface shadow-[var(--shadow-float)]">
        {/* Window bar */}
        <div className="flex h-10 items-center gap-3 border-b border-line bg-sidebar px-3">
          <span className="font-mono text-[12.5px] text-fg">{SAMPLE_REPO}</span>
          <span className="rounded-[4px] border border-warn/40 px-1.5 py-px font-mono text-[10.5px] uppercase tracking-wide text-warn">Sample repository</span>
          <span className="ml-auto hidden font-mono text-[11.5px] text-faint sm:inline">6 files · pre-written answers</span>
        </div>

        <div className="grid min-h-[420px] lg:grid-cols-[176px_minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="hidden border-r border-line bg-sidebar lg:block">
            <Tree active={view.path} onOpen={(path) => setView({ path, cite: null })} />
          </div>

          {/* Conversation */}
          <div className="flex min-w-0 flex-col border-b border-line lg:border-b-0 lg:border-r">
            <div role="tablist" aria-label="Sample questions" className="flex flex-col gap-1 border-b border-line p-2">
              {SAMPLE_ANSWERS.map((a, i) => (
                <button
                  key={a.question}
                  type="button"
                  role="tab"
                  id={`demo-q-${i}`}
                  aria-selected={i === q}
                  aria-controls="demo-answer"
                  onClick={() => ask(i)}
                  className={`flex min-h-9 items-center gap-2 rounded-sm px-2.5 text-left text-[13.5px] transition-colors duration-100 ${
                    i === q ? "bg-surface-2 text-fg" : "text-dim hover:bg-surface-2/60 hover:text-fg"
                  }`}
                >
                  <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${i === q ? "text-accent" : "text-faint"}`} aria-hidden />
                  {a.question}
                </button>
              ))}
            </div>

            <div id="demo-answer" role="tabpanel" aria-labelledby={`demo-q-${q}`} className="flex-1 px-4 py-4 sm:px-5">
              <p className="font-mono text-[11.5px] text-faint">Answer · {answer.cites.length} sources</p>
              <div key={q} className="fade-in mt-3 space-y-3 text-[14.5px] leading-7 text-fg">
                {answer.parts.map((part, i) => (
                  <p key={i}>
                    {part.map((bit, j) => {
                      if (typeof bit === "string") return <Inline key={j} text={bit} />
                      const c = answer.cites.find((x) => x.n === bit)!
                      const on = view.cite === c
                      return (
                        <button
                          key={j}
                          type="button"
                          onClick={() => cite(c)}
                          aria-pressed={on}
                          aria-label={`Source ${c.n}: ${c.path} lines ${c.start} to ${c.end}`}
                          className={`mx-[1px] inline-flex h-[18px] min-w-[18px] -translate-y-[1px] items-center justify-center rounded-[4px] border px-1 align-middle font-mono text-[10.5px] font-medium leading-none transition-colors duration-100 ${
                            on ? "border-accent bg-accent text-accent-fg" : "border-accent-line bg-accent-soft text-accent-text hover:border-accent"
                          }`}
                        >
                          {c.n}
                        </button>
                      )
                    })}
                  </p>
                ))}
              </div>
              <ul className="mt-5 flex flex-wrap gap-1.5" aria-label="Sources">
                {answer.cites.map((c) => (
                  <li key={c.n}>
                    <button
                      type="button"
                      onClick={() => cite(c)}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-sm border px-2 font-mono text-[11.5px] transition-colors duration-100 ${
                        view.cite === c ? "border-accent-line bg-accent-soft text-fg" : "border-line text-dim hover:border-line-strong hover:text-fg"
                      }`}
                    >
                      <span className="text-accent-text">{c.n}</span>
                      {c.path.split("/").pop()}:{c.start}
                      {c.end !== c.start && `-${c.end}`}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-[13px]">
              <span className="text-faint">Your own repository works the same way.</span>
              <Link href="/auth/signup" className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-text hover:underline">
                Try it
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </div>

          {/* Source */}
          <div className="flex min-w-0 flex-col bg-bg">
            <div className="flex h-9 items-center gap-2 border-b border-line px-3">
              <FileIcon name={file.path} />
              <span className="min-w-0 truncate font-mono text-[12px] text-dim">
                {file.path.split("/").slice(0, -1).join("/")}/<span className="text-fg">{file.path.split("/").pop()}</span>
              </span>
              {view.cite && (
                <span className="ml-auto shrink-0 rounded-[4px] bg-accent-soft px-1.5 py-px font-mono text-[11px] text-accent-text">
                  L{view.cite.start}
                  {view.cite.end !== view.cite.start && `–${view.cite.end}`}
                </span>
              )}
            </div>
            <div data-code-scroll tabIndex={0} className="max-h-[320px] flex-1 overflow-auto py-2 lg:max-h-none">
              <CodeViewer code={file.code} path={file.path} hit={view.cite ? { start: view.cite.start, end: view.cite.end } : null} label={`${file.path}, sample source`} />
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-[13px] text-faint">
        Interactive demo on a made-up repository with pre-written answers. Click a numbered citation to jump to its lines.
      </figcaption>
    </figure>
  )
}
