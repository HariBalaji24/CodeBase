// Home navigation. Every item points at a section that exists on this page.
export type NavLink = { label: string; href: string; external?: boolean }

export const GITHUB_URL = "https://github.com/HariBalaji24/CodeBase"

export const NAV: NavLink[] = [
  { label: "Product", href: "#product" },
  { label: "How it works", href: "#how-it-works" },
  { label: "FAQ", href: "#faq" },
  { label: "GitHub", href: GITHUB_URL, external: true },
]
