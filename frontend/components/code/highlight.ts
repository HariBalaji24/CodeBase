import hljs from "highlight.js/lib/core"
import typescript from "highlight.js/lib/languages/typescript"
import javascript from "highlight.js/lib/languages/javascript"
import python from "highlight.js/lib/languages/python"
import go from "highlight.js/lib/languages/go"
import rust from "highlight.js/lib/languages/rust"
import java from "highlight.js/lib/languages/java"
import json from "highlight.js/lib/languages/json"
import css from "highlight.js/lib/languages/css"
import xml from "highlight.js/lib/languages/xml"
import yaml from "highlight.js/lib/languages/yaml"
import bash from "highlight.js/lib/languages/bash"
import markdown from "highlight.js/lib/languages/markdown"
import sql from "highlight.js/lib/languages/sql"
import cpp from "highlight.js/lib/languages/cpp"
import ruby from "highlight.js/lib/languages/ruby"
import php from "highlight.js/lib/languages/php"

// Only the grammars a repository is likely to contain; the core build keeps the bundle small.
const LANGS = { typescript, javascript, python, go, rust, java, json, css, xml, yaml, bash, markdown, sql, cpp, ruby, php }
for (const [name, lang] of Object.entries(LANGS)) hljs.registerLanguage(name, lang)

const BY_EXT: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  py: "python", go: "go", rs: "rust", java: "java", kt: "java",
  json: "json", css: "css", scss: "css", html: "xml", xml: "xml", svg: "xml", vue: "xml",
  yml: "yaml", yaml: "yaml", sh: "bash", bash: "bash", zsh: "bash",
  md: "markdown", mdx: "markdown", sql: "sql",
  c: "cpp", h: "cpp", cc: "cpp", cpp: "cpp", hpp: "cpp",
  rb: "ruby", php: "php",
}

export function languageOf(path: string): string | null {
  const ext = path.split(".").pop()?.toLowerCase() ?? ""
  return BY_EXT[ext] ?? null
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

// highlight.js returns one HTML string whose <span>s can cross line breaks (block comments,
// template strings). This splits it into per-line HTML, closing open spans at each line end
// and reopening them on the next line, so every line renders on its own row.
export function highlightLines(code: string, language: string | null): string[] {
  let html: string
  try {
    html = language && hljs.getLanguage(language) ? hljs.highlight(code, { language, ignoreIllegals: true }).value : escape(code)
  } catch {
    html = escape(code)
  }

  const lines: string[] = []
  const open: string[] = []
  let current = ""
  const tag = /<span[^>]*>|<\/span>|\n/g
  let last = 0
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    current += html.slice(last, m.index)
    last = m.index + m[0].length
    if (m[0] === "\n") {
      lines.push(current + "</span>".repeat(open.length))
      current = open.join("")
    } else if (m[0] === "</span>") {
      open.pop()
      current += m[0]
    } else {
      open.push(m[0])
      current += m[0]
    }
  }
  lines.push(current + html.slice(last))
  return lines
}
