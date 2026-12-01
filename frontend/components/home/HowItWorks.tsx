"use client"

import { Reveal, SectionHeading, container } from "./motion"

// Connect, explore, analyze. Each step's rule draws left to right as the list enters, one after another:
// the order is the point.
const STEPS = [
  {
    n: "01",
    title: "Connect your codebase",
    text: "Paste a GitHub URL. CodeBase downloads the repository, parses it with tree-sitter, chunks it and indexes it in a background worker.",
    detail: "download · parse · chunk · embed · save",
  },
  {
    n: "02",
    title: "Explore relationships",
    text: "Navigate dependencies and discover connections across files, functions, and modules.",
    detail: "imports · calls · references",
  },
  {
    n: "03",
    title: "Analyze the impact",
    text: "Understand the potential consequences of code changes before implementing them.",
    detail: "direct · indirect · potential",
  },
]

export function HowItWorks() {
  return (
    <section id="pipeline" aria-labelledby="pipeline-title" className="border-y border-line bg-surface/50 py-20 lg:py-24">
      <div className={container}>
        <SectionHeading id="pipeline-title" label="How it works" title="Connect, understand, predict." />

        <Reveal as="ol" stagger className="mt-14 grid gap-12 md:grid-cols-3 md:gap-8">
          {STEPS.map((s, i) => (
            <li key={s.n} className="flex flex-col">
              <div className="relative h-px bg-line-strong" aria-hidden>
                <span className="draw-rule absolute inset-0 bg-accent" style={{ ["--delay" as string]: `${0.15 + i * 0.25}s` }} />
              </div>
              <p className="code mt-5 text-[13px] text-accent-text">
                <span className="sr-only">Step </span>
                {s.n}
              </p>
              <h3 className="mt-2 font-display text-[22px] font-semibold leading-tight tracking-[-0.015em] text-fg">{s.title}</h3>
              <p className="mt-3 max-w-[38ch] text-base leading-7 text-dim">{s.text}</p>
              <p className="code mt-auto pt-5 text-[12px] text-faint">{s.detail}</p>
            </li>
          ))}
        </Reveal>
      </div>
    </section>
  )
}
