"use client";

import { useCallback, useEffect, useId, useMemo, useState, type ComponentType } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FileCode2,
  FolderGit2,
  Layers,
  MessageSquareText,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  getRepositoryStats,
  listRepositories,
  type IndexedRepo,
  type RepoStats,
} from "@/services/analysis.service";
import { AppShell } from "@/components/shell/AppShell";
import { button } from "@/lib/ui";
import { useRepoSubmit } from "@/lib/useRepoSubmit";
import { BarChart } from "@/components/dashboard/BarChart";
import { CountUp } from "@/components/dashboard/CountUp";
import { Donut, type Slice } from "@/components/dashboard/Donut";

// Each repository keeps one stage colour everywhere on the page (avatar, card edge, ring), assigned in
// fixed order by name so a filter or sort never repaints it.
const TONES = ["var(--sky)", "var(--mint)", "var(--amber)", "var(--coral)", "var(--rose)"];

const EASE = [0.23, 1, 0.32, 1] as const;

const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.07 } } };
const rise = { hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0, transition: { duration: 0.36, ease: EASE } } };

const keyOf = (repo: IndexedRepo) => `${repo.owner}/${repo.repo}`;
const dateOf = (repo: IndexedRepo) => Date.parse(repo.indexedAt ?? "") || 0;
const number = (n: number) => n.toLocaleString("en-US");

function timeAgo(iso: string | null): string {
  if (!iso) return "unknown";
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return "unknown";

  const seconds = Math.max(0, (Date.now() - parsed) / 1000);
  const units: [number, string][] = [
    [86400 * 30, "mo"],
    [86400, "d"],
    [3600, "h"],
    [60, "min"],
  ];
  for (const [size, label] of units) {
    if (seconds >= size) return `${Math.floor(seconds / size)} ${label} ago`;
  }
  return "just now";
}

type SortKey = "recent" | "name" | "files";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "recent", label: "Recent" },
  { key: "name", label: "Name" },
  { key: "files", label: "Files" },
];

type StatsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; stats: RepoStats };

const WIDTH = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";

/* =========================================================
   PAGE
========================================================= */

