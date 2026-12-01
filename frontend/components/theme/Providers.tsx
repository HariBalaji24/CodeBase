"use client"

import type { ReactNode } from "react"
import { MotionConfig } from "framer-motion"

// One place that makes every framer-motion animation in the app honor prefers-reduced-motion
// (transform/layout motion is dropped; opacity and color changes are kept).
export function Providers({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
