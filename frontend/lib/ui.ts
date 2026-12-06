// One button system for the whole app.
// primary: the one filled accent action on a screen. tonal: bordered neutral secondary.
// ghost: quiet tertiary. danger: destructive.

type Variant = "primary" | "tonal" | "ghost" | "danger"
type Size = "xs" | "sm" | "md" | "lg"

const base =
  "press inline-flex shrink-0 items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 select-none"

const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover",
  tonal: "border border-line-strong bg-surface text-fg hover:bg-surface-2",
  ghost: "text-dim hover:bg-surface-2 hover:text-fg",
  danger: "border border-err/30 text-err hover:bg-err/10",
}

const sizes: Record<Size, string> = {
  xs: "h-7 px-2 text-[12.5px]",
  sm: "h-8 px-3 text-[13px]",
  md: "h-9 px-3.5 text-[13.5px]",
  lg: "h-11 px-5 text-[14.5px]",
}

export function button(variant: Variant = "primary", size: Size = "md", extra = "") {
  return `${base} ${variants[variant]} ${sizes[size]} ${extra}`.trim()
}

// Square icon-only control. Always pair with an aria-label.
export function iconButton(extra = "", size: "sm" | "md" = "md") {
  const box = size === "sm" ? "h-7 w-7" : "h-9 w-9"
  return `press grid ${box} shrink-0 place-items-center rounded-sm text-dim hover:bg-surface-2 hover:text-fg ${extra}`.trim()
}
