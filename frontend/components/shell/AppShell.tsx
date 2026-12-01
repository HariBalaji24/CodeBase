"use client"

import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import Link from "next/link"
import { AnimatePresence, motion } from "framer-motion"
import { PanelLeft, X } from "lucide-react"
import { Logo } from "@/components/home/Logo"
import { UserMenu } from "@/components/auth/UserMenu"
import { ThemeToggle } from "@/components/theme/ThemeToggle"
import { iconButton } from "@/lib/ui"
import { StatusChip, type IndexState } from "./StatusChip"

const EASE = [0.23, 1, 0.32, 1] as const

// The desktop rail's width: dragged or keyboard-adjusted, remembered across visits.
const RAIL = { min: 232, max: 520, initial: 296, step: 16, collapseBelow: 160 }
const RAIL_KEY = "codebase.railWidth"
const clampRail = (width: number) => Math.round(Math.min(RAIL.max, Math.max(RAIL.min, width)))

// The signed-in frame shared by /dashboard, /details and /analysis:
// a 56px top bar (logo, breadcrumb, theme, account) and an optional left rail.
// The rail collapses on desktop and becomes a sheet on smaller screens.
export function AppShell({
  repo,
  rail,
  railTitle = "Repository",
  fill = false,
  actions,
  children,
}: {
  repo?: { label: string; state?: IndexState; stateLabel?: string }
  rail?: ReactNode
  railTitle?: string
  /** Lock the page to the viewport so the main area manages its own scrolling (the Q&A workspace). */
  fill?: boolean
  actions?: ReactNode
  children: ReactNode
}) {
  const [railOpen, setRailOpen] = useState(true)
  // The only page with a rail (/analysis) renders on the client, so reading storage here is safe.
  const [railWidth, setRailWidth] = useState(() => {
    const saved = typeof window === "undefined" ? 0 : Number(window.localStorage.getItem(RAIL_KEY))
    return saved ? clampRail(saved) : RAIL.initial
  })
  const [sheetOpen, setSheetOpen] = useState(false)
  const railId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)

  const saveRailWidth = (width: number) => {
    setRailWidth(width)
    window.localStorage.setItem(RAIL_KEY, String(width))
  }

  // The sheet behaves like a dialog: Escape closes it and focus moves inside.
  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSheetOpen(false)
    }
    document.addEventListener("keydown", onKey)
    sheetRef.current?.querySelector<HTMLElement>("button, a, [tabindex]")?.focus()
    return () => document.removeEventListener("keydown", onKey)
  }, [sheetOpen])

  function toggleRail() {
    if (window.matchMedia("(min-width: 1024px)").matches) setRailOpen((open) => !open)
    else setSheetOpen(true)
  }

  return (
    <div className={fill ? "flex h-dvh flex-col overflow-hidden" : "min-h-dvh"}>
      <a
        href="#main"
        className="sr-only rounded-sm bg-accent px-4 py-2 text-sm font-medium text-accent-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-[60]"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 h-14 shrink-0 border-b border-line bg-bg">
        <div className="flex h-14 items-center gap-1 px-2 sm:gap-2 sm:px-4">
          {rail && (
            <button
              type="button"
              onClick={toggleRail}
              aria-label={`Show or hide the ${railTitle.toLowerCase()} panel`}
              aria-controls={railId}
              aria-expanded={railOpen}
              className={iconButton()}
            >
              <PanelLeft className="h-[18px] w-[18px]" aria-hidden />
            </button>
          )}

          <Logo href="/" className="pl-1 pr-2" />

          {repo && (
            <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center sm:flex">
              <ol className="flex min-w-0 items-center gap-2 text-sm">
                <li className="text-faint" aria-hidden>
                  /
                </li>
                <li className="hidden md:block">
                  <Link href="/dashboard" className="link-draw text-dim hover:text-fg">
                    Repositories
                  </Link>
                </li>
                <li className="hidden text-faint md:block" aria-hidden>
                  /
                </li>
                <li className="code min-w-0 truncate text-fg" aria-current="page">
                  {repo.label}
                </li>
              </ol>
              {repo.state && <StatusChip state={repo.state} label={repo.stateLabel} className="ml-4 hidden lg:inline-flex" />}
            </nav>
          )}

          <div className="ml-auto flex items-center gap-1">
            {actions}
            <ThemeToggle />
            <UserMenu />
          </div>
        </div>
      </header>

      <div className={fill ? "flex min-h-0 flex-1" : "flex"}>
        {rail && railOpen && (
          <div
            className={`relative hidden shrink-0 lg:block ${fill ? "" : "sticky top-14 h-[calc(100dvh-56px)]"}`}
            style={{ width: railWidth }}
          >
            <aside id={railId} aria-label={railTitle} className="h-full overflow-y-auto overflow-x-hidden border-r border-line bg-bg">
              {rail}
            </aside>
            <RailResizer
              width={railWidth}
              label={`Resize the ${railTitle.toLowerCase()} panel`}
              controls={railId}
              onResize={setRailWidth}
              onCommit={saveRailWidth}
              onCollapse={() => {
                saveRailWidth(RAIL.initial)
                setRailOpen(false)
              }}
            />
          </div>
        )}

        <main id="main" className={`min-w-0 flex-1 ${fill ? "flex min-h-0 flex-col" : ""}`}>
          {children}
        </main>
      </div>

      <AnimatePresence>
        {rail && sheetOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.button
              type="button"
              aria-label="Close panel"
              tabIndex={-1}
              onClick={() => setSheetOpen(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.15 } }}
              className="absolute inset-0 bg-black/50"
            />
            <motion.div
              ref={sheetRef}
              role="dialog"
              aria-modal="true"
              aria-label={railTitle}
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%", transition: { duration: 0.18, ease: EASE } }}
              transition={{ duration: 0.26, ease: [0.32, 0.72, 0, 1] }}
              className="absolute inset-y-0 left-0 flex w-[min(320px,88vw)] flex-col border-r border-line bg-bg"
            >
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-3">
                <span className="text-sm font-medium text-fg">{railTitle}</span>
                <button type="button" onClick={() => setSheetOpen(false)} aria-label="Close panel" className={iconButton()}>
                  <X className="h-[18px] w-[18px]" aria-hidden />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">{rail}</div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  )
}

