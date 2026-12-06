"use client"

import { useState } from "react"
import { Plus } from "lucide-react"
import { Reveal, container } from "./motion"

// Every answer describes behaviour that exists in the code today.
const FAQ = [
  {
    q: "What happens to my repository?",
    a: "CodeBase reads the default branch through the GitHub API, downloads the files worth indexing, parses them with tree-sitter and splits them into chunks that keep their file path and line range. Chunks are embedded and stored in an index that only your questions search.",
  },
  {
    q: "Where do the answers come from?",
    a: "Only from the code retrieved for your question. The model is told never to invent files, functions or dependencies, and to say what is missing when the retrieved code is not enough. Every claim is numbered and links to its lines.",
  },
  {
    q: "What if no model key is configured?",
    a: "Search still works: you get the most relevant chunks, each with its file and line range. Only the written answer is skipped.",
  },
  {
    q: "Is dependency analysis available today?",
    a: "Impact analysis is. Open an indexed repository's impact page, pick a file and see every file that imports it, grouped by import hops. The graphs on this page use a sample project.",
  },
  {
    q: "Do I need an account?",
    a: "Yes. Importing, indexing and asking all require you to be signed in.",
  },
]

export function Faq() {
  const [open, setOpen] = useState<number | null>(null)

  return (
    <section id="faq" aria-labelledby="faq-title" className="scroll-mt-16 border-t border-line py-20 lg:py-24">
      <div className={`${container} grid gap-10 lg:grid-cols-12 lg:gap-12`}>
        <Reveal className="lg:col-span-4">
          <p className="eyebrow">FAQ</p>
          <h2 id="faq-title" className="h-page mt-3">
            Questions
          </h2>
        </Reveal>
        <ul className="border-t border-line lg:col-span-8">
          {FAQ.map((item, i) => {
            const isOpen = open === i
            return (
              <li key={item.q} className="border-b border-line">
                <h3>
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : i)}
                    aria-expanded={isOpen}
                    aria-controls={`faq-${i}`}
                    className="flex min-h-14 w-full items-center justify-between gap-6 py-3 text-left text-[16.5px] font-medium text-fg hover:text-accent-text"
                  >
                    {item.q}
                    <Plus className={`h-4 w-4 shrink-0 text-dim transition-transform duration-150 ${isOpen ? "rotate-45" : ""}`} aria-hidden />
                  </button>
                </h3>
                <div id={`faq-${i}`} className="disclosure" data-open={isOpen} inert={!isOpen}>
                  <div>
                    <p className="max-w-[62ch] pb-5 text-[15px] leading-7 text-dim">{item.a}</p>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
