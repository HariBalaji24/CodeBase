import { useSyncExternalStore } from "react"

// Which view of the interactive preview is showing. A tiny store so the feature sections' CTAs
// ("Analyze Code Impact" etc.) can open the matching tab as they scroll to the preview.
export type PreviewTab = "graph" | "relationships" | "impact"

let current: PreviewTab = "graph"
const listeners = new Set<() => void>()

export function setPreviewTab(tab: PreviewTab) {
  if (tab === current) return
  current = tab
  listeners.forEach((l) => l())
}

export function usePreviewTab(): PreviewTab {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => current,
    () => "graph",
  )
}
