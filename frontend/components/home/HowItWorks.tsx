"use client"

import { Pipeline } from "./Pipeline"
import { Reveal, container } from "./motion"

export function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-16 border-t border-line bg-sidebar py-20 lg:py-24">
      <div className={container}>
        <Reveal className="max-w-[640px]">
          <p className="eyebrow">How it works</p>
          <h2 id="how-title" className="h-page mt-3">
            Five steps from GitHub to a cited answer.
          </h2>
          <p className="mt-4 text-[16px] leading-7 text-dim">Select a stage to see what happens there and where it shows up in the app.</p>
        </Reveal>
        <Reveal delay={0.08} className="mt-10">
          <Pipeline />
        </Reveal>
      </div>
    </section>
  )
}
