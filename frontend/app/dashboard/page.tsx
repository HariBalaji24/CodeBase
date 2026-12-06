"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, BarChart3, ChevronRight, Copy, GitFork, Info, MessageSquare, MoreHorizontal, Search, X } from "lucide-react";
import {
  getChatHistory,
  getRepositoryStats,
  listRepositories,
  type IndexedRepo,
  type RepoStats,
} from "@/services/analysis.service";
import { AppShell } from "@/components/shell/AppShell";
import { EmptySearchIllustration, EmptyWorkspaceIllustration, ErrorIllustration, ImportIllustration } from "@/components/illustrations/Illustrations";
import { EmptyState } from "@/components/ui/States";
import { copyText } from "@/components/ui/Toast";
import { button, iconButton } from "@/lib/ui";
import { useRepoSubmit } from "@/lib/useRepoSubmit";

const keyOf = (repo: IndexedRepo) => `${repo.owner}/${repo.repo}`;
const dateOf = (repo: IndexedRepo) => Date.parse(repo.indexedAt ?? "") || 0;
const number = (n: number) => n.toLocaleString("en-US");
const workspace = (repo: IndexedRepo) => `/analysis?repo=${encodeURIComponent(repo.repourl)}`;

function timeAgo(iso: string | null): string {
  if (!iso) return "—";
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return "—";
  const seconds = Math.max(0, (Date.now() - parsed) / 1000);
  const units: [number, string][] = [
    [86400 * 30, "mo"],
    [86400 * 7, "w"],
    [86400, "d"],
    [3600, "h"],
    [60, "m"],
  ];
  for (const [size, label] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${label} ago`;
  return "just now";
}

type SortKey = "recent" | "name" | "size";
const SORTS: { key: SortKey; label: string }[] = [
  { key: "recent", label: "Recent" },
  { key: "name", label: "Name" },
  { key: "size", label: "Size" },
];

const WIDTH = "mx-auto w-full max-w-[1120px] px-4 sm:px-6 lg:px-8";

/* =========================================================
   PAGE
========================================================= */

export default function RepositoryDashboard() {
  const [repos, setRepos] = useState<IndexedRepo[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setError("");
    setRepos(null);
    try {
      setRepos(await listRepositories());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the indexed repositories.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data fetch
    void load();
  }, [load]);

  // "/" focuses the repository filter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA"].includes(t.tagName)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = (repos ?? []).filter((r) => !q || keyOf(r).toLowerCase().includes(q));
    return [...filtered].sort((a, b) => {
      if (sort === "size") return b.chunks - a.chunks;
      if (sort === "name") return keyOf(a).localeCompare(keyOf(b));
      return dateOf(b) - dateOf(a);
    });
  }, [repos, query, sort]);

  const recent = useMemo(() => [...(repos ?? [])].sort((a, b) => dateOf(b) - dateOf(a)).slice(0, 3), [repos]);
  const hasRepos = !error && repos !== null && repos.length > 0;

  return (
    <AppShell>
      <title>Repositories · CodeBase</title>
      <div className={`${WIDTH} pb-24 pt-8 sm:pt-12`}>
        {/* ---------- header: title, the import action ---------- */}
        <header className="flex flex-col gap-6 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="h-page">Repositories</h1>
            <p className="mt-1.5 text-[14px] text-dim">
              {error
                ? "The repository list could not be loaded."
                : repos === null
                  ? "Loading…"
                  : repos.length === 0
                    ? "Nothing indexed yet."
                    : `${repos.length} indexed · open one to ask about its code`}
            </p>
          </div>
          <ImportForm />
        </header>

        {error && (
          <EmptyState
            className="mt-10"
            tone="error"
            art={<ErrorIllustration kind="repo" />}
            title="Couldn’t load your repositories"
            actions={
              <button type="button" onClick={load} className={button("tonal", "sm")}>
                Try again
              </button>
            }
          >
            <span className="break-words">{error}</span>
          </EmptyState>
        )}
        {!error && repos === null && <LoadingRows />}
        {!error && repos !== null && repos.length === 0 && <FirstRun />}

        {hasRepos && (
          <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_280px]">
            <section aria-labelledby="list-title" className="min-w-0">
              <h2 id="list-title" className="sr-only">
                Your repositories
              </h2>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label className="flex h-9 flex-1 items-center gap-2 rounded-sm border border-line bg-surface px-3 transition-colors focus-within:border-accent">
                  <Search className="h-4 w-4 shrink-0 text-faint" aria-hidden />
                  <span className="sr-only">Filter repositories</span>
                  <input ref={searchRef} type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter repositories" className="h-full w-full bg-transparent text-[13.5px] text-fg outline-none placeholder:text-faint" />
                  {query ? (
                    <button type="button" onClick={() => setQuery("")} aria-label="Clear filter" className="text-faint hover:text-fg">
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  ) : (
                    <kbd className="kbd">/</kbd>
                  )}
                </label>
                <div role="group" aria-label="Sort repositories" className="flex self-start rounded-sm border border-line bg-surface p-0.5 sm:self-auto">
                  {SORTS.map((o) => (
                    <button key={o.key} type="button" onClick={() => setSort(o.key)} aria-pressed={sort === o.key} className={`press h-7 rounded-[5px] px-3 text-[12.5px] ${sort === o.key ? "bg-surface-2 text-fg" : "text-dim hover:text-fg"}`}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              {visible.length > 0 ? (
                <div className="mt-3 overflow-hidden rounded-lg border border-line">
                  <div className="hidden grid-cols-[minmax(0,1fr)_72px_80px_88px_72px] gap-4 border-b border-line bg-surface px-4 py-2 text-[11.5px] text-faint sm:grid" aria-hidden>
                    <span>Repository</span>
                    <span className="text-right">Files</span>
                    <span className="text-right">Chunks</span>
                    <span className="text-right">Indexed</span>
                    <span />
                  </div>
                  <ul className="divide-y divide-line">
                    {visible.map((repo) => (
                      <RepoRow key={keyOf(repo)} repo={repo} />
                    ))}
                  </ul>
                </div>
              ) : (
                <EmptyState
                  className="mt-8"
                  art={<EmptySearchIllustration />}
                  title={`No repository matches “${query}”`}
                  actions={
                    <>
                      <button type="button" onClick={() => setQuery("")} className={button("tonal", "sm")}>
                        Clear filter
                      </button>
                      <a href="#import" className={button("ghost", "sm")}>
                        Import it instead
                      </a>
                    </>
                  }
                >
                  The filter matches owner and name. Check the spelling, or import the repository if it is not indexed yet.
                </EmptyState>
              )}
            </section>

            <RecentQuestions repos={recent} />
          </div>
        )}
      </div>
    </AppShell>
  );
}

/* =========================================================
   IMPORT
========================================================= */

function ImportForm() {
  const { url, error, change, handleSubmit } = useRepoSubmit();
  const id = useId();
  return (
    <form id="import" onSubmit={handleSubmit} noValidate className="w-full scroll-mt-20 lg:max-w-[440px]">
      <label htmlFor={id} className="mb-1.5 block text-[12.5px] font-medium text-dim">
        Import a GitHub repository
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={url}
          onChange={(e) => change(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : `${id}-hint`}
          placeholder="https://github.com/owner/repository"
          className="h-9 min-w-0 flex-1 rounded-sm border border-line-strong bg-surface px-3 font-mono text-[12.5px] text-fg outline-none transition-colors placeholder:text-faint focus:border-accent aria-invalid:border-err"
        />
        <button type="submit" className={button("primary", "md")}>
          Import
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-[12.5px] text-err">
          {error}
        </p>
      ) : (
        <p id={`${id}-hint`} className="mt-1.5 text-[12px] text-faint">
          You can check the repository before indexing starts.
        </p>
      )}
    </form>
  );
}

/* =========================================================
   ROW
========================================================= */

type StatsState = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; stats: RepoStats };

function Avatar({ owner }: { owner: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-sm border border-line bg-surface-2 text-[12px] font-semibold text-dim">
      {failed ? (
        owner.slice(0, 1).toUpperCase()
      ) : (
        // GitHub serves resized avatars; next/image would only add a proxy hop.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`https://github.com/${encodeURIComponent(owner)}.png?size=64`} alt="" width={32} height={32} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      )}
    </span>
  );
}

