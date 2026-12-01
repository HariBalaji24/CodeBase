"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Menu, X } from "lucide-react"
import { useAuth } from "@/components/auth/AuthProvider"
import { UserMenu } from "@/components/auth/UserMenu"
import { ThemeToggle } from "@/components/theme/ThemeToggle"
import { button, iconButton } from "@/lib/ui"
import { Logo } from "./Logo"
import { NAV } from "./nav.config"

const linkClass = "press inline-flex h-9 items-center rounded-sm px-3 text-[14px] font-medium text-dim hover:bg-surface-2 hover:text-fg"
const activeClass = "bg-surface-2 text-fg"


export function Navbar() {
  const { status } = useAuth()
  const signedIn = status === "authenticated"
  const [mobileOpen, setMobileOpen] = useState(false)
  const [active, setActive] = useState("")

  // The active link follows the section nearest the top of the viewport.
  useEffect(() => {
    const ids = NAV.filter((n) => n.href.startsWith("#")).map((n) => n.href.slice(1))
    const els = ids.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => Boolean(el))
    const seen = new Map<string, number>()
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : Infinity)
        const visible = [...seen].filter(([, top]) => top !== Infinity).sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]))
        setActive(visible.length ? `#${visible[0][0]}` : "")
      },
      { rootMargin: "-20% 0px -55% 0px" },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  // Escape closes the menu.
  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false)
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [mobileOpen])

  const ext = (item: { external?: boolean }) => (item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})

  return (
    <header className="fixed inset-x-0 top-3 z-50 px-3 sm:px-5">
      <nav
        aria-label="Main"
        className="mx-auto grid h-14 w-full max-w-[1040px] grid-cols-[1fr_auto] items-center rounded-lg border border-line-strong bg-surface px-3 shadow-[0_16px_40px_-20px_rgb(0_0_0/0.7)] lg:grid-cols-[1fr_auto_1fr]"
      >
      <Logo size={26} className="justify-self-start" />

        <ul className="hidden items-center gap-0.5 lg:flex">
          {NAV.map((item) => (
            <li key={item.label}>
              <a
                href={item.href}
                className={`${linkClass} ${active === item.href ? activeClass : ""}`}
                aria-current={active === item.href ? "location" : undefined}
                {...ext(item)}
              >
                {item.label}
                {item.external && <span className="sr-only">(opens in a new tab)</span>}
              </a>
            </li>
          ))}
        </ul>

        <div className="flex items-center justify-self-end gap-1">
          <ThemeToggle />
          {signedIn ? (
            <>
              <Link href="/dashboard" className={button("primary", "sm", "max-sm:hidden")}>
                Open workspace
              </Link>
              <UserMenu />
            </>
          ) : (
            <>
              <Link href="/auth/login" className={`${linkClass} max-sm:hidden`}>
                Sign in
              </Link>
              <Link href="/auth/signup" className={button("primary", "sm", "max-sm:hidden")}>
                Get started
              </Link>
            </>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-menu"
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            className={iconButton("lg:hidden")}
          >
            {mobileOpen ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
          </button>
        </div>
      </nav>

      {mobileOpen && (
        <div
          id="mobile-menu"
          className="mx-auto mt-2 max-h-[calc(100dvh-5.5rem)] w-full max-w-[1040px] overflow-y-auto rounded-lg border border-line-strong bg-surface p-3 shadow-[0_16px_40px_-20px_rgb(0_0_0/0.7)] lg:hidden"
        >
          <ul>
            {NAV.map((item) => (
              <li key={item.label}>
                <a
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  {...ext(item)}
                  className="press flex min-h-12 items-center rounded-sm px-3 text-base font-medium text-fg hover:bg-surface-2"
                >
                  {item.label}
                  {item.external && <span className="sr-only">(opens in a new tab)</span>}
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid gap-2 border-t border-line pt-3">
            {signedIn ? (
              <Link href="/dashboard" className={button("primary", "lg")}>
                Open workspace
              </Link>
            ) : (
              <>
                <Link href="/auth/signup" className={button("primary", "lg")}>
                  Get started
                </Link>
                <Link href="/auth/login" className={button("tonal", "lg")}>
                  Sign in
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  )
}
