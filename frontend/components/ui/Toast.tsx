"use client"

import { useSyncExternalStore } from "react"
import { Check, Info } from "lucide-react"

// A minimal toast queue: confirmation for actions with no visible result of their own
// (copied a path, cleared a conversation). Announced politely to screen readers.
type Toast = { id: number; text: string; tone: "ok" | "info" }
let toasts: Toast[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function toast(text: string, tone: Toast["tone"] = "ok") {
  const id = Date.now() + Math.random()
  toasts = [...toasts.slice(-2), { id, text, tone }]
  emit()
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id)
    emit()
  }, 2200)
}

export function copyText(text: string, message = "Copied") {
  navigator.clipboard?.writeText(text).then(() => toast(message), () => toast("Copy failed", "info"))
}

const EMPTY: Toast[] = []

export function Toaster() {
  const list = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => toasts,
    () => EMPTY,
  )
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 left-1/2 z-[90] flex -translate-x-1/2 flex-col items-center gap-2">
      {list.map((t) => (
        <div key={t.id} className="float pop-in flex items-center gap-2 px-3 py-2 text-[13px] text-fg">
          {t.tone === "ok" ? <Check size={14} className="text-ok" aria-hidden /> : <Info size={14} className="text-dim" aria-hidden />}
          {t.text}
        </div>
      ))}
    </div>
  )
}
