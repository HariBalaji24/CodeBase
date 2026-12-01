// Home navigation. Every item points at a section that exists on this page.
export type NavLink = { label: string; href: string; external?: boolean }

export const NAV: NavLink[] = [
  { label: "Features", href: "#features" },
  { label: "Product", href: "#dependency-graph" },
  { label: "How it works", href: "#pipeline" },
  { label: "FAQ", href: "#faq" },
  { label: "GitHub", href: "https://github.com/HariBalaji24/CodeBase", external: true },
]
