"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import getgithubrepository from "@/services/file.service";
import { AppShell } from "@/components/shell/AppShell";
import { ErrorIllustration, ImportIllustration } from "@/components/illustrations/Illustrations";
import { EmptyState } from "@/components/ui/States";
import { STAGE_ORDER, STAGES as PIPELINE } from "@/components/workspace/IndexingTimeline";
import { button } from "@/lib/ui";

/* =========================================================
   TYPES
========================================================= */

interface Repository {
  name?: string;
  full_name?: string;
  description?: string | null;
  html_url?: string;
  homepage?: string | null;
  language?: string | null;

  stargazers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  watchers_count?: number;
  size?: number;

  default_branch?: string;
  topics?: string[];

  created_at?: string;
  updated_at?: string;
  pushed_at?: string;

  private?: boolean;
  archived?: boolean;

  owner?: {
    login?: string;
    avatar_url?: string;
    html_url?: string;
  };
}

const EASE = [0.23, 1, 0.32, 1] as const;

/* =========================================================
   PAGE
========================================================= */

export const AnalyzePage = () => {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [response, setResponse] = useState<Repository | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  /* =======================================================
     FETCH REPOSITORY
  ======================================================= */

  useEffect(() => {
    const fetchRepository = async () => {
      const url =
        searchParams.get("repo") ??
        (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("repo") : null);

      if (!url) {
        setError("No GitHub repository URL was provided.");
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError("");

        const data = await getgithubrepository(url);

        setResponse(data);
      } catch (err) {
        console.error(err);
        setError("Unable to fetch repository details.");
      } finally {
        setLoading(false);
      }
    };

    fetchRepository();
  }, [searchParams]);

  if (loading) return <AnalysisLoading />;
  if (error) return <AnalysisError message={error} />;
  if (!response) return null;

  /* =======================================================
     ANALYZE REPOSITORY
  ======================================================= */

  const handleAnalyze = () => {
    if (!response.html_url) return;
    router.push(`/analysis?repo=${encodeURIComponent(response.html_url)}`);
  };

  const fullName = response.full_name || response.name || "Repository";
  const topics = response.topics ?? [];

  const facts: { label: string; value: ReactNode }[] = [
    { label: "Stars", value: <Num value={response.stargazers_count} /> },
    { label: "Forks", value: <Num value={response.forks_count} /> },
    { label: "Open issues", value: <Num value={response.open_issues_count} /> },
    { label: "Watchers", value: <Num value={response.watchers_count} /> },
    { label: "Language", value: response.language || "Not specified" },
    { label: "Default branch", value: <span className="code">{response.default_branch || "Not specified"}</span> },
    { label: "Size", value: response.size ? <span className="code">{response.size.toLocaleString("en-US")} KB</span> : "Not available" },
    { label: "Created", value: formatDate(response.created_at) },
    { label: "Last push", value: formatDate(response.pushed_at) },
  ];

  return (
    <AppShell repo={{ label: fullName }}>
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: EASE }}
        className="mx-auto w-full max-w-[1040px] px-4 pb-24 pt-8 sm:px-6 sm:pt-12 lg:px-8"
      >
        {/* ---------- Header: who, what, and the one action ---------- */}
        <header className="flex flex-col gap-6 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            {response.owner?.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={response.owner.avatar_url}
                alt=""
                width={56}
                height={56}
                className="h-11 w-11 shrink-0 rounded-md object-cover ring-1 ring-line"
              />
            ) : (
              <span className="h-11 w-11 shrink-0 rounded-md bg-surface-2 ring-1 ring-line" aria-hidden />
            )}
            <div className="min-w-0">
              <p className="font-mono text-[12px] text-faint">Step 2 of 3 · check the repository</p>
              <h1 className="h-page mt-1">
                {fullName}
              </h1>
              <p className="mt-1.5 max-w-2xl text-[14.5px] leading-6 text-dim">
                {response.description || "No description provided for this repository."}
              </p>
              <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-faint">
                <li>{response.private ? "Private" : "Public"}</li>
                {response.archived && <li className="text-warn">Archived</li>}
                {response.language && <li>{response.language}</li>}
                {response.owner?.login && <li>Owned by {response.owner.login}</li>}
              </ul>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row lg:shrink-0">
            <button type="button" onClick={handleAnalyze} className={button("primary", "md", "group")}>
              Start indexing
              <ArrowRight className="h-4 w-4 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden />
            </button>
            {response.html_url && (
              <a href={response.html_url} target="_blank" rel="noopener noreferrer" className={button("tonal", "md")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/github.svg" alt="" width={16} height={16} className="mark-ink h-4 w-4" />
                View on GitHub
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            )}
          </div>
        </header>

        <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
          {/* ---------- What analyzing does ---------- */}
          <section aria-labelledby="pipeline-title" className="order-2 lg:order-1">
            <h2 id="pipeline-title" className="text-[15px] font-semibold text-fg">
              What indexing does
            </h2>
            <div className="mt-4 grid items-start gap-6 rounded-lg border border-line bg-surface p-5 sm:grid-cols-[180px_minmax(0,1fr)]">
              <ImportIllustration className="w-full" />
              <ol className="space-y-2.5">
                {STAGE_ORDER.map((key, i) => (
                  <li key={key} className="grid grid-cols-[20px_72px_minmax(0,1fr)] items-baseline gap-2 text-[13.5px] max-sm:grid-cols-[20px_minmax(0,1fr)]">
                    <span className="tnum font-mono text-[11.5px] text-faint">{i + 1}</span>
                    <span className="font-medium text-fg">{PIPELINE[key].name}</span>
                    <span className="leading-5 text-dim max-sm:col-start-2">{PIPELINE[key].text}</span>
                  </li>
                ))}
              </ol>
            </div>
            <p className="mt-3 text-[13px] leading-6 text-faint">
              Runs in a background worker. You can watch each stage, leave, and come back; questions open once the index is saved.
            </p>

            {topics.length > 0 && (
              <div className="mt-10">
                <h2 className="text-[12.5px] font-medium text-faint">Topics</h2>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {topics.map((topic) => (
                    <li key={topic} className="rounded-sm border border-line px-2 py-0.5 font-mono text-[12px] text-dim">
                      {topic}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* ---------- Facts ---------- */}
          <aside aria-labelledby="facts-title" className="order-1 lg:order-2">
            <h2 id="facts-title" className="text-[12.5px] font-medium text-faint">
              About this repository
            </h2>
            <dl className="mt-3 border-t border-line">
              {facts.map((fact) => (
                <div key={fact.label} className="flex items-baseline justify-between gap-4 border-b border-line py-2.5">
                  <dt className="text-[13px] text-dim">{fact.label}</dt>
                  <dd className="text-right text-[13px] text-fg">{fact.value}</dd>
                </div>
              ))}
            </dl>

            <ul className="mt-6 space-y-1">
              {response.homepage && (
                <ExternalRow href={response.homepage} label="Project homepage" />
              )}
              {response.owner?.html_url && (
                <ExternalRow href={response.owner.html_url} label={`${response.owner.login ?? "Owner"} on GitHub`} />
              )}
            </ul>
          </aside>
        </div>
      </motion.div>
    </AppShell>
  );
};

/* =========================================================
   PARTS
========================================================= */

function Num({ value }: { value?: number }) {
  return <span className="code">{formatNumber(value)}</span>;
}

function ExternalRow({ href, label }: { href: string; label: string }) {
  return (
    <li>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="press group flex min-h-11 items-center justify-between gap-3 rounded-sm px-2 text-sm text-dim hover:bg-surface-2 hover:text-fg"
      >
        <span className="truncate">{label}</span>
        <ArrowUpRight
          className="h-4 w-4 shrink-0 transition-transform duration-150 ease-out group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
          aria-hidden
        />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    </li>
  );
}

function AnalysisLoading() {
  return (
    <AppShell>
      <div role="status" className="mx-auto w-full max-w-6xl px-4 pt-8 sm:px-6 sm:pt-12 lg:px-8">
        <div className="flex items-start gap-4 border-b border-line pb-8">
          <div className="h-14 w-14 animate-pulse rounded-sm bg-surface-2" />
          <div className="flex-1 space-y-3 pt-1">
            <div className="h-7 w-64 max-w-full animate-pulse rounded-xs bg-surface-2" />
            <div className="h-4 w-96 max-w-full animate-pulse rounded-xs bg-surface-2" />
          </div>
        </div>
        <p className="mt-6 text-sm text-dim">Loading repository details from GitHub…</p>
      </div>
    </AppShell>
  );
}

function AnalysisError({ message }: { message: string }) {
  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[760px] px-4 pt-16 sm:px-6">
        <EmptyState
          tone="error"
          art={<ErrorIllustration kind="repo" />}
          title={message}
          actions={
            <>
              <button type="button" onClick={() => window.location.reload()} className={button("tonal", "sm")}>
                Try again
              </button>
              <Link href="/dashboard" className={button("ghost", "sm")}>
                Back to repositories
              </Link>
            </>
          }
        >
          Check that the URL points to a GitHub repository you can read. Private repositories need GitHub access the backend can use.
        </EmptyState>
      </div>
    </AppShell>
  );
}

/* =========================================================
   HELPERS
========================================================= */

function formatNumber(value?: number): string {
  if (value === undefined || value === null) return "0";
  return new Intl.NumberFormat("en", {
    notation: value >= 1000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(value);
}

function formatDate(value?: string): string {
  if (!value) return "Not available";
  return new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric" }).format(new Date(value));
}
