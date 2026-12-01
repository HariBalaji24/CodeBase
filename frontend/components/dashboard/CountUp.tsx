"use client"

import { useEffect, useState } from "react"
import { animate } from "framer-motion"

const EASE = [0.23, 1, 0.32, 1] as const

// A number that counts up to its value once. Under reduced motion it shows the value at once.
export function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(0)

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const frame = requestAnimationFrame(() => setShown(value))
      return () => cancelAnimationFrame(frame)
    }
    const controls = animate(0, value, { duration: 0.9, ease: EASE, onUpdate: (v) => setShown(Math.round(v)) })
    return () => controls.stop()
  }, [value])

  return <span className="tnum">{shown.toLocaleString("en-US")}</span>
}
