import "./globals.css"
import type { Metadata } from "next"
import { Geist, Geist_Mono, Instrument_Sans } from "next/font/google"
import { AuthProvider } from "@/components/auth/AuthProvider"
import { Providers } from "@/components/theme/Providers"

const sans = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
})

const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
})

// Marketing and page headings only
const display = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-instrument",
  display: "swap",
})

export const metadata: Metadata = {
  title: { default: "CodeBase", template: "%s · CodeBase" },
  description: "Index a GitHub repository, ask questions about its code, and get answers cited to the file and line.",
}

// Runs before first paint so a saved theme never flashes. Dark is the primary theme;
// light applies only once the visitor picks it with the toggle.
const themeScript = `(function(){try{var t=localStorage.getItem("theme");document.documentElement.dataset.theme=t==="light"?"light":"dark";document.documentElement.classList.add("motion-ok")}catch(e){document.documentElement.dataset.theme="dark"}})()`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${sans.variable} ${display.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen bg-bg text-fg antialiased">
        <Providers>
          <AuthProvider>{children}</AuthProvider>
        </Providers>
      </body>
    </html>
  )
}
