import Link from "next/link"
import type { Metadata } from "next"
import { Logo } from "@/components/home/Logo"
import { ErrorIllustration } from "@/components/illustrations/Illustrations"
import { button } from "@/lib/ui"

export const metadata: Metadata = { title: "Page not found" }

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      <header className="flex h-14 items-center border-b border-line px-5 sm:px-8">
        <Logo size={20} />
      </header>
      <main className="mx-auto flex w-full max-w-[720px] flex-1 flex-col items-start justify-center gap-8 px-5 py-16 sm:flex-row sm:items-center sm:px-8">
        <ErrorIllustration kind="page" className="w-40 shrink-0 sm:w-48" />
        <div>
          <p className="font-mono text-[12px] text-faint">404</p>
          <h1 className="mt-2 text-[26px] font-semibold tracking-[-0.02em]">This page does not exist.</h1>
          <p className="mt-2 max-w-[44ch] text-[15px] leading-7 text-dim">
            The link may be old, or the repository it pointed at was removed. Your repositories are still on the dashboard.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link href="/dashboard" className={button("primary", "md")}>
              Go to repositories
            </Link>
            <Link href="/" className={button("tonal", "md")}>
              Home
            </Link>
          </div>
        </div>
      </main>
    </div>
  )
}
