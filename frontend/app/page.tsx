"use client"

import { Navbar } from "@/components/home/Navbar"
import { Hero } from "@/components/home/Hero"
import { ProductSections } from "@/components/home/Sections"
import { HowItWorks } from "@/components/home/HowItWorks"
import { Faq } from "@/components/home/Faq"
import { Cta, Footer } from "@/components/home/CtaAndFooter"

export default function HomePage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-bg text-fg">
      <a
        href="#main"
        className="sr-only rounded-sm bg-accent px-4 py-2 text-sm font-medium text-accent-fg focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60]"
      >
        Skip to content
      </a>
      <Navbar />
      <main id="main">
        <Hero />
        <ProductSections />
        <HowItWorks />
        <Faq />
        <Cta />
      </main>
      <Footer />
    </div>
  )
}