// A 10px grab strip over the rail's right border. Drag it, or focus it and use the arrow keys
// (Home / End for the limits); double-click resets. Dragging well past the minimum hides the rail.
function RailResizer({
  width,
  label,
  controls,
  onResize,
  onCommit,
  onCollapse,
}: {
  width: number
  label: string
  controls: string
  onResize: (width: number) => void
  onCommit: (width: number) => void
  onCollapse: () => void
}) {
  const drag = useRef<{ startX: number; startWidth: number; raw: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  const end = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (!state) return
    drag.current = null
    setDragging(false)
    document.body.style.removeProperty("cursor")
    document.body.style.removeProperty("user-select")
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (state.raw < RAIL.collapseBelow) onCollapse()
    else onCommit(clampRail(state.raw))
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={RAIL.min}
      aria-valuemax={RAIL.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      data-dragging={dragging}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { startX: event.clientX, startWidth: width, raw: width }
        setDragging(true)
        document.body.style.cursor = "col-resize"
        document.body.style.userSelect = "none"
      }}
      onPointerMove={(event) => {
        const state = drag.current
        if (!state) return
        state.raw = state.startWidth + event.clientX - state.startX
        onResize(clampRail(state.raw))
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onCommit(RAIL.initial)}
      onKeyDown={(event) => {
        const next =
          event.key === "ArrowLeft" ? width - RAIL.step
          : event.key === "ArrowRight" ? width + RAIL.step
          : event.key === "Home" ? RAIL.min
          : event.key === "End" ? RAIL.max
          : null
        if (next === null) return
        event.preventDefault()
        onCommit(clampRail(next))
      }}
      className="group absolute inset-y-0 -right-[5px] z-10 w-[10px] cursor-col-resize touch-none"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-accent opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[dragging=true]:opacity-100"
      />
    </div>
  )
}

