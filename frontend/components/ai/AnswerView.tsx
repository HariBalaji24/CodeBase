"use client";

import { Children, isValidElement, useEffect, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { motion } from "framer-motion";
import { Check, ChevronRight, Copy, HelpCircle, Maximize2, X } from "lucide-react";

/*
 * Renders an LLM answer (Markdown) for reading. The prompt (backend llm.service.ts) asks for
 * named sections, and each is laid out by its role:
 *   Answer          the lead paragraph, set larger
 *   Diagram         a Mermaid figure drawn in the theme colours, expandable to full screen
 *   How it works    numbered steps drawn as a connected process
 *   Key components  a table with the component column in code type
 *   Details         folded away
 *   Not established a callout
 * Also: [n] citations become chips that jump to the excerpt, "A → B → C" lines become a step
 * strip, fenced code gets highlighting and a copy button, "Inferred:" claims get a badge.
 */

const CITE_SCHEME = "cite:";

// Lines that are a chain of steps: "Session.request() → Session.send() → HTTPAdapter.send()".
const FLOW_LINE = /^\s*(?:[-*]\s+)?([^|\n]*?(?:→|->|⟶)[^|\n]*(?:→|->|⟶)[^|\n]*)$/;

// Rewrites the parts of the answer outside code: [n] -> a cite: link, step chains -> ```flow.
// Code fences and inline code are left untouched, so `arr[0]` stays code.
const prepare = (text: string): string => {
  const out: string[] = [];
  let inFence = false;
  for (const line of text.replace(/\\n/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    const flow = line.match(FLOW_LINE);
    const steps = flow ? flow[1]!.split(/\s*(?:→|->|⟶)\s*/).filter(Boolean) : [];
    if (flow && steps.length >= 3 && line.length < 400) {
      out.push("```flow", steps.join("\n"), "```");
      continue;
    }
    out.push(
      line
        .split(/(`[^`]*`)/)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(/\[(\d{1,3})\](?!\()/g, `[$1](${CITE_SCHEME}$1)`)))
        .join(""),
    );
  }
  return out.join("\n");
};

const textOf = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
};

type SectionKind = "answer" | "diagram" | "how" | "components" | "details" | "missing" | "other";
type Section = { kind: SectionKind; title: string; body: string };

const kindOf = (title: string): SectionKind => {
  const t = title.toLowerCase().replace(/[^a-z ]/g, "").trim();
  if (/^(answer|short answer|direct answer|summary)$/.test(t)) return "answer";
  if (/^(diagram|architecture|architecture diagram|flow diagram)$/.test(t)) return "diagram";
  if (/^how it works/.test(t)) return "how";
  if (/^(key components|components)$/.test(t)) return "components";
  if (/^(details|implementation details)/.test(t)) return "details";
  if (/^(not established|not found|missing)/.test(t)) return "missing";
  return "other";
};

// Splits prepared Markdown on "## " headings (outside code fences).
const splitSections = (markdown: string): Section[] => {
  const sections: Section[] = [{ kind: "other", title: "", body: "" }];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = !inFence ? /^##\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (heading) sections.push({ kind: kindOf(heading[1]!), title: heading[1]!.replace(/\*\*/g, ""), body: "" });
    else sections[sections.length - 1]!.body += line + "\n";
  }
  return sections.filter((section) => section.title || section.body.trim());
};

const INFERRED_WORD = /^\s*(inferred|unverified|assumption)\s*:?\s*$/i;
const INFERRED_PREFIX = /^\s*(inferred|unverified|assumption)\s*:\s*/i;

// "Inferred: ..." or "**Inferred:** ..." -> a badge followed by the claim.
const withEvidence = (children: ReactNode): ReactNode => {
  const parts = Children.toArray(children);
  const [first, second] = parts;
  let rest: ReactNode[] | null = null;
  if (typeof first === "string" && INFERRED_PREFIX.test(first)) {
    rest = [first.replace(INFERRED_PREFIX, ""), ...parts.slice(1)];
  } else if (isValidElement(first) && INFERRED_WORD.test(textOf(first))) {
    rest = [typeof second === "string" ? second.replace(/^\s*:?\s*/, "") : second, ...parts.slice(2)];
  }
  if (!rest) return children;
  return (
    <>
      <span
        className="mr-1.5 inline-flex -translate-y-px items-center rounded-sm border border-warn/40 bg-warn/10 px-1.5 align-middle text-[11px] font-medium text-warn"
        title="Reasoned from the code, not read directly in it"
      >
        Inferred
      </span>
      {rest}
    </>
  );
};

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="h-section mb-3">{children}</h3>;
}

/* ------------------------------------------------------------------ */

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="press flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] text-faint hover:bg-surface-2 hover:text-fg"
    >
      {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
      {copied ? "Copied" : label}
    </button>
  );
}

function CodeBlock({ language, children }: { language: string; children: ReactNode }) {
  return (
    <div className="answer-code my-3 overflow-hidden rounded-md border border-line bg-bg">
      <div className="flex items-center justify-between border-b border-line px-3 py-1">
        <span className="font-mono text-[11px] text-faint">{language || "code"}</span>
        <CopyButton text={textOf(children)} />
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-5">
        <code>{children}</code>
      </pre>
    </div>
  );
}

// "A → B → C" as numbered steps joined by drawn arrows.
function FlowStrip({ steps }: { steps: string[] }) {
  return (
    <div className="my-4 flex flex-wrap items-center gap-y-2" role="list" aria-label="Call chain">
      {steps.map((step, i) => (
        <div key={i} className="flex items-center" role="listitem">
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1, duration: 0.3 }}
            className="flex items-center gap-2 rounded-sm border border-line bg-surface-2 px-2.5 py-1.5"
          >
            <span className="font-mono text-[10px] text-accent-text tnum">{i + 1}</span>
            <span className="font-mono text-[12px] text-fg">{step.replace(/`/g, "")}</span>
          </motion.div>
          {i < steps.length - 1 && (
            <svg width="26" height="12" viewBox="0 0 26 12" className="mx-1 shrink-0 text-faint" aria-hidden>
              <motion.path
                d="M1 6 H22 M17 1.5 L23 6 L17 10.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ delay: i * 0.1 + 0.08, duration: 0.3 }}
              />
            </svg>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------- Mermaid ------------------------------ */

// Mermaid themed from the app's own tokens, so diagrams match both themes.
const mermaidTheme = () => {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    darkMode: document.documentElement.dataset.theme !== "light",
    background: v("--surface"),
    fontFamily: "var(--font-sans), ui-sans-serif, system-ui, sans-serif",
    fontSize: "14px",
    primaryColor: v("--surface-2"),
    primaryTextColor: v("--fg"),
    primaryBorderColor: v("--accent"),
    secondaryColor: v("--surface"),
    secondaryTextColor: v("--fg"),
    secondaryBorderColor: v("--line-strong"),
    tertiaryColor: v("--bg"),
    tertiaryTextColor: v("--dim"),
    tertiaryBorderColor: v("--line-strong"),
    lineColor: v("--faint"),
    textColor: v("--dim"),
    mainBkg: v("--surface-2"),
    nodeBorder: v("--accent"),
    clusterBkg: v("--bg"),
    clusterBorder: v("--line-strong"),
    edgeLabelBackground: v("--surface"),
    actorBkg: v("--surface-2"),
    actorBorder: v("--accent"),
    actorTextColor: v("--fg"),
    actorLineColor: v("--line-strong"),
    signalColor: v("--dim"),
    signalTextColor: v("--fg"),
    labelBoxBkgColor: v("--surface-2"),
    labelBoxBorderColor: v("--line-strong"),
    labelTextColor: v("--fg"),
    noteBkgColor: v("--accent-soft"),
    noteTextColor: v("--fg"),
    noteBorderColor: v("--accent"),
    activationBkgColor: v("--accent-soft"),
    activationBorderColor: v("--accent"),
    classText: v("--fg"),
  };
};

// Common slips in model-written Mermaid that make the parser give up.
const repairMermaid = (source: string) =>
  source
    .replace(/\[(\d{1,3})\]\(cite:\d+\)/g, "")
    .replace(/\s\[\d{1,3}\](?=\s|$)/g, "")
    .replace(/[→⟶]/g, "-->")
    .replace(/[“”]/g, '"')
    .trim();

const diagramKind = (source: string) => {
  const head = source.trim().split(/\s/)[0]?.toLowerCase() ?? "";
  if (head === "sequencediagram") return "Sequence";
  if (head === "classdiagram") return "Classes";
  if (head === "flowchart" || head === "graph") return /\bsubgraph\b/.test(source) ? "Architecture" : "Flow";
  return "Diagram";
};

let renderCounter = 0;

function MermaidDiagram({ source, caption }: { source: string; caption?: ReactNode }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [theme, setTheme] = useState("dark");
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const read = () => setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mermaid = (await import("mermaid")).default;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "base",
        themeVariables: mermaidTheme(),
        flowchart: { curve: "basis", padding: 14, htmlLabels: true },
        sequence: { mirrorActors: false, actorMargin: 48 },
      });
      for (const attempt of [source.trim(), repairMermaid(source)]) {
        try {
          renderCounter += 1;
          const { svg } = await mermaid.render(`m${id}${renderCounter}`, attempt);
          if (!cancelled) {
            setSvg(svg);
            setFailed(false);
          }
          return;
        } catch {
          // try the repaired source, then give up
        }
      }
      if (!cancelled) setFailed(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [id, source, theme]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setExpanded(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded]);

  if (failed) return <CodeBlock language="mermaid">{source}</CodeBlock>;

  return (
    <figure className="answer-figure my-4 overflow-hidden rounded-md border border-line bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <span className="text-[12px] text-faint">{diagramKind(source)}</span>
        <div className="flex items-center gap-1">
          <CopyButton text={source} label="Copy source" />
          <button
            type="button"
            onClick={() => setExpanded(true)}
            disabled={!svg}
            className="press flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] text-faint hover:bg-surface-2 hover:text-fg disabled:opacity-40"
          >
            <Maximize2 size={12} aria-hidden />
            Expand
          </button>
        </div>
      </div>
      {svg ? (
        <div className="answer-mermaid overflow-x-auto p-4" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="m-4 h-32 animate-pulse rounded-sm bg-surface-2" aria-label="Drawing diagram" />
      )}
      {caption && <figcaption className="border-t border-line px-4 py-1 [&_p]:text-[13.5px] [&_p]:leading-6">{caption}</figcaption>}

      {expanded &&
        svg &&
        createPortal(
          <div className="fixed inset-0 z-[70] flex flex-col bg-bg/95 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Diagram">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
              <span className="text-sm font-medium text-fg">Diagram</span>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                autoFocus
                aria-label="Close diagram"
                className="press grid h-10 w-10 place-items-center rounded-sm text-dim hover:bg-surface-2 hover:text-fg"
              >
                <X size={18} aria-hidden />
              </button>
            </div>
            <div className="answer-mermaid answer-mermaid-full min-h-0 flex-1 overflow-auto p-6" dangerouslySetInnerHTML={{ __html: svg }} />
          </div>,
          document.body,
        )}
    </figure>
  );
}

/* ------------------------------------------------------------------ */

export function AnswerView({
  content,
  citeLabel,
}: {
  content: string;
  // "path:start-end" of the excerpt behind citation n, shown when the chip is hovered or focused.
  citeLabel?: (n: number) => string | null;
}) {
  const components: Components = {
    h1: ({ children }) => <h3 className="mb-2 mt-5 text-base font-semibold text-fg first:mt-0">{children}</h3>,
    h2: ({ children }) => <h3 className="mb-2 mt-5 text-base font-semibold text-fg first:mt-0">{children}</h3>,
    h3: ({ children }) => <h4 className="mb-1.5 mt-4 text-sm font-semibold text-fg first:mt-0">{children}</h4>,
    h4: ({ children }) => <h5 className="mb-1 mt-3 text-sm font-medium text-dim">{children}</h5>,
    p: ({ children }) => <p className="my-2.5 max-w-[78ch] text-[16px] leading-8 text-dim">{withEvidence(children)}</p>,
    li: ({ children }) => <li>{withEvidence(children)}</li>,
    ul: ({ children }) => <ul className="my-2.5 max-w-[78ch] list-disc space-y-2 pl-5 text-[16px] leading-8 text-dim marker:text-faint">{children}</ul>,
    ol: ({ children }) => <ol className="my-2.5 max-w-[78ch] list-decimal space-y-2 pl-5 text-[16px] leading-8 text-dim marker:text-faint">{children}</ol>,
    blockquote: ({ children }) => <blockquote className="my-3 border-l-2 border-line-strong pl-3 text-dim">{children}</blockquote>,
    strong: ({ children }) => <strong className="font-semibold text-fg">{children}</strong>,
    hr: () => <hr className="my-4 border-line" />,
    table: ({ children }) => (
      <div className="my-5 overflow-x-auto rounded-md border border-line bg-bg">
        <table className="w-full min-w-[560px] border-collapse text-left text-[15px]">{children}</table>
      </div>
    ),
    tr: ({ children }) => <tr className="group/row transition-colors hover:bg-surface-2/60 [&:last-child>td]:border-b-0">{children}</tr>,
    thead: ({ children }) => <thead className="bg-surface-2 text-[13px] uppercase tracking-wide text-fg">{children}</thead>,
    th: ({ children }) => <th className="border-b border-line px-5 py-3.5 font-semibold">{children}</th>,
    td: ({ children }) => <td className="border-b border-line px-5 py-4 align-top leading-7 text-dim transition-colors group-hover/row:text-fg">{children}</td>,
    a: ({ href, children }) => {
      if (href?.startsWith(CITE_SCHEME)) {
        const n = Number(href.slice(CITE_SCHEME.length));
        const label = citeLabel?.(n) ?? null;
        return (
          <span
            tabIndex={0}
            role="note"
            aria-label={label ? `Source ${n}: ${label}` : `Source ${n}`}
            className="group/cite relative mx-0.5 inline-flex h-[20px] min-w-[20px] -translate-y-px cursor-default items-center justify-center rounded-sm bg-accent-soft px-1.5 align-middle font-mono text-[11px] font-medium text-accent-text outline-none transition-colors hover:bg-accent hover:text-accent-fg focus-visible:bg-accent focus-visible:text-accent-fg"
          >
            {n}
            {label && (
              <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 w-max max-w-[min(420px,80vw)] -translate-x-1/2 translate-y-1 break-all rounded-sm border border-line-strong bg-surface px-2.5 py-1.5 text-left font-mono text-[12px] font-normal leading-5 text-fg opacity-0 shadow-lg transition-[opacity,transform] duration-150 group-hover/cite:translate-y-0 group-hover/cite:opacity-100 group-focus-visible/cite:translate-y-0 group-focus-visible/cite:opacity-100">
                {label}
              </span>
            )}
          </span>
        );
      }
      return (
        <a href={href} target="_blank" rel="noreferrer" className="text-accent-text underline underline-offset-2">
          {children}
        </a>
      );
    },
    pre: ({ children }) => {
      const code = Children.toArray(children)[0];
      if (!isValidElement<{ className?: string; children?: ReactNode }>(code)) return <pre>{children}</pre>;
      const language = /language-([\w-]+)/.exec(code.props.className ?? "")?.[1] ?? "";
      if (language === "mermaid") return <MermaidDiagram source={textOf(code.props.children)} />;
      if (language === "flow") return <FlowStrip steps={textOf(code.props.children).split("\n").filter(Boolean)} />;
      return <CodeBlock language={language}>{code.props.children}</CodeBlock>;
    },
    code: ({ className, children }) =>
      className ? (
        <code className={className}>{children}</code>
      ) : (
        <code className="rounded-sm bg-surface-2 px-1 py-px font-mono text-[0.85em] text-fg">{children}</code>
      ),
  };

  const markdown = (text: string) => (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true, plainText: ["mermaid", "flow"] }]]}
      urlTransform={(url) => (url.startsWith(CITE_SCHEME) ? url : defaultUrlTransform(url))}
      components={components}
    >
      {text}
    </ReactMarkdown>
  );

  const prepared = prepare(content);
  const sections = splitSections(prepared);
  // Older answers (or ones that ignore the structure) render as plain Markdown.
  if (!sections.some((section) => section.kind !== "other")) {
    return <div className="answer-view">{markdown(prepared)}</div>;
  }

  return (
    <div className="answer-view space-y-6">
      {sections.map((section, i) => {
        switch (section.kind) {
          case "answer":
            return (
              <section key={i} className="answer-lead">
                {markdown(section.body)}
              </section>
            );
          case "diagram": {
            // One mermaid block plus a caption sentence: draw the block, put the prose under it.
            const fence = /```mermaid\s*\n([\s\S]*?)```/.exec(section.body);
            const caption = fence ? section.body.replace(fence[0], "").trim() : "";
            return (
              <section key={i}>
                <SectionTitle>{section.title}</SectionTitle>
                {fence ? (
                  <MermaidDiagram source={fence[1]!} caption={caption ? markdown(caption) : undefined} />
                ) : (
                  markdown(section.body)
                )}
              </section>
            );
          }
          case "how":
            return (
              <section key={i} className="answer-steps">
                <SectionTitle>{section.title}</SectionTitle>
                {markdown(section.body)}
              </section>
            );
          case "components":
            return (
              <section key={i} className="answer-components">
                <SectionTitle>{section.title}</SectionTitle>
                {markdown(section.body)}
              </section>
            );
          case "details":
            return (
              <details key={i} className="group border-t border-line pt-3">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold text-fg [&::-webkit-details-marker]:hidden">
                  <ChevronRight size={14} className="text-faint transition-transform group-open:rotate-90" aria-hidden />
                  {section.title}
                  <span className="ml-1 font-normal text-faint group-open:hidden">for a deeper look</span>
                </summary>
                <div className="pl-5">{markdown(section.body)}</div>
              </details>
            );
          case "missing":
            return (
              <section key={i} className="rounded-md border border-warn/30 bg-warn/[0.06] px-4 py-3">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-warn">
                  <HelpCircle size={14} aria-hidden /> Not shown in the retrieved code
                </div>
                {markdown(section.body)}
              </section>
            );
          default:
            return (
              <section key={i}>
                {section.title && <SectionTitle>{section.title}</SectionTitle>}
                {markdown(section.body)}
              </section>
            );
        }
      })}
    </div>
  );
}