function RepoRow({ repo }: { repo: IndexedRepo }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [stats, setStats] = useState<StatsState>({ status: "idle" });
  const menuRef = useRef<HTMLDivElement>(null);
  const key = keyOf(repo);
  const panelId = `insights-${key}`.replace(/[^a-z0-9_-]/gi, "-");

  useEffect(() => {
    if (!menu) return;
    const down = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", esc);
    };
  }, [menu]);

  const toggleInsights = async () => {
    setMenu(false);
    const next = !open;
    setOpen(next);
    if (!next || stats.status === "ready" || stats.status === "loading") return;
    setStats({ status: "loading" });
    try {
      setStats({ status: "ready", stats: await getRepositoryStats(repo.owner, repo.repo) });
    } catch (err) {
      setStats({ status: "error", message: err instanceof Error ? err.message : "Could not load repository insights." });
    }
  };

  const item = "flex h-8 w-full items-center gap-2.5 rounded-sm px-2.5 text-left text-[13px] text-dim hover:bg-surface-2 hover:text-fg";

  return (
    <li className="group/row relative">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 transition-colors duration-100 hover:bg-surface sm:grid-cols-[minmax(0,1fr)_72px_80px_88px_72px]">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar owner={repo.owner} />
          <div className="min-w-0">
            <Link href={workspace(repo)} className="block truncate text-[14px] font-medium text-fg after:absolute after:inset-0 after:content-['']" title={`Open ${key}`}>
              <span className="font-normal text-dim">{repo.owner}/</span>
              {repo.repo}
            </Link>
            <p className="tnum mt-0.5 truncate font-mono text-[11.5px] text-faint sm:hidden">
              {number(repo.files)} files · {timeAgo(repo.indexedAt)}
            </p>
          </div>
        </div>
        <span className="tnum hidden text-right font-mono text-[12.5px] text-dim sm:block">{number(repo.files)}</span>
        <span className="tnum hidden text-right font-mono text-[12.5px] text-dim sm:block">{number(repo.chunks)}</span>
        <span className="tnum hidden text-right font-mono text-[12.5px] text-faint sm:block" title={repo.indexedAt ?? undefined}>
          {timeAgo(repo.indexedAt)}
        </span>
        <div ref={menuRef} className="relative z-10 flex items-center justify-end gap-0.5">
          <Link href={workspace(repo)} aria-label={`Open ${key}`} className={iconButton("text-faint group-hover/row:text-fg", "sm")}>
            <ArrowRight size={15} aria-hidden />
          </Link>
          <button type="button" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} aria-label={`More actions for ${key}`} className={iconButton("", "sm")}>
            <MoreHorizontal size={15} aria-hidden />
          </button>
          {menu && (
            <div role="menu" className="float pop-in absolute right-0 top-full z-30 mt-1 w-52 p-1">
              <Link role="menuitem" href={workspace(repo)} className={item}>
                <MessageSquare size={14} aria-hidden /> Open workspace
              </Link>
              <Link role="menuitem" href={`/impact?owner=${encodeURIComponent(repo.owner)}&repo=${encodeURIComponent(repo.repo)}`} className={item}>
                <GitFork size={14} aria-hidden /> Impact analysis
              </Link>
              <button role="menuitem" type="button" onClick={toggleInsights} aria-controls={panelId} className={item}>
                <BarChart3 size={14} aria-hidden /> {open ? "Hide" : "Show"} languages and files
              </button>
              <Link role="menuitem" href={`/details?repo=${encodeURIComponent(repo.repourl)}`} className={item}>
                <Info size={14} aria-hidden /> Repository details
              </Link>
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  setMenu(false);
                  copyText(repo.repourl, "URL copied");
                }}
                className={item}
              >
                <Copy size={14} aria-hidden /> Copy GitHub URL
              </button>
            </div>
          )}
        </div>
      </div>
      <div id={panelId} className="disclosure relative z-10" data-open={open} inert={!open}>
        <div>
          <div className="border-t border-line bg-sidebar px-4 py-4 sm:pl-[60px]">
            <Insights state={stats} />
          </div>
        </div>
      </div>
    </li>
  );
}

