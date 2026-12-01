"use client"

import { Reveal, SectionHeading, useInView, container } from "./motion"

const POINTS = [
  { title: "Numbered sources", text: "The answer marks each claim with the source it came from." },
  { title: "Exact line ranges", text: "Every source carries its file path and the start and end line of the chunk." },
  { title: "Measured retrieval", text: "Precision, recall, F1 and MRR come with every answer, plus faithfulness and groundedness when an LLM key is set." },
]

const LINES: [number, string, boolean][] = [
  [29, "export const authenticate = async (req, res, next) => {", false],
  [30, "  const token = readBearer(req);", true],
  [31, "  if (!token) {", true],
  [32, '    res.status(401).json({ message: "Authentication required" });', true],
  [33, "    return;", true],
  [34, "  }", true],
  [35, "  try {", false],
  [36, "    req.user = await verifyAccessToken(token);", false],
]

function Cite({ n }: { n: number }) {
  return (
    <sup className="code mx-0.5 inline-grid h-5 min-w-5 place-items-center rounded-xs bg-accent-soft px-1 align-[2px] text-[11px] text-accent-text">
      <span className="sr-only">source </span>
      {n}
    </sup>
  )
}

// Example content taken from this repository's own code.
export function Citations() {
  // the cited lines light up one by one once the excerpt is on screen
  const { ref, inView: lit } = useInView<HTMLPreElement>()
  return (
    <section id="citations" aria-labelledby="citations-title" className="border-t border-line py-20 lg:py-24">
      <div className={container}>
        <SectionHeading id="citations-title" label="Available today" title="Every answer opens at the line." />
        <div className="mt-10 grid gap-12 lg:grid-cols-12 lg:gap-x-8">
          <div className="lg:col-span-5">
            <p className="max-w-[46ch] text-[17px] leading-7 text-dim">
              Answers are built only from chunks retrieved from your repository, and they say which ones. Check a claim without leaving the page.
            </p>
          <Reveal as="ul" stagger className="mt-10 grid gap-6 border-t border-line pt-8">
            {POINTS.map((p) => (
              <li key={p.title}>
                <h3 className="font-medium text-fg">{p.title}</h3>
                <p className="mt-1 text-[15px] leading-7 text-dim">{p.text}</p>
              </li>
            ))}
          </Reveal>
          </div>

          <Reveal delay={0.1} className="min-w-0 self-start overflow-hidden rounded-md border border-line bg-surface lg:col-span-7">
            <div className="p-5 sm:p-6">
              <p className="text-[13px] font-medium text-faint">You asked</p>
              <p className="mt-1 font-display text-xl font-semibold tracking-[-0.01em] text-fg">Where is the session verified before a request runs?</p>
              <p className="mt-4 text-[15px] leading-7 text-dim">
                Protected routes pass through <span className="code text-fg">authenticate</span>
                <Cite n={1} />. It reads the bearer token, returns 401 when it is missing, then checks it with{" "}
                <span className="code text-fg">verifyAccessToken</span>
                <Cite n={1} />.
              </p>
            </div>
            <div className="border-t border-line bg-bg">
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
                <span className="code truncate text-fg">
                  <span className="text-accent-text">1</span> backend/middleware/auth.middleware.ts
                </span>
                <span className="code shrink-0 text-faint">L29-41</span>
              </div>
              <pre ref={ref} className="code overflow-x-auto py-3 text-[12.5px] leading-[1.9] text-dim" tabIndex={0}>
                {LINES.map(([n, t, cited], i) => (
                  <div
                    key={n}
                    className={`px-4 transition-colors duration-500 ${cited && lit ? "cite-line" : ""}`}
                    style={{ transitionDelay: `${0.3 + i * 0.15}s` }}
                  >
                    <span className={`inline-block w-8 ${cited ? "text-accent-text" : "text-faint"}`}>{n}</span>
                    {t}
                  </div>
                ))}
              </pre>
              <div className="border-t border-line px-4 py-3">
                <a
                  href="https://github.com/HariBalaji24/CodeBase/blob/HEAD/backend/middleware/auth.middleware.ts#L29-L41"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link-draw code text-fg"
                >
                  Open on GitHub at L29-41
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