export default function RepositoryDashboard() {
  const [repos, setRepos] = useState<IndexedRepo[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");

  const load = useCallback(async () => {
    setError("");
    setRepos(null);
    try {
      setRepos(await listRepositories());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the analyzed repositories.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data fetch
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = (repos ?? []).filter(
      (r) => !q || [keyOf(r), r.language ?? "", r.framework ?? ""].join(" ").toLowerCase().includes(q),
    );
    return [...filtered].sort((a, b) => {
      if (sort === "files") return b.files - a.files;
      if (sort === "name") return keyOf(a).localeCompare(keyOf(b));
      return dateOf(b) - dateOf(a);
    });
  }, [repos, query, sort]);

  const latest = repos?.length ? [...repos].sort((a, b) => dateOf(b) - dateOf(a))[0] : undefined;
  const hasRepos = !error && repos !== null && repos.length > 0;
  const totalFiles = (repos ?? []).reduce((sum, r) => sum + r.files, 0);
  const totalChunks = (repos ?? []).reduce((sum, r) => sum + r.chunks, 0);
  const maxChunks = Math.max(1, ...(repos ?? []).map((r) => r.chunks));

  const toneOf = useMemo(() => {
    const map = new Map<string, string>();
    [...(repos ?? [])]
      .sort((x, y) => keyOf(x).localeCompare(keyOf(y)))
      .forEach((r, i) => map.set(keyOf(r), TONES[i % TONES.length]));
    return (r: IndexedRepo) => map.get(keyOf(r)) ?? TONES[0];
  }, [repos]);

  // The ring shows each repository's share of all chunks; small ones fold into "others".
  const slices: Slice[] = useMemo(() => {
    const sorted = [...(repos ?? [])].sort((a, b) => b.chunks - a.chunks);
    const head = sorted.slice(0, 4).map((r) => ({ key: keyOf(r), label: keyOf(r), value: r.chunks, color: toneOf(r) }));
    const rest = sorted.slice(4);
    return rest.length
      ? [...head, { key: "__others", label: `${rest.length} other${rest.length === 1 ? "" : "s"}`, value: rest.reduce((s, r) => s + r.chunks, 0), color: "var(--line-strong)" }]
      : head;
  }, [repos, toneOf]);

  const stats: { icon: IconType; label: string; value?: number; text?: string }[] = [
    { icon: FolderGit2, label: "Repositories", value: repos?.length ?? 0 },
    { icon: FileCode2, label: "Files indexed", value: totalFiles },
    { icon: Layers, label: "Code chunks", value: totalChunks },
    { icon: Clock, label: "Last indexed", text: timeAgo(latest?.indexedAt ?? null) },
  ];

  return (
    <AppShell>
      {/* ---------- header: title on the left, the index form on the right ---------- */}
      <section aria-labelledby="dash-title" className="relative overflow-hidden border-b border-line">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_24rem_at_85%_-10%,var(--accent-soft),transparent)]" aria-hidden />
        <motion.div variants={stagger} initial="hidden" animate="show" className={`${WIDTH} relative grid gap-10 pb-12 pt-10 sm:pt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:items-center lg:gap-14`}>
          <div>
            <motion.p variants={rise} className="eyebrow">
              Library
            </motion.p>
            <motion.h1 variants={rise} id="dash-title" className="h-page h-page--xl mt-3">
              Repositories
            </motion.h1>
            <motion.p variants={rise} className="mt-3 max-w-[48ch] text-[16px] leading-7 text-dim">
              {error
                ? "The repository list could not be loaded."
                : repos === null
                  ? "Loading your repositories…"
                  : repos.length === 0
                    ? "Nothing indexed yet. Add a repository to start asking questions."
                    : `Pick a repository to ask about its code, or index another one.`}
            </motion.p>
          </div>
          <motion.div variants={rise}>
            <IndexForm />
          </motion.div>
        </motion.div>
      </section>

      <div className={`${WIDTH} pb-24`}>
        {/* ---------- headline numbers ---------- */}
        {!error && (
          <motion.ul variants={stagger} initial="hidden" animate="show" className="-mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Totals across repositories">
            {stats.map(({ icon: Icon, label, value, text }) => (
              <motion.li key={label} variants={rise} className="relative rounded-lg border border-line bg-surface p-4 sm:p-5">
                <span className="grid h-9 w-9 place-items-center rounded-md bg-accent-soft text-accent-text">
                  <Icon size={18} aria-hidden />
                </span>
                <p className="mt-4 text-[13px] text-faint">{label}</p>
                <p className="mt-1 font-display text-[28px] font-semibold leading-none tracking-[-0.02em] text-fg sm:text-[32px]">
                  {repos === null ? (
                    <span className="inline-block h-7 w-16 animate-pulse rounded-sm bg-surface-2 align-middle" aria-hidden />
                  ) : text !== undefined ? (
                    text
                  ) : (
                    <CountUp value={value ?? 0} />
                  )}
                </p>
              </motion.li>
            ))}
          </motion.ul>
        )}

        {error && <ErrorState message={error} onRetry={load} />}
        {!error && repos === null && <LoadingCards />}
        {!error && repos !== null && repos.length === 0 && <EmptyState />}

        {/* ---------- graphs ---------- */}
        {hasRepos && (
          <section aria-labelledby="graphs-title" className="mt-10">
            <h2 id="graphs-title" className="sr-only">
              Index size by repository
            </h2>
            <div className="grid gap-5 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
              <Donut title="Where the chunks are" unit="chunks" slices={slices} />
              <BarChart
                title="Files per repository"
                note="source files indexed"
                unit="files"
                color="var(--mint)"
                bars={(repos ?? []).map((r) => ({ key: keyOf(r), label: keyOf(r), value: r.files }))}
              />
            </div>
          </section>
        )}

        {/* ---------- repositories ---------- */}
        {hasRepos && (
          <section aria-labelledby="list-title" className="mt-14">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <h2 id="list-title" className="h-section sm:min-w-[14rem]">
                Your repositories
              </h2>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <label className="flex h-11 w-full items-center gap-2 rounded-md border border-line bg-surface px-3 transition-colors focus-within:border-accent sm:w-64">
                  <Search className="h-4 w-4 shrink-0 text-faint" aria-hidden />
                  <span className="sr-only">Filter repositories</span>
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter by name"
                    className="h-full w-full bg-transparent text-sm text-fg outline-none placeholder:text-faint"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label="Clear filter"
                      className="press -mr-1 grid h-8 w-8 place-items-center rounded-sm text-faint hover:bg-surface-2 hover:text-fg"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </label>

                <div role="group" aria-label="Sort repositories" className="flex items-center gap-1 self-start rounded-md border border-line bg-surface p-1 sm:self-auto">
                  {SORTS.map((option) => {
                    const on = sort === option.key;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => setSort(option.key)}
                        aria-pressed={on}
                        className={`press h-9 rounded-sm px-3.5 text-[13px] font-medium ${on ? "bg-surface-2 text-fg" : "text-dim hover:text-fg"}`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {visible.length > 0 ? (
              <ul className="mt-6 grid items-start gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {visible.map((repo, i) => (
                  <RepoCard key={keyOf(repo)} repo={repo} tone={toneOf(repo)} share={repo.chunks / maxChunks} index={i} />
                ))}
              </ul>
            ) : (
              <div className="mt-6 flex flex-col items-start gap-3 rounded-lg border border-dashed border-line-strong px-6 py-10">
                <p className="text-[15px] text-dim">No repositories match &ldquo;{query}&rdquo;.</p>
                <button type="button" onClick={() => setQuery("")} className={button("tonal", "sm")}>
                  Clear filter
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </AppShell>
  );
}

type IconType = ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;

/* =========================================================
   INDEX A NEW REPOSITORY
========================================================= */

function IndexForm() {
  const { url, error, change, handleSubmit } = useRepoSubmit();
  const id = useId();

  return (
    <form onSubmit={handleSubmit} noValidate className="rounded-lg border border-line-strong bg-surface p-5 shadow-[0_24px_48px_-32px_rgb(0_0_0/0.8)] sm:p-6">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-md bg-surface-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/github.svg" alt="" width={20} height={20} className="mark-ink h-5 w-5" />
        </span>
        <div>
          <label htmlFor={id} className="block text-[15px] font-semibold text-fg">
            Index a new repository
          </label>
          <p className="text-[13px] text-faint">Paste a GitHub repository URL.</p>
        </div>
      </div>
      <input
        id={id}
        type="url"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        value={url}
        onChange={(e) => change(e.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        placeholder="https://github.com/owner/repository"
        className="code mt-4 h-11 w-full min-w-0 rounded-md border border-line-strong bg-bg px-3 text-fg outline-none transition-colors placeholder:text-faint focus:border-accent aria-invalid:border-err"
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-err">
          {error}
        </p>
      )}
      <button type="submit" className={button("primary", "md", "group mt-3 w-full")}>
        Analyze repository
        <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
      </button>
    </form>
  );
}

/* =========================================================
   CARD
========================================================= */

function Avatar({ owner, tone }: { owner: string; tone: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-lg p-[2px] text-[14px] font-semibold text-[#0b0e1a]" style={{ background: tone }}>
      {failed ? (
        owner.slice(0, 1).toUpperCase()
      ) : (
        // GitHub already serves a resized avatar; next/image would only add a proxy hop.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`https://github.com/${encodeURIComponent(owner)}.png?size=88`}
          alt=""
          width={40}
          height={40}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full rounded-[8px] object-cover"
        />
      )}
    </span>
  );
}

function RepoCard({ repo, tone, share, index }: { repo: IndexedRepo; tone: string; share: number; index: number }) {
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<StatsState>({ status: "idle" });
  const key = keyOf(repo);
  const encoded = encodeURIComponent(repo.repourl);
  const panelId = `insights-${key}`.replace(/[^a-z0-9_-]/gi, "-");

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next || stats.status === "ready" || stats.status === "loading") return;
    setStats({ status: "loading" });
    try {
      setStats({ status: "ready", stats: await getRepositoryStats(repo.owner, repo.repo) });
    } catch (err) {
      setStats({
        status: "error",
        message: err instanceof Error ? err.message : "Could not load repository insights.",
      });
    }
  };

  return (
    <motion.li
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: Math.min(index, 8) * 0.05, ease: EASE }}
      className="group/card relative overflow-hidden rounded-lg border border-line bg-surface transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-line-strong"
    >
      <span className="absolute inset-x-0 top-0 h-1" style={{ background: tone }} aria-hidden />

      <div className="p-5 pt-6">
        <div className="flex items-center gap-3">
          <Avatar owner={repo.owner} tone={tone} />
          <div className="min-w-0">
            <p className="truncate text-[13px] text-faint">{repo.owner}</p>
            <Link href={`/analysis?repo=${encoded}`} className="link-draw block truncate font-display text-[19px] font-semibold leading-tight tracking-[-0.01em] text-fg" title={key}>
              {repo.repo}
            </Link>
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-3 gap-2">
          {[
            { icon: FileCode2, label: "Files", value: number(repo.files) },
            { icon: Layers, label: "Chunks", value: number(repo.chunks) },
            { icon: Clock, label: "Indexed", value: timeAgo(repo.indexedAt) },
          ].map(({ icon: Icon, label, value }) => (
            <div key={label} className="min-w-0 rounded-md bg-bg px-2.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-[12px] text-faint">
                <Icon size={13} aria-hidden />
                {label}
              </dt>
              <dd className="tnum mt-1 truncate text-[15px] font-medium text-fg">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-4" aria-label={`${Math.round(share * 100)}% of the largest repository's chunks`}>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
            <motion.div
              className="h-full rounded-full"
              style={{ background: tone }}
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(share * 100, 3)}%` }}
              transition={{ duration: 0.8, ease: EASE, delay: 0.2 + Math.min(index, 8) * 0.05 }}
            />
          </div>
          <p className="mt-1.5 text-[12px] text-faint">Size next to your largest repository</p>
        </div>

        <div className="mt-5 grid gap-2">
          <Link href={`/analysis?repo=${encoded}`} className={button("primary", "sm", "group w-full")}>
            <MessageSquareText className="h-4 w-4" aria-hidden />
            Ask
            <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden />
          </Link>
          <div className="grid grid-cols-3 gap-2">
            <Link href={`/impact?owner=${encodeURIComponent(repo.owner)}&repo=${encodeURIComponent(repo.repo)}`} className={button("tonal", "sm", "w-full px-2")}>
              Impact
            </Link>
            <Link href={`/details?repo=${encoded}`} className={button("tonal", "sm", "w-full px-2")}>
              Details
            </Link>
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-controls={panelId}
              className={button("tonal", "sm", "w-full gap-1.5 px-2")}
            >
              <Sparkles className="h-4 w-4" aria-hidden />
              Insights
            </button>
          </div>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panelId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE } }}
            transition={{ duration: 0.24, ease: EASE }}
            className="overflow-hidden"
          >
            <div className="border-t border-line bg-bg/50 p-5">
              <Insights state={stats} tone={tone} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}

function Insights({ state, tone }: { state: StatsState; tone: string }) {
  if (state.status === "idle" || state.status === "loading") {
    return (
      <div className="space-y-2.5" role="status">
        <div className="h-3 w-32 animate-pulse rounded-xs bg-surface-2" />
        <div className="h-3 animate-pulse rounded-xs bg-surface-2" />
        <div className="h-3 w-2/3 animate-pulse rounded-xs bg-surface-2" />
        <span className="sr-only">Loading repository insights</span>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <p role="alert" className="flex items-start gap-2 text-sm text-err">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {state.message}
      </p>
    );
  }

  const { stats } = state;
  const totalChunks = stats.chunks || 1;
  const languages = stats.languages.slice(0, 6);

  return (
    <div className="grid gap-6">
      <div>
        <h3 className="h-label">Languages, by share of chunks</h3>
        <ul className="mt-3 space-y-2.5">
          {languages.map((language, i) => {
            const pct = Math.round((language.chunks / totalChunks) * 100);
            return (
              <li key={language.name} className="grid grid-cols-[96px_minmax(0,1fr)_40px] items-center gap-3 text-sm">
                <span className="truncate text-fg">{language.name}</span>
                <span className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                  <motion.span
                    className="block h-full rounded-full"
                    style={{ background: tone }}
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.max(pct, 1)}%` }}
                    transition={{ duration: 0.6, ease: EASE, delay: i * 0.05 }}
                  />
                </span>
                <span className="code text-right text-dim">{pct}%</span>
              </li>
            );
          })}
        </ul>
      </div>

      <div>
        <h3 className="h-label">Largest files, by chunks</h3>
        <ul className="mt-3 space-y-2">
          {stats.topFiles.slice(0, 5).map((file) => (
            <li key={file.path} className="flex items-center justify-between gap-4">
              <span className="code min-w-0 truncate text-fg" title={file.path}>
                {file.path}
              </span>
              <span className="code shrink-0 text-dim">{number(file.chunks)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* =========================================================
   STATES
========================================================= */

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mt-12 max-w-2xl rounded-lg border border-err/40 bg-err/8 p-5">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-err" aria-hidden />
        <div className="min-w-0">
          <h2 className="font-medium text-fg">Couldn&apos;t load repositories</h2>
          <p className="mt-1 break-words text-sm text-dim">{message}</p>
          <button type="button" onClick={onRetry} className={button("tonal", "sm", "mt-4")}>
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}

function LoadingCards() {
  return (
    <div role="status" className="mt-10 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="rounded-lg border border-line bg-surface p-5">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 animate-pulse rounded-lg bg-surface-2" />
            <div className="space-y-2">
              <div className="h-3 w-16 animate-pulse rounded-xs bg-surface-2" />
              <div className="h-4 w-32 animate-pulse rounded-xs bg-surface-2" />
            </div>
          </div>
          <div className="mt-5 grid grid-cols-3 gap-2">
            {[0, 1, 2].map((j) => (
              <div key={j} className="h-14 animate-pulse rounded-md bg-surface-2" />
            ))}
          </div>
        </div>
      ))}
      <span className="sr-only">Loading repositories</span>
    </div>
  );
}

