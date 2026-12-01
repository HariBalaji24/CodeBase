"use client"

import { Navbar } from "@/components/home/Navbar"
import { Hero } from "@/components/home/Hero"
import { CodeIntelligence } from "@/components/home/CodeIntelligence"
import { Preview } from "@/components/home/Preview"
import { HowItWorks } from "@/components/home/HowItWorks"
import { Features } from "@/components/home/Features"
import { Citations } from "@/components/home/Citations"
import { Faq } from "@/components/home/Faq"
import { Cta, Footer } from "@/components/home/CtaAndFooter"

export default function HomePage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-bg text-fg">
      <a
        href="#main"
        className="sr-only rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-fg focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60]"
      >
        Skip to content
      </a>
      <Navbar />
      <main id="main">
        <Hero />
        <Features />
        <CodeIntelligence />
        <Preview />
        <HowItWorks />
        <Citations />
        <Faq />
        <Cta />
      </main>
      <Footer />
    </div>
  )
}
