"use client"

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { button } from "@/lib/ui"
import { GraphCanvas } from "./graph/GraphCanvas"
import { DemoBadge, ImpactPanel, Legend, RelationshipPanel } from "./graph/panels"
import { byId, reach } from "./graph/data"
import { setPreviewTab, type PreviewTab } from "./graph/previewTab"
import { Reveal, SectionHeading, container } from "./motion"

// The three capabilities on one 12-column grid, each with its own composition: copy beside a graph,
// a relationship map beside copy, and a full-width impact report. All of it runs on the sample project.

function Cta({ label, tab }: { label: string; tab: PreviewTab }) {
  return (
    <a href="#preview" onClick={() => setPreviewTab(tab)} className={button("tonal", "md", "mt-8")}>
      {label}
    </a>
  )
}

function Frame({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`min-w-0 overflow-hidden rounded-md border border-line bg-surface ${className}`}>{children}</div>
}

// 01. Dependency graph: expand or collapse the indirect branches of the selected node.
function DependencyGraphSection() {
  const [selected, setSelected] = useState("auth")
  const [expanded, setExpanded] = useState(true)
  const all = reach(selected, "out")
  const direct = [...all.values()].filter((v) => v === 1).length
  const indirect = all.size - direct

  return (
    <section id="dependency-graph" aria-labelledby="dependency-graph-title" className="py-20 lg:py-24">
      <div className={container}>
        <SectionHeading id="dependency-graph-title" label="01 / Dependency graph" title="See how your code connects." />
      </div>
      <div className={`${container} mt-10 grid gap-12 lg:grid-cols-12 lg:items-center lg:gap-x-8`}>
        <div className="lg:col-span-4">
          <p className="max-w-[46ch] text-[17px] leading-7 text-dim">
            Navigate your codebase through an interactive dependency graph. Understand how modules, files, classes, and functions depend on each other.
          </p>
          <Reveal delay={0.1} className="mt-6">
            <Cta label="Explore Dependencies" tab="graph" />
          </Reveal>
        </div>

        <Reveal delay={0.1} className="min-w-0 lg:col-span-8">
          <Frame>
            <div className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="code text-[12.5px] text-dim" aria-live="polite">
                <span className="text-fg">{byId(selected).label}</span> depends on {direct} direct
                {expanded ? ` and ${indirect} indirect` : ""}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={expanded}
                  onClick={() => setExpanded((v) => !v)}
                  className="press code h-9 whitespace-nowrap rounded-sm border border-line-strong px-3 text-[12px] text-fg hover:bg-surface-2"
                >
                  {expanded ? "Collapse indirect" : "Expand indirect"}
                </button>
                <DemoBadge />
              </div>
            </div>
            <div className="overflow-x-auto bg-bg px-2 py-3 sm:px-4 sm:py-5" tabIndex={0} aria-label="Graph, scrolls sideways on small screens">
              <GraphCanvas mode="dependencies" selected={selected} onSelect={setSelected} transitive={expanded} label="Dependencies of the selected node" />
            </div>
            <div className="border-t border-line px-4 py-3">
              <Legend mode="dependencies" />
            </div>
          </Frame>
        </Reveal>
      </div>
    </section>
  )
}

// 02. Code relationships: entities and how they reference each other, not files.
function RelationshipsSection() {
  const [selected, setSelected] = useState("user")
  return (
    <section id="relationships" aria-labelledby="relationships-title" className="border-y border-line bg-surface/50 py-20 lg:py-24">
      <div className={container}>
        <SectionHeading id="relationships-title" label="02 / Code relationships" title="Discover relationships beyond files." />
      </div>
      <div className={`${container} mt-10 grid gap-12 lg:grid-cols-12 lg:items-center lg:gap-x-8`}>
        <div className="lg:order-2 lg:col-span-4 lg:col-start-9">
          <p className="max-w-[46ch] text-[17px] leading-7 text-dim">
            Understand how functions, classes, modules, and components interact across your codebase. Reveal the relationships that traditional file explorers cannot show.
          </p>
          <Reveal delay={0.1} className="mt-6">
            <Cta label="Explore Relationships" tab="relationships" />
          </Reveal>
        </div>
        <Reveal delay={0.1} className="min-w-0 lg:order-1 lg:col-span-8 lg:col-start-1 lg:row-start-1">
          <Frame className="p-4 sm:p-6">
            <RelationshipPanel selected={selected} onSelect={setSelected} />
          </Frame>
        </Reveal>
      </div>
    </section>
  )
}

// 03. Impact analysis: a report, full width, because the answer is a list of consequences.
function ImpactSection() {
  const [selected, setSelected] = useState("parser")
  return (
    <section id="impact" aria-labelledby="impact-title" className="py-20 lg:py-24">
      <div className={`${container} grid gap-12 lg:grid-cols-12 lg:gap-x-8`}>
        <SectionHeading id="impact-title" label="03 / Impact analysis" title="Know the impact before you change." className="lg:col-span-7" />
        <Reveal delay={0.08} className="lg:col-span-5 lg:self-end">
          <p className="max-w-[46ch] text-[17px] leading-7 text-dim">
            Identify what could be affected by a code change. Trace downstream dependencies, uncover potential breaking changes, and make
            safer development decisions.
          </p>
          <div className="flex flex-wrap gap-x-3">
            <Cta label="See the preview" tab="impact" />
            <Link href="/dashboard" className={button("primary", "md", "mt-8")}>
              Analyze impact
            </Link>
          </div>
        </Reveal>

        <Reveal delay={0.12} className="min-w-0 lg:col-span-12">
          <Frame className="p-4 sm:p-6">
            <ImpactPanel selected={selected} onSelect={setSelected} />
          </Frame>
          <p className="mt-4 max-w-[70ch] text-sm leading-6 text-faint">
            This view runs on a sample project. For your own repositories, the impact page shows every file a change can reach, by import
            hops, built from the real import graph. Impact is also a section of every answer.
          </p>
        </Reveal>
      </div>
    </section>
  )
}

export function CodeIntelligence() {
  return (
    <>
      <DependencyGraphSection />
      <RelationshipsSection />
      <ImpactSection />
    </>
  )
}
