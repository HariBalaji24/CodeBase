"use client"

import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from "react"

// Home-page motion, CSS-driven. An IntersectionObserver flips data-in="true" once an element scrolls
// into view; the transitions live in globals.css (.reveal, .stagger). No animation library on this
// page, so content can never be left stuck invisible, and prefers-reduced-motion turns it all off.

export const container = "mx-auto w-full max-w-[1200px] px-5 sm:px-8"

export function useInView<T extends HTMLElement>(margin = "0px 0px -12% 0px") {
  const ref = useRef<T>(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true)
          io.disconnect()
        }
      },
      { rootMargin: margin },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [margin])
  return { ref, inView }
}

type RevealProps = {
  children: ReactNode
  className?: string
  delay?: number
  as?: ElementType
  /** stagger: children enter one after another instead of the block entering at once */
  stagger?: boolean
  style?: CSSProperties
  id?: string
}

export function Reveal({ children, className = "", delay = 0, as: Tag = "div", stagger = false, style, id }: RevealProps) {
  const { ref, inView } = useInView<HTMLElement>()
  return (
    <Tag
      ref={ref}
      id={id}
      data-in={inView}
      className={`${stagger ? "stagger" : "reveal"} ${className}`}
      style={{ ...style, ...(delay ? { ["--delay" as string]: `${delay}s` } : null) }}
    >
      {children}
    </Tag>
  )
}

// Shared heading block: label, title, optional lead. Left aligned, one measure, used by every section.
export function SectionHeading({ id, label, title, lead, className = "", center = false }: { id: string; label: string; title: ReactNode; lead?: ReactNode; className?: string; center?: boolean }) {
  return (
    <Reveal className={`${center ? "mx-auto flex flex-col items-center text-center" : ""} ${className}`}>
      <p className="eyebrow">{label}</p>
      <h2 id={id} className="h-page mt-3 text-balance">
        {title}
      </h2>
      {lead && <p className="mt-4 max-w-[64ch] text-[17px] leading-7 text-dim">{lead}</p>}
    </Reveal>
  )
}

// One section scaffold: the heading on one line across the top, the content below it.
export function Section({
  id,
  label,
  title,
  lead,
  children,
  tint = false,
}: {
  id: string
  label: string
  title: ReactNode
  lead?: ReactNode
  children: ReactNode
  tint?: boolean
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`py-20 lg:py-24 ${tint ? "border-y border-line bg-surface/50" : ""}`}>
      <div className={`${container} grid gap-10 lg:gap-12`}>
        <SectionHeading id={`${id}-title`} label={label} title={title} lead={lead} />
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  )
}
