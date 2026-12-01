// One button system for the whole app (dealt look: "tonal").
// primary: the one filled accent action on a screen. tonal: a tinted secondary. ghost: quiet tertiary.

type Variant = "primary" | "tonal" | "ghost" | "danger"
type Size = "sm" | "md" | "lg"

const base =
  "press inline-flex shrink-0 items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50"

const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover",
  tonal: "bg-surface-2 text-fg hover:bg-line-strong",
  ghost: "text-dim hover:bg-surface-2 hover:text-fg",
  danger: "bg-err/12 text-err hover:bg-err/20",
}

const sizes: Record<Size, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-11 px-4 text-sm",
  lg: "h-12 px-5 text-[15px]",
}

export function button(variant: Variant = "primary", size: Size = "md", extra = "") {
  return `${base} ${variants[variant]} ${sizes[size]} ${extra}`.trim()
}

// Square icon-only control. Always pair with an aria-label.
export function iconButton(extra = "") {
  return `press grid h-10 w-10 shrink-0 place-items-center rounded-sm text-dim hover:bg-surface-2 hover:text-fg ${extra}`.trim()
}
