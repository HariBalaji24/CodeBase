"use client"

import Link from "next/link"
import { useAuth } from "@/components/auth/AuthProvider"
import { button } from "@/lib/ui"
import { Logo } from "./Logo"
import { Reveal, container } from "./motion"

export function Cta() {
  const { status } = useAuth()
  const signedIn = status === "authenticated"

  return (
    <section aria-labelledby="cta-title" className="border-t border-line py-20 lg:py-24">
      <Reveal className={`${container} flex flex-col items-center text-center`}>
        <h2 id="cta-title" className="h-page h-page--xl">
          Ask your first question
        </h2>
        <p className="mt-4 max-w-[52ch] text-lg leading-8 text-dim">
          Indexing starts as soon as you paste a URL. Every answer comes back with the files and lines it used.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href={signedIn ? "/dashboard" : "/auth/signup"} className={button("primary", "lg")}>
            {signedIn ? "Go to your dashboard" : "Get started"}
          </Link>
          {!signedIn && (
            <Link href="/auth/login" className={button("tonal", "lg")}>
              Sign in
            </Link>
          )}
        </div>
      </Reveal>
    </section>
  )
}

const FOOTER_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#dependency-graph", label: "Dependency Graph" },
  { href: "#impact", label: "Impact Analysis" },
  { href: "#faq", label: "FAQ" },
  { href: "/auth/login", label: "Sign in" },
  { href: "https://github.com/HariBalaji24/CodeBase", label: "Source on GitHub", external: true },
]

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className={`${container} flex flex-col gap-6 py-10 md:flex-row md:items-center md:justify-between`}>
        <div className="flex flex-col gap-2">
          <Logo />
          <p className="text-sm text-faint">&copy; {new Date().getFullYear()} CodeBase</p>
        </div>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-2 gap-y-1">
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                {link.external ? (
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-10 items-center px-2 text-[15px] text-dim hover:text-fg"
                  >
                    {link.label}
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                ) : (
                  <Link href={link.href} className="inline-flex min-h-10 items-center px-2 text-[15px] text-dim hover:text-fg">
                    {link.label}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  )
}
