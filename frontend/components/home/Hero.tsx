"use client"

import { useMemo, useState, type CSSProperties } from "react"
import Link from "next/link"
import { useAuth } from "@/components/auth/AuthProvider"
import { button } from "@/lib/ui"
import { useRepoSubmit } from "@/lib/useRepoSubmit"
import { GraphCanvas } from "./graph/GraphCanvas"
import { byId, reach } from "./graph/data"
import { DemoBadge, Legend } from "./graph/panels"
import { container } from "./motion"

const d = (s: number) => ({ ["--delay" as string]: `${s}s` }) as CSSProperties

// The hero's centrepiece: the graph itself, on sample data, already showing a change rippling outward.
function HeroGraph() {
  const [selected, setSelected] = useState("parser")
  const node = byId(selected)
  const { deps, affected } = useMemo(() => ({ deps: reach(selected, "out").size, affected: reach(selected, "in").size }), [selected])

  return (
    <figure aria-label="Dependency graph preview on a sample project" className="min-w-0">
      <div className="overflow-hidden rounded-md border border-line bg-surface shadow-[0_40px_80px_-48px_rgb(0_0_0/0.9)]">
        <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <span className="code min-w-0 truncate text-[13px] text-fg">{node.path}</span>
          <DemoBadge className="shrink-0" />
        </div>
        <div className="overflow-x-auto bg-bg px-2 py-3 sm:px-4 sm:py-5" tabIndex={0} aria-label="Graph, scrolls sideways on small screens">
          <GraphCanvas mode="impact" selected={selected} onSelect={setSelected} label="Impact of changing the selected file" />
        </div>
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="code text-[12.5px] text-dim" aria-live="polite">
            <span className="text-fg">{deps}</span> {deps === 1 ? "dependency" : "dependencies"}
            <span className="px-2 text-faint">·</span>
            <span style={{ color: "var(--sev-high)" }}>
              {affected} affected {affected === 1 ? "module" : "modules"}
            </span>
          </p>
          <Legend mode="impact" />
        </div>
      </div>
      <figcaption className="mt-3 text-sm text-faint">Select a node to see what depends on it. Sample data, not your repository.</figcaption>
    </figure>
  )
}

export function Hero() {
  const { status } = useAuth()
  const { url, error, change, handleSubmit } = useRepoSubmit()
  const isAuthenticated = status === "authenticated"

  return (
    <section id="overview" aria-labelledby="hero-title" className="pb-16 pt-32 sm:pt-36 lg:pb-24 lg:pt-40">
      <div className={`${container} flex flex-col items-center text-center`}>
        <p className="rise eyebrow" style={d(0)}>
          Code intelligence for GitHub repositories
        </p>
        <h1
          id="hero-title"
          className="rise mt-5 max-w-[22ch] font-display text-[clamp(2.25rem,5.2vw,4rem)] font-semibold leading-[1.04] tracking-[-0.035em] text-fg text-balance"
          style={d(0.06)}
        >
          Understand any codebase before you change it
        </h1>
        <p className="rise mt-6 max-w-[58ch] text-lg leading-8 text-dim" style={d(0.14)}>
          Ask questions in plain language and get answers that cite the exact files and lines. See what depends on a file before you touch it.
        </p>

        <div className="rise mt-9 flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row" style={d(0.22)}>
          <Link href={isAuthenticated ? "/dashboard" : "/auth/signup"} className={button("primary", "lg")}>
            {isAuthenticated ? "Open workspace" : "Get started"}
          </Link>
          <a href="#dependency-graph" className={button("tonal", "lg")}>
            See the dependency graph
          </a>
        </div>

        <form onSubmit={handleSubmit} noValidate className="rise mt-10 w-full max-w-xl text-left" style={d(0.3)}>
          <label htmlFor="repo-url" className="mb-2 block text-center text-sm font-medium text-fg">
            Or index a repository now
          </label>
          <div className="flex flex-col gap-2 rounded-md bg-surface p-1.5 ring-1 ring-line-strong transition-shadow focus-within:ring-accent sm:flex-row">
            <input
              id="repo-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={url}
              onChange={(e) => change(e.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "repo-url-error" : undefined}
              placeholder="https://github.com/owner/repository"
              className="code field-in-frame h-11 w-full min-w-0 flex-1 rounded-sm bg-transparent px-3 text-fg outline-none placeholder:text-faint"
            />
            <button type="submit" className={button("tonal", "md")}>
              Analyze repository
            </button>
          </div>
          {error && (
            <p id="repo-url-error" role="alert" className="mt-3 text-center text-sm text-err">
              {error}
            </p>
          )}
          {!isAuthenticated && (
            <p className="mt-3 text-center text-sm text-faint">
              Already have an account?{" "}
              <Link href="/auth/login" className="link-draw font-medium text-fg">
                Sign in
              </Link>
            </p>
          )}
        </form>

        <div className="rise mt-16 w-full max-w-[980px] text-left" style={d(0.18)}>
          <HeroGraph />
        </div>
      </div>
    </section>
  )
}
