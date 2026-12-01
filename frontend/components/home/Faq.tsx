"use client"

import { useState } from "react"
import { Plus } from "lucide-react"
import { Section } from "./motion"

// Every answer describes behaviour that exists in the code today.
const FAQ = [
  {
    q: "Are the dependency graph and impact views available today?",
    a: "Impact analysis is. Pick any analyzed repository and open its impact page: choose a file and see every file that imports it, directly or through others, grouped by import hops. The same list appears in each answer and in the file drawer on the analysis page. The graphs on this home page use a sample project and are marked as previews, and a full-repository dependency graph and relationships screen are not built yet.",
  },
  {
    q: "What does CodeBase do with my repository?",
    a: "It downloads the repository as a zip, extracts the source files, parses them with tree-sitter and splits them into chunks that keep their file path and line range. Each chunk is embedded and saved to a vector index, which your questions search.",
  },
  {
    q: "Where do the answers come from?",
    a: "Only from the chunks retrieved for your question. The model is told never to invent files, functions or dependencies, and to say what is missing when the retrieved code is not enough.",
  },
  {
    q: "What happens if no LLM key is configured?",
    a: "You still get the most relevant chunks, each with its file and line range, plus precision, recall, F1 and MRR. The written answer and the LLM-judged scores are skipped.",
  },
  {
    q: "Can I see what the indexer is doing?",
    a: "Yes. The analysis page shows the five stages, the percentage, elapsed time and the worker's log. If no worker is running, it tells you how to start one.",
  },
  {
    q: "Do I need an account?",
    a: "Yes. Fetching repositories, indexing and searching all require you to be signed in.",
  },
]

export function Faq() {
  const [open, setOpen] = useState<number | null>(0)

  return (
    <Section id="faq" label="FAQ" title="Questions, answered from the code" lead="How indexing, answers and accounts work today.">
      <ul className="border-t border-line">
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
                  className="press flex min-h-16 w-full items-center justify-between gap-6 py-4 text-left text-lg font-medium text-fg"
                >
                  {item.q}
                  <Plus className={`h-4 w-4 shrink-0 text-dim transition-transform duration-150 ${isOpen ? "rotate-45" : ""}`} aria-hidden />
                </button>
              </h3>
              <div id={`faq-${i}`} className="disclosure" data-open={isOpen} inert={!isOpen}>
                <div>
                  <p className="max-w-[60ch] pb-6 text-base leading-7 text-dim">{item.a}</p>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}
