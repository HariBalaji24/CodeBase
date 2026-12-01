import Link from "next/link"

// The CodeBase mark: lines of code with one line highlighted, the way a cited line is
// highlighted in an answer. It reads as "the line you were pointed to".
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden className="shrink-0">
      <rect width="30" height="30" rx="5" fill="var(--surface-2)" />
      <rect x="6" y="6.6" width="18" height="2.6" rx="1" fill="var(--faint)" />
      <rect x="6" y="10.2" width="12" height="2.6" rx="1" fill="var(--faint)" />
      <rect x="3" y="13.6" width="24" height="4.8" fill="var(--accent)" />
      <rect x="9.5" y="14.7" width="13" height="2.6" rx="1" fill="var(--accent-fg)" />
      <rect x="9.5" y="19.6" width="8" height="2.6" rx="1" fill="var(--faint)" />
      <rect x="6" y="23.2" width="15" height="2.6" rx="1" fill="var(--faint)" />
    </svg>
  )
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-display text-[17px] font-semibold tracking-[-0.02em] text-fg ${className}`}>
      Code<span className="text-dim">Base</span>
    </span>
  )
}

export function Logo({ href = "/", className = "", size = 28 }: { href?: string; className?: string; size?: number }) {
  return (
    <Link href={href} aria-label="CodeBase home" className={`press inline-flex min-h-11 items-center gap-2.5 rounded-sm ${className}`}>
      <Mark size={size} />
      <Wordmark />
    </Link>
  )
}
