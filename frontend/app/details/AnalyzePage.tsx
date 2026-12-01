"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { AlertTriangle, ArrowRight, ArrowUpRight } from "lucide-react";
import getgithubrepository from "@/services/file.service";
import { AppShell } from "@/components/shell/AppShell";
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

// The worker's real stages, in order (backend workers/repo.worker.ts).
const STAGES = [
  { name: "Download", text: "The repository is fetched as a zip archive." },
  { name: "Parse", text: "Source files are extracted and read with tree-sitter." },
  { name: "Chunk", text: "Files are split into chunks that keep their line ranges." },
  { name: "Embed", text: "Each chunk is turned into a vector for similarity search." },
  { name: "Save", text: "Vectors and metadata are written to the repository index." },
];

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
        className="mx-auto w-full max-w-6xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12 lg:px-8"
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
                className="h-12 w-12 shrink-0 rounded-sm object-cover ring-1 ring-line sm:h-14 sm:w-14"
              />
            ) : (
              <span className="h-12 w-12 shrink-0 rounded-sm bg-surface-2 ring-1 ring-line sm:h-14 sm:w-14" aria-hidden />
            )}
            <div className="min-w-0">
              <h1 className="h-page h-page--xl">
                {fullName}
              </h1>
              <p className="mt-2 max-w-2xl text-[15px] leading-7 text-dim sm:text-base">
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
            <button type="button" onClick={handleAnalyze} className={button("primary", "lg", "group")}>
              Analyze repository
              <ArrowRight className="h-4 w-4 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden />
            </button>
            {response.html_url && (
              <a href={response.html_url} target="_blank" rel="noopener noreferrer" className={button("tonal", "lg")}>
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
            <h2 id="pipeline-title" className="h-section">
              What happens when you analyze it
            </h2>
            <p className="mt-2 max-w-xl text-[15px] leading-7 text-dim">
              Indexing runs in a background worker. You can watch each stage, then ask questions once the index is
              saved; every answer lists the files and lines it used.
            </p>
            <ol className="mt-6 border-t border-line">
              {STAGES.map((stage, i) => (
                <li key={stage.name} className="grid grid-cols-[32px_120px_minmax(0,1fr)] items-baseline gap-3 border-b border-line py-3.5 max-sm:grid-cols-[32px_minmax(0,1fr)]">
                  <span className="code text-faint">{i + 1}</span>
                  <span className="text-[15px] font-medium text-fg">{stage.name}</span>
                  <span className="text-[15px] leading-6 text-dim max-sm:col-start-2">{stage.text}</span>
                </li>
              ))}
            </ol>

            {topics.length > 0 && (
              <div className="mt-10">
                <h2 className="h-label">Topics</h2>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {topics.map((topic) => (
                    <li key={topic} className="code rounded-sm bg-surface-2 px-2.5 py-1 text-dim">
                      {topic}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* ---------- Facts ---------- */}
          <aside aria-labelledby="facts-title" className="order-1 lg:order-2">
            <h2 id="facts-title" className="h-label">
              About this repository
            </h2>
            <dl className="mt-3 border-t border-line">
              {facts.map((fact) => (
                <div key={fact.label} className="flex items-baseline justify-between gap-4 border-b border-line py-2.5">
                  <dt className="text-sm text-dim">{fact.label}</dt>
                  <dd className="text-right text-sm text-fg">{fact.value}</dd>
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
      <div className="mx-auto w-full max-w-2xl px-4 pt-12 sm:px-6">
        <div role="alert" className="rounded-md border border-err/40 bg-err/8 p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-err" aria-hidden />
            <div className="min-w-0">
              <h1 className="font-medium text-fg">{message}</h1>
              <p className="mt-1 text-sm leading-6 text-dim">
                Check that the URL points to a GitHub repository and that the backend is running, then try again.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => window.location.reload()} className={button("tonal", "sm")}>
                  Try again
                </button>
                <Link href="/dashboard" className={button("ghost", "sm")}>
                  Back to repositories
                </Link>
              </div>
            </div>
          </div>
        </div>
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
