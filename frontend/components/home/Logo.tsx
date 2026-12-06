import Link from "next/link"

// The CodeBase mark: a bracket that closes into a "C", holding a cursor block, the exact
// point in the code an answer leads you to. Built on a 24px grid so it holds at 16px.
export function Mark({ size = 22, tile = false }: { size?: number; tile?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      {tile && <rect width="24" height="24" rx="5" fill="var(--surface-2)" />}
      <path
        d="M16.5 5.5H10A3.5 3.5 0 0 0 6.5 9v6a3.5 3.5 0 0 0 3.5 3.5h6.5"
        fill="none"
        stroke="var(--fg)"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <rect x="11.6" y="9.4" width="5.2" height="5.2" rx="1.3" fill="var(--accent)" />
    </svg>
  )
}

export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`font-brand text-[15px] font-semibold tracking-[-0.015em] text-fg ${className}`}>CodeBase</span>
}

export function Logo({ href = "/", className = "", size = 22 }: { href?: string; className?: string; size?: number }) {
  return (
    <Link href={href} aria-label="CodeBase home" className={`press inline-flex min-h-10 items-center gap-2 rounded-sm ${className}`}>
      <Mark size={size} />
      <Wordmark />
    </Link>
  )
}