const STEPS: { icon: IconType; title: string; text: string }[] = [
  { icon: FolderGit2, title: "Paste a URL", text: "Any GitHub repository you can read." },
  { icon: Layers, title: "It gets indexed", text: "Files are parsed, split into chunks and embedded." },
  { icon: MessageSquareText, title: "Ask about the code", text: "Answers cite the files and lines they used." },
];

function EmptyState() {
  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="mt-10 rounded-lg border border-dashed border-line-strong bg-surface/60 p-6 sm:p-10">
      <motion.h2 variants={rise} className="h-page h-page--sm">
        Index your first repository
      </motion.h2>
      <motion.p variants={rise} className="mt-2 max-w-[56ch] text-[15px] leading-7 text-dim">
        Paste a GitHub URL in the form above. Indexing runs in the background, and you can start asking questions when it finishes.
      </motion.p>
      <ol className="mt-8 grid gap-4 sm:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, text }, i) => (
          <motion.li key={title} variants={rise} className="rounded-lg border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <span className="grid h-10 w-10 place-items-center rounded-md bg-accent-soft text-accent-text">
                <Icon size={20} aria-hidden />
              </span>
              <span className="code text-faint">0{i + 1}</span>
            </div>
            <h3 className="mt-4 font-display text-[17px] font-semibold text-fg">{title}</h3>
            <p className="mt-1.5 text-[14px] leading-6 text-dim">{text}</p>
          </motion.li>
        ))}
      </ol>
    </motion.div>
  );
}
