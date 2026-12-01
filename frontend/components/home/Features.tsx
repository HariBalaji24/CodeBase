"use client"

import { Bot, GitBranch, History, Network, Quote, ShieldCheck, type LucideIcon } from "lucide-react"
import { Reveal, SectionHeading, container } from "./motion"

// Everything listed here is built and running in the app today.
const FEATURES: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: Quote,
    title: "Answers that cite the code",
    text: "Each claim carries a numbered source. Hover a citation to see the file and the lines it points at.",
  },
  {
    icon: Network,
    title: "Dependency graph",
    text: "See which files import a file, which it imports, and which packages it pulls in.",
  },
  {
    icon: GitBranch,
    title: "Impact analysis",
    text: "Before you change a file, list every file that depends on it, directly or through others.",
  },
  {
    icon: Bot,
    title: "Agent mode",
    text: "Let the assistant search, read files, follow symbols and check the graph before it answers.",
  },
  {
    icon: History,
    title: "Saved conversations",
    text: "Each repository keeps your questions and answers, so you can pick up where you stopped.",
  },
  {
    icon: ShieldCheck,
    title: "Sign in your way",
    text: "Use an email and password, or continue with Google or GitHub.",
  },
]

export function Features() {
  return (
    <section id="features" aria-labelledby="features-title" className="py-20 lg:py-24">
      <div className={container}>
        <SectionHeading
          center
          id="features-title"
          label="Features"
          title="Everything you need to read a codebase."
          lead="Ask questions in plain language, then check the answer against the code and the structure around it."
        />
        <Reveal as="ul" stagger className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li
              key={title}
              className="group rounded-lg border border-line bg-surface p-6 transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-line-strong"
            >
              <span className="grid h-10 w-10 place-items-center rounded-md bg-accent-soft text-accent-text">
                <Icon size={20} aria-hidden />
              </span>
              <h3 className="mt-5 font-display text-[19px] font-semibold tracking-[-0.01em] text-fg">{title}</h3>
              <p className="mt-2 text-[15px] leading-7 text-dim">{text}</p>
            </li>
          ))}
        </Reveal>
      </div>
    </section>
  )
}