function Insights({ state }: { state: StatsState }) {
  if (state.status === "idle" || state.status === "loading") {
    return (
      <div className="space-y-2" role="status">
        <div className="h-2.5 w-40 animate-pulse rounded-xs bg-surface-2" />
        <div className="h-2.5 w-64 animate-pulse rounded-xs bg-surface-2" />
        <span className="sr-only">Loading repository insights</span>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <p role="alert" className="flex items-start gap-2 text-[13px] text-err">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {state.message}
      </p>
    );
  }
  const { stats } = state;
  const total = stats.chunks || 1;
  const langs = stats.languages.slice(0, 5);
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <h3 className="text-[12px] font-medium text-faint">Languages, by chunks</h3>
        {/* one stacked bar: proportions at a glance, the legend gives the numbers */}
        <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
          {langs.map((l, i) => (
            <span key={l.name} style={{ width: `${(l.chunks / total) * 100}%`, background: `color-mix(in oklab, var(--accent) ${100 - i * 18}%, var(--surface-2))` }} />
          ))}
        </div>
        <ul className="mt-2.5 space-y-1">
          {langs.map((l, i) => (
            <li key={l.name} className="flex items-center gap-2 text-[12.5px]">
              <span className="h-2 w-2 rounded-[2px]" style={{ background: `color-mix(in oklab, var(--accent) ${100 - i * 18}%, var(--surface-2))` }} aria-hidden />
              <span className="text-fg">{l.name}</span>
              <span className="tnum ml-auto font-mono text-dim">{Math.round((l.chunks / total) * 100)}%</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="text-[12px] font-medium text-faint">Largest files, by chunks</h3>
        <ul className="mt-2 space-y-1">
          {stats.topFiles.slice(0, 5).map((f) => (
            <li key={f.path} className="flex items-center justify-between gap-4 text-[12.5px]">
              <span className="min-w-0 truncate font-mono text-fg" title={f.path}>
                {f.path}
              </span>
              <span className="tnum shrink-0 font-mono text-dim">{number(f.chunks)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* =========================================================
   RECENT QUESTIONS (real saved conversations of the latest repositories)
========================================================= */

function RecentQuestions({ repos }: { repos: IndexedRepo[] }) {
  const [items, setItems] = useState<{ repo: IndexedRepo; question: string }[] | null>(null);
  const reposKey = repos.map(keyOf).join(",");

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      repos.map((repo) =>
        getChatHistory(repo.owner, repo.repo)
          .then((h) => h.filter((m) => m.role === "user").slice(-2).reverse().map((m) => ({ repo, question: m.content })))
          .catch(() => []),
      ),
    ).then((lists) => !cancelled && setItems(lists.flat().slice(0, 5)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reposKey identifies the list
  }, [reposKey]);

  return (
    <aside aria-labelledby="recent-title" className="min-w-0">
      <h2 id="recent-title" className="text-[12.5px] font-medium text-faint">
        Recent questions
      </h2>
      {items === null ? (
        <div className="mt-3 space-y-2" role="status" aria-label="Loading recent questions">
          {[80, 64, 72].map((w) => (
            <div key={w} className="h-3 animate-pulse rounded-xs bg-surface-2" style={{ width: `${w}%` }} />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="mt-2 text-[13px] leading-5 text-faint">Questions you ask in a workspace show up here.</p>
      ) : (
        <ul className="mt-2 -mx-2">
          {items.map(({ repo, question }, i) => (
            <li key={i}>
              <Link href={workspace(repo)} className="group block rounded-sm px-2 py-2 hover:bg-surface">
                <span className="line-clamp-2 text-[13px] leading-5 text-dim group-hover:text-fg">{question}</span>
                <span className="mt-0.5 flex items-center gap-1 font-mono text-[11px] text-faint">
                  {keyOf(repo)}
                  <ChevronRight size={11} className="opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

/* =========================================================
   STATES
========================================================= */

function LoadingRows() {
  return (
    <div role="status" className="mt-8 overflow-hidden rounded-lg border border-line">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-0">
          <div className="h-8 w-8 animate-pulse rounded-sm bg-surface-2" />
          <div className="h-3 w-48 animate-pulse rounded-xs bg-surface-2" style={{ animationDelay: `${i * 100}ms` }} />
          <div className="ml-auto h-3 w-20 animate-pulse rounded-xs bg-surface-2" />
        </div>
      ))}
      <span className="sr-only">Loading repositories</span>
    </div>
  );
}

const STEPS = [
  { title: "Import", text: "Paste the URL of a GitHub repository above." },
  { title: "Index", text: "A background worker parses, chunks and embeds it. You can watch each stage." },
  { title: "Ask", text: "Ask in plain language. Every answer cites the files and lines it used." },
];

function FirstRun() {
  return (
    <section aria-labelledby="first-title" className="mt-12 grid items-center gap-10 md:grid-cols-[minmax(0,1fr)_300px]">
      <div>
        <h2 id="first-title" className="text-[18px] font-semibold text-fg">
          Import your first repository
        </h2>
        <p className="mt-1.5 max-w-[52ch] text-[14px] leading-6 text-dim">Small and medium repositories index in a minute or two. Larger ones take longer; you can leave and come back.</p>
        <ol className="mt-6 space-y-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-3.5">
              <span className="tnum grid h-6 w-6 shrink-0 place-items-center rounded-sm border border-line-strong font-mono text-[11.5px] text-dim">{i + 1}</span>
              <div>
                <h3 className="text-[14px] font-medium text-fg">{s.title}</h3>
                <p className="text-[13.5px] leading-6 text-dim">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <a href="#import" className={button("primary", "md", "mt-6")} onClick={() => setTimeout(() => document.querySelector<HTMLInputElement>("#import input")?.focus(), 50)}>
          Paste a repository URL
        </a>
      </div>
      <div className="hidden space-y-6 md:block">
        <EmptyWorkspaceIllustration className="w-full" />
        <ImportIllustration className="w-full opacity-80" />
      </div>
    </section>
  );
}
