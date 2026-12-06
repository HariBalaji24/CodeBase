"use client"

import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useAuth } from "@/components/auth/AuthProvider"
import { button } from "@/lib/ui"
import { useRepoSubmit } from "@/lib/useRepoSubmit"
import { ImportIllustration } from "@/components/illustrations/Illustrations"
import { ArchitectureIso } from "@/components/illustrations/ArchitectureIso"
import { CitationDiagram } from "@/components/illustrations/CitationDiagram"
import { SHORTCUTS } from "@/components/workspace/CommandPalette"
import { GraphCanvas } from "./graph/GraphCanvas"
import { byId, reach } from "./graph/data"
import { DemoBadge, Legend } from "./graph/panels"
import { RetrievalMap } from "./RetrievalMap"
import { Reveal, container } from "./motion"

// The product, one capability per row. Copy and visual swap sides each row; every visual is either
// a real control (the import form) or an illustration on sample data that says so.

function Row({ n, id, title, children, visual, flip = false }: { n: string; id: string; title: string; children: ReactNode; visual: ReactNode; flip?: boolean }) {
  return (
    <div className="grid items-center gap-10 border-t border-line py-14 lg:grid-cols-12 lg:gap-12 lg:py-20">
      <Reveal className={`lg:col-span-5 ${flip ? "lg:order-2 lg:col-start-8" : ""}`}>
        <p className="eyebrow">{n}</p>
        <h3 id={id} className="mt-3 font-display text-[clamp(1.5rem,2.6vw,2rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-fg text-balance">
          {title}
        </h3>
        <div className="mt-4 max-w-[48ch] space-y-4 text-[16px] leading-7 text-dim">{children}</div>
      </Reveal>
      <Reveal delay={0.08} className={`min-w-0 lg:col-span-7 ${flip ? "lg:order-1 lg:col-start-1" : ""}`}>
        {visual}
      </Reveal>
    </div>
  )
}

function ImportForm() {
  const { status } = useAuth()
  const { url, error, change, handleSubmit } = useRepoSubmit()
  return (
    <form onSubmit={handleSubmit} noValidate className="!mt-6">
      <label htmlFor="home-repo-url" className="mb-2 block text-[13.5px] font-medium text-fg">
        GitHub repository URL
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="home-repo-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={url}
          onChange={(e) => change(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "home-repo-url-error" : "home-repo-url-hint"}
          placeholder="github.com/owner/repository"
          className="code h-10 min-w-0 flex-1 rounded-sm border border-line-strong bg-bg px-3 text-[14px] text-fg outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft"
        />
        <button type="submit" className={button("primary", "md", "h-10")}>
          Check repository
        </button>
      </div>
      {error ? (
        <p id="home-repo-url-error" role="alert" className="mt-2 text-[13.5px] text-err">
          {error}
        </p>
      ) : (
        <p id="home-repo-url-hint" className="mt-2 text-[13px] text-faint">
          {status === "authenticated" ? "Nothing is indexed until you confirm." : "You will be asked to sign in first. Nothing is indexed until you confirm."}
        </p>
      )}
    </form>
  )
}

function DependencyPreview() {
  const [selected, setSelected] = useState("parser")
  const node = byId(selected)
  const { deps, affected } = useMemo(() => ({ deps: reach(selected, "out").size, affected: reach(selected, "in").size }), [selected])
  return (
    <figure aria-label="Dependency graph on a sample project" className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-2.5">
        <span className="code min-w-0 truncate text-[12.5px] text-fg">{node.path}</span>
        <DemoBadge />
      </div>
      <div className="overflow-x-auto bg-bg px-2 py-3 sm:px-4 sm:py-4" tabIndex={0} aria-label="Graph, scrolls sideways on small screens">
        <GraphCanvas mode="impact" selected={selected} onSelect={setSelected} label="Impact of changing the selected file" />
      </div>
      <div className="flex flex-col gap-3 border-t border-line px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="code text-[12px] text-dim" aria-live="polite">
          <span className="text-fg">{deps}</span> {deps === 1 ? "dependency" : "dependencies"}
          <span className="px-2 text-faint">·</span>
          <span style={{ color: "var(--sev-high)" }}>
            {affected} affected {affected === 1 ? "module" : "modules"}
          </span>
        </p>
        <Legend mode="impact" />
      </div>
    </figure>
  )
}

function Keymap() {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex h-9 items-center border-b border-line px-4 font-mono text-[11.5px] text-faint">Keyboard · workspace</div>
      <dl className="divide-y divide-line">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={what} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <dt className="text-[14px] text-dim">{what}</dt>
            <dd className="flex shrink-0 gap-1">
              {keys.split(/\s{2}\/\s{2}/)[0].split(/\s+/).map((k) => (
                <kbd key={k} className="kbd">
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function ProductSections() {
  const { status } = useAuth()
  return (
    <section id="product" aria-labelledby="product-title" className="scroll-mt-16">
      <div className={container}>
        <div className="max-w-[640px] pb-4">
          <p className="eyebrow">Product</p>
          <h2 id="product-title" className="h-page mt-3">
            From a URL to an answer you can check.
          </h2>
        </div>

        <Row n="01 · Import" id="import-title" title="Point it at a repository." visual={<ImportIllustration className="w-full" />}>
          <p>Paste a GitHub URL. CodeBase shows the repository first, then indexes it in the background while you watch each stage.</p>
          <ImportForm />
        </Row>

        <Row flip n="02 · Architecture" id="arch-title" title="See the layers before the details." visual={<ArchitectureIso className="w-full" />}>
          <p>Start with an overview question. The answer walks the code from routes to storage, and every claim points at the file that backs it.</p>
          <p>The file tree sits beside the conversation, so you can open any module without leaving the question.</p>
        </Row>

        <Row n="03 · Ask" id="ask-title" title="Ask the way you would ask a teammate." visual={<RetrievalMap />}>
          <p>Questions are matched by meaning and by keywords, so &ldquo;where do we check sessions&rdquo; finds <code className="code text-fg">verifySession</code> even when the words differ.</p>
          <p>Search mode returns the matching code directly. Agent mode can read files and follow references before it answers.</p>
        </Row>

        <Row flip n="04 · Trace to source" id="trace-title" title="Every claim has a line number." visual={<div className="rounded-lg border border-line bg-surface p-4 sm:p-6"><CitationDiagram className="w-full" /></div>}>
          <p>Answers number their sources. Click a number and the source inspector opens those exact lines, with the full file one click away and a link to GitHub.</p>
          <p>If the retrieved code is not enough, the answer says what is missing instead of guessing.</p>
        </Row>

        <Row n="05 · Dependencies" id="deps-title" title="Know what breaks before you change it." visual={<DependencyPreview />}>
          <p>Pick a file and see everything that imports it, directly or through other files, grouped by how many hops away it is.</p>
          <p>
            <Link href={status === "authenticated" ? "/dashboard" : "/auth/signup"} className="link-draw font-medium text-fg">
              Impact analysis
            </Link>{" "}
            runs on your indexed repositories. The graph here uses a sample project.
          </p>
        </Row>

        <Row flip n="06 · Navigate" id="nav-title" title="Stay on the keyboard." visual={<Keymap />}>
          <p>Jump to any file, question or repository from one palette. Reference files with @, step through sources with brackets, and resize or hide every panel.</p>
          <p>Panel sizes are remembered between visits.</p>
        </Row>
      </div>
    </section>
  )
}
