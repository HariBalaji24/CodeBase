"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, X } from "lucide-react";

import { getDependencies, type DependencyInfo } from "../../services/analysis.service";
import { ImpactLevels } from "./ImpactLevels";

const MAX_NODES = 14;
const ROW = 34;
const WIDTH = 760;
const BOX_W = 280;

const base = (path: string) => path.split("/").pop() ?? path;

// One file's place in the import graph: imports on the left, importers on the right.
// Click any box to re-centre on that file. "Affected" lists everything a change can reach.
export function DependencyPanel({
  owner,
  repo,
  file,
  onClose,
}: {
  owner: string;
  repo: string;
  file: string;
  onClose: () => void;
}) {
  // The file being viewed; resets when the parent opens the panel on a different file.
  const [nav, setNav] = useState({ from: file, current: file });
  if (nav.from !== file) setNav({ from: file, current: file });
  const current = nav.current;
  const setCurrent = (path: string) => setNav((prev) => ({ ...prev, current: path }));

  // A result is stored with the request it answers, so "loading" is simply "no result for this request yet".
  const key = `${owner}/${repo}/${current}`;
  const [loaded, setLoaded] = useState<{ key: string; info: DependencyInfo | null; error: string } | null>(null);
  const loading = loaded?.key !== key;
  const info = loading ? null : loaded.info;
  const error = loading ? "" : loaded.error;

  useEffect(() => {
    let cancelled = false;
    getDependencies(owner, repo, current)
      .then((result) => {
        if (!cancelled) setLoaded({ key, info: result, error: "" });
      })
      .catch((err) => {
        if (!cancelled) setLoaded({ key, info: null, error: err instanceof Error ? err.message : "Could not load the graph." });
      });
    return () => {
      cancelled = true;
    };
  }, [owner, repo, current, key]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const left = info?.imports.slice(0, MAX_NODES) ?? [];
  const right = info?.importedBy.slice(0, MAX_NODES) ?? [];
  const rows = Math.max(left.length, right.length, 1);
  const height = rows * ROW + 20;
  const midY = height / 2;
  const y = (i: number, n: number) => 10 + ((height - 20) / Math.max(n, 1)) * (i + 0.5);
  const centreX = (WIDTH - BOX_W) / 2;
  const sideW = centreX - 36;

  const box = (path: string, x: number, yy: number, w: number, className: string, onClick?: () => void) => {
    const label = base(path);
    const max = Math.floor(w / 7);
    return (
      <g key={`${x}-${path}`} className={onClick ? "cursor-pointer" : undefined} onClick={onClick}>
        <title>{path}</title>
        <rect x={x} y={yy - 13} width={w} height={26} rx={5} className={className} />
        <text x={x + 8} y={yy + 4} fontSize={11.5} className="fill-current font-mono">
          {label.length > max ? `${label.slice(0, max - 1)}…` : label}
        </text>
      </g>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <aside
        role="dialog"
        aria-label="Dependency graph"
        className="flex h-full w-full max-w-[820px] flex-col overflow-y-auto border-l border-line bg-bg p-5 text-fg shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="h-page h-page--sm">Dependency graph</h2>
            <p className="truncate font-mono text-[12px] text-dim" title={current}>
              {current}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-dim hover:text-fg">
            <X size={18} />
          </button>
        </div>

        {loading && (
          <div className="mt-6 flex items-center gap-2 text-[13px] text-dim">
            <Loader2 size={14} className="animate-spin" /> Building graph…
          </div>
        )}
        {error && <p className="mt-6 text-[13px] text-err">{error}</p>}

        {info && !loading && (
          <>
            <div className="mt-5 flex justify-between px-1 text-[11px] uppercase tracking-wide text-faint">
              <span>Imports ({info.imports.length})</span>
              <span>Imported by ({info.importedBy.length})</span>
            </div>
            <svg viewBox={`0 0 ${WIDTH} ${height}`} className="mt-1 w-full text-fg" role="img" aria-label={`Imports and importers of ${info.file}`}>
              {left.map((p, i) => (
                <line key={`l${p}`} x1={sideW} y1={y(i, left.length)} x2={centreX} y2={midY} className="stroke-line-strong" strokeWidth={1} />
              ))}
              {right.map((p, i) => (
                <line key={`r${p}`} x1={centreX + BOX_W} y1={midY} x2={WIDTH - sideW} y2={y(i, right.length)} className="stroke-line-strong" strokeWidth={1} />
              ))}
              {left.map((p, i) => box(p, 0, y(i, left.length), sideW, "fill-surface stroke-line-strong", () => setCurrent(p)))}
              {right.map((p, i) => box(p, WIDTH - sideW, y(i, right.length), sideW, "fill-surface stroke-line-strong", () => setCurrent(p)))}
              {box(info.file, centreX, midY, BOX_W, "fill-accent/20 stroke-accent")}
            </svg>
            {(info.imports.length > MAX_NODES || info.importedBy.length > MAX_NODES) && (
              <p className="text-[12px] text-faint">Showing the first {MAX_NODES} per side.</p>
            )}

            {info.external.length > 0 && (
              <section className="mt-5">
                <h3 className="h-label">External packages</h3>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {info.external.map((p) => (
                    <span key={p} className="rounded border border-line px-1.5 py-0.5 font-mono text-[12px] text-dim">
                      {p}
                    </span>
                  ))}
                </div>
              </section>
            )}

            <ImpactLevels info={info} onSelect={setCurrent} />
            <Link
              href={`/impact?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&file=${encodeURIComponent(info.file)}`}
              className="link-draw mt-4 inline-block text-[13px] text-dim hover:text-fg"
            >
              Open the full impact page
            </Link>
            <p className="mt-6 text-[11px] text-faint">Click any file to move the graph to it. Built from import statements only.</p>
          </>
        )}
      </aside>
    </div>
  );
}
