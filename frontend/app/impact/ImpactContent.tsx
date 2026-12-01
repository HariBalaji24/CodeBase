"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, ChevronDown, Loader2, Search } from "lucide-react";

import { AppShell } from "@/components/shell/AppShell";
import { ImpactGraph } from "@/components/impact/ImpactGraph";
import { button } from "@/lib/ui";
import {
  getDependencies,
  listGraphFiles,
  type DependencyInfo,
  type GraphFile,
} from "@/services/analysis.service";

const WIDTH = "mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8";
const MAX_LISTED = 200;

type Loaded<T> = { key: string; value: T | null; error: string };
type LevelId = "direct" | "second" | "far";
type View = "graph" | "list";

// A level is the number of import hops between a file and the one being changed.
const LEVELS: { id: LevelId; label: string; color: string; match: (distance: number) => boolean }[] = [
  { id: "direct", label: "Direct", color: "var(--sev-high)", match: (d) => d === 1 },
  { id: "second", label: "2 hops", color: "var(--sev-medium)", match: (d) => d === 2 },
  { id: "far", label: "3+ hops", color: "var(--faint)", match: (d) => d >= 3 },
];

const levelOf = (distance: number) => LEVELS.find((level) => level.match(distance)) ?? LEVELS[2]!;
const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export function ImpactContent() {
  const router = useRouter();
  const params = useSearchParams();
  const owner = params.get("owner") ?? "";
  const repo = params.get("repo") ?? "";
  const file = params.get("file") ?? "";
  const repoKey = `${owner}/${repo}`;

  const [files, setFiles] = useState<Loaded<GraphFile[]> | null>(null);
  const [info, setInfo] = useState<Loaded<DependencyInfo> | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!owner || !repo) return;
    let cancelled = false;
    listGraphFiles(owner, repo)
      .then((value) => !cancelled && setFiles({ key: repoKey, value, error: "" }))
      .catch((err) => !cancelled && setFiles({ key: repoKey, value: null, error: message(err, "Could not load the files.") }));
    return () => {
      cancelled = true;
    };
  }, [owner, repo, repoKey]);

  const graphFiles = files?.key === repoKey ? files.value : null;

  // Open on the most-imported file when none is chosen: it has the widest reach.
  const selected = file || graphFiles?.[0]?.file || "";
  const infoKey = `${repoKey}:${selected}`;

  useEffect(() => {
    if (!owner || !repo || !selected) return;
    let cancelled = false;
    getDependencies(owner, repo, selected, 300)
      .then((value) => !cancelled && setInfo({ key: infoKey, value, error: "" }))
      .catch((err) => !cancelled && setInfo({ key: infoKey, value: null, error: message(err, "Could not build the impact graph.") }));
    return () => {
      cancelled = true;
    };
  }, [owner, repo, selected, infoKey]);

  const current = info?.key === infoKey ? info : null;
  const loadingInfo = Boolean(selected) && !current;

  const choose = (path: string) => {
    router.replace(`/impact?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&file=${encodeURIComponent(path)}`, { scroll: false });
  };

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = graphFiles ?? [];
    return q ? all.filter((f) => f.file.toLowerCase().includes(q)) : all;
  }, [graphFiles, query]);

  if (!owner || !repo) {
    return (
      <AppShell>
        <div className={`${WIDTH} py-16`}>
          <h1 className="h-page">Impact analysis</h1>
          <p className="mt-3 text-[15px] text-dim">Pick an analyzed repository first, then open impact analysis from its card.</p>
          <Link href="/dashboard" className={`${button("primary")} mt-6`}>
            Go to repositories
          </Link>
        </div>
      </AppShell>
    );
  }

  const rail = (
    <div className="flex h-full flex-col">
      <div className="border-b border-line p-3">
        <label className="relative block">
          <span className="sr-only">Search files</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search files"
            className="h-9 w-full rounded-sm border border-line bg-surface pl-8 pr-2 text-[13px] text-fg placeholder:text-faint focus-visible:border-accent focus-visible:outline-none"
          />
        </label>
        <p className="mt-2 text-[11px] uppercase tracking-wide text-faint">
          {graphFiles ? `${matches.length} of ${graphFiles.length} files · by importers` : "Files"}
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!graphFiles && !files?.error && (
          <p className="flex items-center gap-2 p-4 text-[13px] text-dim">
            <Loader2 size={14} className="animate-spin" aria-hidden /> Loading files…
          </p>
        )}
        {files?.error && <p className="p-4 text-[13px] text-err">{files.error}</p>}
        <ul>
          {matches.slice(0, MAX_LISTED).map((item) => {
            const active = item.file === selected;
            return (
              <li key={item.file}>
                <button
                  type="button"
                  onClick={() => choose(item.file)}
                  aria-current={active ? "true" : undefined}
                  title={item.file}
                  className={`flex w-full items-center gap-2 border-l-2 px-3 py-1.5 text-left transition-colors ${
                    active ? "border-accent bg-accent-soft" : "border-transparent hover:bg-surface-2"
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[12.5px] text-fg">{item.file.split("/").pop()}</span>
                    <span className="block truncate text-[11px] text-faint">{item.file.split("/").slice(0, -1).join("/") || "root"}</span>
                  </span>
                  <span className="tnum shrink-0 text-[12px] text-dim" title="Files that import this one directly">
                    {item.importedBy}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {matches.length > MAX_LISTED && <p className="p-3 text-[12px] text-faint">Showing {MAX_LISTED}. Search to narrow the list.</p>}
        {graphFiles && matches.length === 0 && <p className="p-4 text-[13px] text-dim">No file matches “{query}”.</p>}
      </div>
    </div>
  );

  const data = current?.value ?? null;
  const backHref = `/analysis?repo=${encodeURIComponent(`https://github.com/${owner}/${repo}`)}`;

  return (
    <AppShell repo={{ label: repoKey }} rail={rail} railTitle="Files">
      <div className={`${WIDTH} pb-12 pt-5`}>
        {files?.error ? (
          <Problem text={files.error} />
        ) : graphFiles && graphFiles.length === 0 ? (
          <Problem text="No source files with imports were found in this repository’s index." />
        ) : !selected || loadingInfo ? (
          <p className="mt-6 flex items-center gap-2 text-[14px] text-dim">
            <Loader2 size={15} className="animate-spin" aria-hidden /> Building the impact graph…
          </p>
        ) : current?.error ? (
          <Problem text={current.error} />
        ) : data ? (
          <Report key={data.file} data={data} backHref={backHref} onSelect={choose} />
        ) : null}
      </div>
    </AppShell>
  );
}

function Report({ data, backHref, onSelect }: { data: DependencyInfo; backHref: string; onSelect: (file: string) => void }) {
  const [level, setLevel] = useState<LevelId | null>(null);
  const [view, setView] = useState<View>("graph");

  const counts = LEVELS.map((l) => data.impacted.filter((item) => l.match(item.distance)).length);
  const shown = useMemo(
    () => (level ? { ...data, impacted: data.impacted.filter((item) => levelOf(item.distance).id === level) } : data),
    [data, level],
  );
  const hasReach = data.impactedTotal > 0;

  return (
    <>
      <div className="flex items-center gap-2">
        <Link href={backHref} aria-label="Back to questions" title="Back to questions" className="grid h-8 w-8 shrink-0 place-items-center rounded-sm text-dim hover:bg-surface-2 hover:text-fg">
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <div className="min-w-0">
          <p className="eyebrow">Impact analysis</p>
          <h1 className="truncate font-mono text-[15px] font-medium text-fg" title={data.file}>
            {data.file}
          </h1>
        </div>
      </div>

      <dl className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1 border-y border-line py-2.5 text-[13px] text-dim">
        <Stat value={data.importedBy.length} label="imported by" />
        <Stat value={data.impactedTotal} label="files reached" />
        <Stat value={data.imports.length} label="imports" />
        <Stat value={data.external.length} label="packages" />
      </dl>

      {!hasReach ? (
        <p className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-[14px] text-dim">
          No other indexed file imports this one, so changing it does not reach any other file.
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by level">
              <Chip active={level === null} onClick={() => setLevel(null)} label="All" count={data.impacted.length} />
              {LEVELS.map((l, i) => (
                <Chip
                  key={l.id}
                  active={level === l.id}
                  disabled={counts[i] === 0}
                  onClick={() => setLevel(level === l.id ? null : l.id)}
                  label={l.label}
                  count={counts[i]!}
                  color={l.color}
                />
              ))}
            </div>
            <div className="flex rounded-sm bg-surface-2 p-0.5" role="tablist" aria-label="View">
              {(["graph", "list"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={`h-7 rounded-[3px] px-3 text-[12.5px] capitalize transition-colors ${view === v ? "bg-bg text-fg shadow-sm" : "text-dim hover:text-fg"}`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 rounded-md border border-line bg-surface p-3">
            {view === "graph" ? (
              <ImpactGraph info={shown} onSelect={onSelect} />
            ) : (
              <ul className="divide-y divide-line">
                {shown.impacted.map((item) => {
                  const l = levelOf(item.distance);
                  return (
                    <li key={item.file} className="flex items-center gap-3 py-1.5">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: l.color }} aria-hidden />
                      <button
                        type="button"
                        onClick={() => onSelect(item.file)}
                        title={item.file}
                        className="min-w-0 flex-1 truncate text-left font-mono text-[12.5px] text-fg underline-offset-4 hover:underline focus-visible:underline"
                      >
                        {item.file}
                      </button>
                      <span className="hidden shrink-0 truncate text-[12px] text-faint sm:block sm:max-w-[10rem]" title={item.via}>
                        {item.distance === 1 ? "direct" : `via ${item.via.split("/").pop()}`}
                      </span>
                      <span className="w-12 shrink-0 text-right text-[12px]" style={{ color: l.color }}>
                        {l.label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {data.impactedTotal > data.impacted.length && (
            <p className="mt-1.5 text-[12px] text-faint">Showing the nearest {data.impacted.length} of {data.impactedTotal} files.</p>
          )}
        </>
      )}

      {data.external.length > 0 && (
        <details className="group mt-3 text-[13px]">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-dim hover:text-fg">
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
            {data.external.length} external package{data.external.length === 1 ? "" : "s"}
          </summary>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.external.map((pkg) => (
              <span key={pkg} className="rounded border border-line px-1.5 py-0.5 font-mono text-[12px] text-dim">
                {pkg}
              </span>
            ))}
          </div>
        </details>
      )}

      <p className="mt-4 text-[11.5px] leading-5 text-faint">
        Built from import statements only; levels count hops, not risk. Dynamic lookups and configuration-driven wiring are not visible.
      </p>
    </>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dd className="tnum font-display text-[18px] font-semibold leading-none text-fg">{value}</dd>
      <dt>{label}</dt>
    </div>
  );
}

function Chip({
  label,
  count,
  active,
  disabled,
  color,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  disabled?: boolean;
  color?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active ? "border-accent bg-accent-soft text-fg" : "border-line text-dim hover:border-line-strong hover:text-fg"
      }`}
    >
      {color && <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} aria-hidden />}
      {label}
      <span className="tnum text-faint">{count}</span>
    </button>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <p className="mt-6 flex items-start gap-2 rounded-md border border-line bg-surface px-4 py-3 text-[14px] text-dim" role="alert">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-err" aria-hidden />
      {text}
    </p>
  );
}
