"use client"

import Link from "next/link"
import { useAuth } from "@/components/auth/AuthProvider"
import { button } from "@/lib/ui"
import { Logo } from "./Logo"
import { Reveal, container } from "./motion"
import { GITHUB_URL } from "./nav.config"

export function Cta() {
  const { status } = useAuth()
  const signedIn = status === "authenticated"

  return (
    <section aria-labelledby="cta-title" className="border-t border-line py-20 lg:py-24">
      <Reveal className={`${container} flex flex-col gap-8 md:flex-row md:items-end md:justify-between`}>
        <div>
          <h2 id="cta-title" className="h-page">
            Ask your first question.
          </h2>
          <p className="mt-3 max-w-[48ch] text-[16px] leading-7 text-dim">Import a repository and every answer comes back with the files and lines it used.</p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link href={signedIn ? "/dashboard#import" : "/auth/signup"} className={button("primary", "lg")}>
            Connect a repository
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
  { href: "#product", label: "Product" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#faq", label: "FAQ" },
  { href: "/auth/login", label: "Sign in" },
]

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className={`${container} flex flex-col gap-4 py-6 md:flex-row md:items-center md:justify-between`}>
        <div className="flex items-center gap-4">
          <Logo size={18} />
          <p className="text-[13px] text-faint">&copy; {new Date().getFullYear()}</p>
        </div>
        <nav aria-label="Footer">
          <ul className="-mx-2 flex flex-wrap">
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="inline-flex min-h-9 items-center px-2 text-[13.5px] text-dim hover:text-fg">
                  {link.label}
                </Link>
              </li>
            ))}
            <li>
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center px-2 text-[13.5px] text-dim hover:text-fg">
                Source on GitHub<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  )
}
