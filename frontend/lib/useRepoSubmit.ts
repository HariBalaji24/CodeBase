"use client"

import { useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { getAccessToken } from "@/services/auth.service"

// The "paste a GitHub URL" flow shared by the landing hero and the dashboard.
// Same validation and routing as the original hero form: signed-out visitors go to login first.
export function useRepoSubmit() {
  const router = useRouter()
  const [url, setUrl] = useState("")
  const [error, setError] = useState("")

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()

    if (!url.trim()) {
      setError("Please enter a GitHub repository URL.")
      return
    }
    if (!url.includes("github.com")) {
      setError("Please enter a valid GitHub repository URL.")
      return
    }

    setError("")

    try {
      const token = await getAccessToken()

      if (!token) {
        router.push(`/auth/login?callbackUrl=/details?repo=${encodeURIComponent(url.trim())}`)
        return
      }

      router.push(`/details?repo=${encodeURIComponent(url.trim())}`)
    } catch {
      setError("Failed to start analysis. Please try again.")
    }
  }

  function change(value: string) {
    setUrl(value)
    setError("")
  }

  return { url, error, change, handleSubmit }
}
