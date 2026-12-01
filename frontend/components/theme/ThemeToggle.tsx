"use client"

import { useSyncExternalStore } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Moon, Sun } from "lucide-react"

type Theme = "light" | "dark"

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
  return () => observer.disconnect()
}

const getTheme = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark")
const getServerTheme = (): Theme => "dark"

export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, getTheme, getServerTheme)
  const next: Theme = theme === "dark" ? "light" : "dark"

  function toggle() {
    const root = document.documentElement
    root.classList.add("theme-switching")
    root.dataset.theme = next
    try {
      localStorage.setItem("theme", next)
    } catch {
      /* storage blocked: theme still applies for this visit */
    }
    window.setTimeout(() => root.classList.remove("theme-switching"), 260)
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={`press relative grid h-10 w-10 place-items-center rounded-sm text-dim hover:bg-surface-2 hover:text-fg ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={theme}
          initial={{ opacity: 0, rotate: -30, scale: 0.85 }}
          animate={{ opacity: 1, rotate: 0, scale: 1 }}
          exit={{ opacity: 0, rotate: 30, scale: 0.85 }}
          transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
          className="grid place-items-center"
        >
          {theme === "dark" ? <Sun className="h-[18px] w-[18px]" aria-hidden /> : <Moon className="h-[18px] w-[18px]" aria-hidden />}
        </motion.span>
      </AnimatePresence>
    </button>
  )
}
