import "./globals.css"
import type { Metadata } from "next"
import { Bricolage_Grotesque, JetBrains_Mono, Reddit_Sans } from "next/font/google"
import { AuthProvider } from "@/components/auth/AuthProvider"
import { Providers } from "@/components/theme/Providers"

const sans = Reddit_Sans({
  subsets: ["latin"],
  variable: "--font-reddit",
  display: "swap",
})

// Headlines and the wordmark
const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-bricolage",
  display: "swap",
})

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
})

export const metadata: Metadata = {
  title: "CodeBase",
  description: "Index a GitHub repository, ask questions about its code, and get answers cited to the file and line.",
  icons: {
    icon: "/favicon.ico",
  },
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
