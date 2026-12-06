"use client"

import type { CSSProperties } from "react"
import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { useAuth } from "@/components/auth/AuthProvider"
import { button } from "@/lib/ui"
import { HeroDemo } from "./demo/HeroDemo"
import { container } from "./motion"

const d = (s: number) => ({ ["--delay" as string]: `${s}s` }) as CSSProperties

export function Hero() {
  const { status } = useAuth()
  const signedIn = status === "authenticated"

  return (
    <section aria-labelledby="hero-title" className="pb-20 pt-28 sm:pt-32 lg:pb-28">
      <div className={container}>
        <div className="max-w-[720px]">
          <h1 id="hero-title" className="rise font-display text-[clamp(2.4rem,5.6vw,4.25rem)] font-semibold leading-[1.02] tracking-[-0.04em] text-fg" style={d(0)}>
            Understand any codebase.
          </h1>
          <p className="rise mt-5 max-w-[54ch] text-[18px] leading-8 text-dim" style={d(0.08)}>
            Connect a GitHub repository, ask questions about its implementation, and trace every answer back to the source.
          </p>
          <div className="rise mt-8 flex flex-col gap-3 sm:flex-row" style={d(0.16)}>
            <Link href={signedIn ? "/dashboard#import" : "/auth/signup"} className={button("primary", "lg")}>
              Connect a repository
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <a href="#demo" className={button("tonal", "lg")}>
              Explore a demo
            </a>
          </div>
        </div>

        <div id="demo" className="rise mt-14 scroll-mt-20 lg:mt-16" style={d(0.24)}>
          <HeroDemo />
        </div>
      </div>
    </section>
  )
}
