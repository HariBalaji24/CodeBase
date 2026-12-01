"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  ExternalLink,
  FileCode2,
  Folder,
  Loader2,
  Network,
  RotateCcw,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { AppShell } from "@/components/shell/AppShell";
import { StatusChip, type IndexState } from "@/components/shell/StatusChip";
import { AnswerView } from "@/components/ai/AnswerView";
import { DependencyPanel } from "@/components/analysis/DependencyPanel";
import { PipelineScene } from "@/components/analysis/PipelineScene";
import { button } from "@/lib/ui";

import {
  startAnalysis,
  getAnalysisStatus,
  cancelAnalysis,
  searchRepository,
  askAgent,
  getChatHistory,
  clearChatHistory,
  listRepositoryChunks,
  ApiError,
  type AnalysisStatus as AnalysisJobStatus,
  type SearchHit,
  type AgentStep,
  type RetrievalMetrics,
} from "../../services/analysis.service";

/* =========================================================
   TYPES + CONSTANTS
========================================================= */

type StepStatus = "queued" | "running" | "complete" | "failed";

interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  hits?: SearchHit[];
  steps?: AgentStep[];
  metrics?: RetrievalMetrics;
  llmError?: string | null;
  failed?: boolean;
}

// Real pipeline order, matching workers/repo.worker.ts on the backend.
const STAGE_ORDER = ["downloading", "parsing", "chunking", "embedding", "saving"] as const;
type Stage = (typeof STAGE_ORDER)[number];

const STAGES: Record<Stage, { name: string; fill: string; ink: string }> = {
  downloading: { name: "Download", fill: "bg-sky", ink: "text-sky-ink" },
  parsing: { name: "Parse", fill: "bg-mint", ink: "text-mint-ink" },
  chunking: { name: "Chunk", fill: "bg-amber", ink: "text-amber-ink" },
  embedding: { name: "Embed", fill: "bg-coral", ink: "text-coral-ink" },
  saving: { name: "Save", fill: "bg-rose", ink: "text-rose-ink" },
};

const STAGE_LABELS: Record<string, string> = {
  queued: "Queued for analysis",
  waiting: "Waiting for a worker",
  delayed: "Retrying shortly",
  active: "Starting analysis",
  downloading: "Downloading the repository",
  parsing: "Reading source files",
  chunking: "Splitting files into chunks",
  embedding: "Embedding code chunks",
  saving: "Saving the index",
  completed: "Analysis complete",
  failed: "Analysis failed",
};

// The failure reason the backend gives a job that was cancelled (queue.service.ts).
const CANCELLED_MESSAGE = "Analysis cancelled.";

// Starter questions, split by the depth of answer they get (llm.service.ts answerDepth).
const STARTERS = {
  quick: ["Where is authentication implemented?", "What are the main entry points?", "Which file sets up the database?"],
  deep: [
    "How is the application structured? Show the architecture.",
    "Walk me through what happens when a request comes in.",
    "How do the main modules depend on each other?",
  ],
};

const EASE = [0.23, 1, 0.32, 1] as const;

// One work area for the page and the composer, wide enough that titles sit on one line
// and tables and diagrams get room.
const PAGE_WIDTH = "mx-auto w-full max-w-[1180px] px-4 sm:px-6 lg:px-10";

// Page titles: sized for a tool, not a landing page, so they stay on one line.
const TITLE = "h-page";

const enter = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.26, ease: EASE } };

/* =========================================================
   PAGE
========================================================= */

export function AnalysisContent() {
  const searchParams = useSearchParams();

  const repo =
    searchParams.get("repo") ??
    (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("repo") : null) ??
    "";

  const { owner, name } = parseOwnerRepo(repo);

  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searching, setSearching] = useState(false);
  const [agentMode, setAgentMode] = useState(false);
  const [graphFile, setGraphFile] = useState<string | null>(null);

  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const [analysisStage, setAnalysisStage] = useState<string>("queued");
  const [analysisError, setAnalysisError] = useState("");
  const [analysisResult, setAnalysisResult] = useState<{ files: number; chunks: number } | null>(null);

  // What the worker is doing right now, as reported by the backend.
  const [jobState, setJobState] = useState("starting");
  const [progressMessage, setProgressMessage] = useState("Contacting the backend…");
  const [workerOnline, setWorkerOnline] = useState(true);
  const [jobLogs, setJobLogs] = useState<string[]>([]);
  const [queuedAt, setQueuedAt] = useState<number | null>(null);
  // Set while status requests are failing; polling keeps retrying meanwhile.
  const [connectionError, setConnectionError] = useState("");
  // Incremented by "Try again" to restart the whole start + poll flow.
  const [runId, setRunId] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  // Set when the job was removed from the queue, so polling does not report it as missing.
  const pollingStopped = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  const [repoStructure, setRepoStructure] = useState<string[]>([]);
  const [structureLoading, setStructureLoading] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  /* =======================================================
     ANALYSIS PROGRESS
     POST /analyze queues a BullMQ job that downloads the repo zip, parses + chunks it and
     embeds every chunk. GET /analyze/:jobId is polled until it finishes.
  ======================================================= */

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    if (!repo) return;

    setAnalysisProgress(0);
    setAnalysisComplete(false);
    setAnalysisStage("queued");
    setAnalysisError("");
    setJobState("starting");
    setProgressMessage("Contacting the backend…");
    setConnectionError("");
    setJobLogs([]);
    setJobId(null);
    setCancelling(false);
    setCancelError("");
    pollingStopped.current = false;

    const applyStatus = (status: AnalysisJobStatus) => {
      setJobId(status.jobId);
      setJobState(status.state);
      setWorkerOnline(status.workerOnline !== false);
      setJobLogs(status.logs ?? []);
      setQueuedAt(status.queuedAt ?? null);

      if (status.state === "completed") {
        setAnalysisProgress(100);
        setAnalysisStage("completed");
        setAnalysisComplete(true);
        if (status.result) setAnalysisResult(status.result);
        return true;
      }

      if (status.state === "failed") {
        setAnalysisError(status.error || "Repository analysis failed.");
        // Keep the stage it failed in, so the timeline can point at that step.
        if (status.progress && typeof status.progress === "object") setAnalysisStage(status.progress.stage);
        return true;
      }

      const progress = status.progress;
      if (progress && typeof progress === "object") {
        setAnalysisProgress(progress.percent);
        setAnalysisStage(progress.stage);
        setProgressMessage(progress.message ?? STAGE_LABELS[progress.stage] ?? progress.stage);
      } else if (status.state === "delayed") {
        setProgressMessage(
          `Retrying after an error (attempt ${(status.attemptsMade ?? 0) + 1} of ${status.maxAttempts ?? 2})`,
        );
      } else if (status.state === "waiting") {
        setProgressMessage("Waiting for a worker to pick up the job");
      } else {
        setProgressMessage("Starting analysis");
      }

      return false;
    };

    const poll = async (jobId: string, failures = 0) => {
      if (cancelled || pollingStopped.current) return;

      try {
        const status = await getAnalysisStatus(jobId);
        if (cancelled || pollingStopped.current) return;
        setConnectionError("");
        if (applyStatus(status)) return;
        failures = 0;
      } catch (err) {
        if (cancelled || pollingStopped.current) return;
        if (err instanceof ApiError && err.code === "JOB_NOT_FOUND") {
          setAnalysisError("The analysis job no longer exists (it may have been removed from the queue).");
          return;
        }
        failures += 1;
        setConnectionError(err instanceof Error ? err.message : "Could not reach the backend.");
      }

      // Back off while the backend is unreachable, up to one attempt every 10s.
      timer = setTimeout(() => poll(jobId, failures), failures ? Math.min(1500 * 2 ** failures, 10_000) : 1500);
    };

    const start = async () => {
      try {
        const status = await startAnalysis(repo);
        if (cancelled) return;
        if (!applyStatus(status)) poll(status.jobId);
      } catch (err) {
        if (cancelled) return;
        setAnalysisError(err instanceof Error ? err.message : "Unable to start repository analysis.");
      }
    };

    start();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [repo, runId]);

  // Ticks the elapsed-time display while a job is in progress.
  useEffect(() => {
    if (analysisComplete || analysisError) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [analysisComplete, analysisError]);

  // File structure for the rail, once indexed.
  useEffect(() => {
    if (!analysisComplete || !owner || !name) {
      setRepoStructure([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setStructureLoading(true);
      try {
        const result = await listRepositoryChunks(owner, name, 150, 0);
        if (!cancelled && result) {
          setRepoStructure(Array.from(new Set(result.chunks.map((c) => c.path).filter(Boolean))).sort());
        }
      } catch {
        // The tree is a convenience; the page works without it.
      } finally {
        if (!cancelled) setStructureLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [analysisComplete, owner, name]);

  // Restores the saved conversation for this repository.
  const [historyError, setHistoryError] = useState("");
  useEffect(() => {
    if (!owner || !name) return;
    let cancelled = false;
    getChatHistory(owner, name).then(
      (saved) => {
        if (cancelled) return;
        const restored: ChatMessage[] = saved.map((item) => ({
          id: item.id,
          role: item.role,
          content: item.content,
          hits: item.meta?.hits,
          steps: item.meta?.steps,
          metrics: item.meta?.metrics,
          llmError: item.meta?.llmError,
        }));
        // Anything asked while this was loading stays after the saved messages.
        setMessages((current) => [...restored, ...current.filter((m) => m.id > (restored.at(-1)?.id ?? 0) && !restored.some((r) => r.id === m.id))]);
      },
      (err: Error) => !cancelled && setHistoryError(err.message),
    );
    return () => {
      cancelled = true;
    };
  }, [owner, name]);

  const clearHistory = async () => {
    if (!owner || !name) return;
    try {
      await clearChatHistory(owner, name);
      setMessages([]);
      setHistoryError("");
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "The history could not be cleared.");
    }
  };

  // A new question scrolls to the top of its turn, so the answer reads from the start.
  const lastUserId = [...messages].reverse().find((m) => m.role === "user")?.id;
  useEffect(() => {
    if (!lastUserId) return;
    document.getElementById(`turn-${lastUserId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [lastUserId]);

  // The composer grows with its text, up to a limit.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  const elapsed = queuedAt ? formatDuration(now - queuedAt) : null;
  const retry = () => setRunId((id) => id + 1);
  const wasCancelled = analysisError === CANCELLED_MESSAGE;

  const cancel = async () => {
    if (!jobId || cancelling) return;
    setCancelling(true);
    setCancelError("");
    try {
      if ((await cancelAnalysis(jobId)) === "removed") {
        // The job had not started and is gone: nothing left to poll.
        pollingStopped.current = true;
        setAnalysisError(CANCELLED_MESSAGE);
      }
      // Otherwise the worker is stopping; polling shows the job as cancelled when it has.
    } catch (err) {
      setCancelling(false);
      // The job finished or failed first: polling is about to show that, so say nothing.
      if (err instanceof ApiError && err.code === "NOT_RUNNING") return;
      setCancelError(err instanceof Error ? err.message : "Could not cancel the analysis.");
    }
  };

  /* =======================================================
     ASK
  ======================================================= */

  const askQuestion = async (question?: string) => {
    const value = (question ?? input).trim();
    if (!value || searching || !analysisComplete || !owner || !name) return;

    setMessages((previous) => [...previous, { id: Date.now(), role: "user", content: value }]);
    setInput("");
    setSearching(true);

    try {
      const result = agentMode
        ? await askAgent(owner, name, value)
        : { ...(await searchRepository(owner, name, value)), steps: undefined };
      setMessages((previous) => [
        ...previous,
        {
          id: Date.now() + 1,
          role: "assistant",
          content:
            result.answer ??
            (result.hits.length
              ? `No written answer is available, but ${result.hits.length} relevant code excerpt${result.hits.length === 1 ? " was" : "s were"} found. They are listed under Sources.`
              : "No code in this repository matched that question. Try naming a file, function or feature."),
          hits: result.hits,
          steps: result.steps,
          ...("metrics" in result ? { metrics: result.metrics } : {}),
          llmError: result.llmError,
        },
      ]);
    } catch (err) {
      setMessages((previous) => [
        ...previous,
        {
          id: Date.now() + 1,
          role: "assistant",
          content: err instanceof Error ? err.message : "The question could not be answered.",
          failed: true,
        },
      ]);
    } finally {
      setSearching(false);
      textareaRef.current?.focus();
    }
  };

  const indexState: IndexState = analysisError
    ? "failed"
    : analysisComplete
      ? "ready"
      : jobState === "waiting" || jobState === "starting"
        ? "queued"
        : "indexing";

  const repoLabel = owner && name ? `${owner}/${name}` : "Repository";
  const turns = groupTurns(messages);

  return (
    <AppShell
      fill
      repo={{
        label: repoLabel,
        state: indexState,
        stateLabel: wasCancelled ? "Cancelled" : indexState === "indexing" ? `Indexing ${analysisProgress}%` : undefined,
      }}
      rail={
        <Rail
          repo={repo}
          owner={owner}
          name={name}
          percent={analysisProgress}
          repoLabel={repoLabel}
          indexState={indexState}
          wasCancelled={wasCancelled}
          result={analysisResult}
          stage={analysisStage}
          failed={Boolean(analysisError)}
          files={repoStructure}
          filesLoading={structureLoading}
          onSelectFile={setGraphFile}
        />
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`${PAGE_WIDTH} pb-16 pt-8 lg:pt-10`}>
          {!analysisComplete ? (
            <IndexingView
              repoLabel={repoLabel}
              stage={analysisStage}
              percent={analysisProgress}
              message={progressMessage}
              elapsed={elapsed}
              error={analysisError}
              wasCancelled={wasCancelled}
              onRetry={retry}
              onCancel={cancel}
              canCancel={Boolean(jobId) && !cancelling}
              cancelling={cancelling}
              notices={
                <>
                  {cancelError && <Notice>{cancelError}</Notice>}
                  {jobState === "waiting" && !workerOnline && (
                    <Notice>
                      No worker is running, so this job is waiting in the queue. Start the backend with{" "}
                      <code className="code">npm run dev</code> (it runs the worker too), or run{" "}
                      <code className="code">npm run worker</code> if the API was started with RUN_WORKER=false.
                    </Notice>
                  )}
                  {connectionError && <Notice>{connectionError} Retrying…</Notice>}
                </>
              }
              logs={jobLogs}
            />
          ) : turns.length === 0 ? (
            <EmptyState name={name || repoLabel} result={analysisResult} onAsk={askQuestion} />
          ) : (
            <div>
              <div className="mb-4 flex items-center justify-end gap-3">
                {historyError && <span className="text-sm text-rose-ink">{historyError}</span>}
                <button type="button" onClick={clearHistory} disabled={searching} className="text-sm text-dim underline-offset-4 hover:underline focus-visible:underline disabled:opacity-50">
                  Clear history
                </button>
              </div>
              {turns.map((turn, index) => (
                <Turn
                  key={turn.question.id}
                  question={turn.question}
                  answer={turn.answer}
                  pending={!turn.answer && searching && index === turns.length - 1}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <Composer
        textareaRef={textareaRef}
        value={input}
        onChange={setInput}
        onSubmit={() => askQuestion()}
        ready={analysisComplete}
        busy={searching}
        agentMode={agentMode}
        onAgentMode={setAgentMode}
      />

      {graphFile && owner && name && (
        <DependencyPanel owner={owner} repo={name} file={graphFile} onClose={() => setGraphFile(null)} />
      )}
    </AppShell>
  );
}

/* =========================================================
   RAIL
========================================================= */

function RailSection({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-5">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="h-label">{title}</h2>
        {meta && <span className="tnum truncate text-[12px] text-faint">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

// GitHub's social card for the repository (description, contributors, stars), shown as the
// rail's cover. Hidden if GitHub has none to serve (a private repo, or offline).
function RepoCover({ owner, name }: { owner: string; name: string }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  if (!owner || !name || state === "failed") return null;
  return (
    <div className="relative aspect-2/1 overflow-hidden rounded-md border border-line bg-surface-2">
      {state === "loading" && <div className="absolute inset-0 animate-pulse bg-surface-2" aria-hidden />}
      {/* GitHub renders and caches this card; next/image would only add a proxy hop. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`https://opengraph.githubassets.com/1/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`}
        alt={`GitHub card for ${owner}/${name}`}
        width={1200}
        height={600}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setState("ready")}
        onError={() => setState("failed")}
        className={`h-full w-full object-cover transition-opacity duration-300 ${state === "ready" ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}

function OwnerAvatar({ owner }: { owner: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-surface-2 text-[15px] font-semibold text-dim">
      {failed || !owner ? (
        (owner || "?").slice(0, 1).toUpperCase()
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`https://github.com/${encodeURIComponent(owner)}.png?size=80`}
          alt=""
          width={40}
          height={40}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
    </span>
  );
}

function Rail({
  repo,
  owner,
  name,
  repoLabel,
  indexState,
  wasCancelled,
  result,
  stage,
  percent,
  failed,
  files,
  filesLoading,
  onSelectFile,
}: {
  repo: string;
  owner: string;
  name: string;
  repoLabel: string;
  indexState: IndexState;
  wasCancelled: boolean;
  result: { files: number; chunks: number } | null;
  stage: string;
  percent: number;
  failed: boolean;
  files: string[];
  filesLoading: boolean;
  onSelectFile: (path: string) => void;
}) {
  const steps = STAGE_ORDER.map((key) => stageStatus(key, stage, failed)) as Parameters<typeof PipelineScene>[0]["steps"];
  const complete = stage === "completed";
  const running = STAGE_ORDER.find((key, i) => steps[i] === "running");

  return (
    <div className="flex flex-col">
      <section className="space-y-4 border-b border-line px-4 pb-5 pt-4">
        <RepoCover owner={owner} name={name} />

        <div className="flex items-center gap-3">
          <OwnerAvatar owner={owner} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] text-faint">{owner || "Repository"}</div>
            <h2 className="truncate font-display text-[16px] font-semibold leading-tight text-fg" title={repoLabel}>
              {name || repoLabel}
            </h2>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <StatusChip state={indexState} label={wasCancelled ? "Cancelled" : undefined} />
          {repo && (
            <a href={repo} target="_blank" rel="noreferrer" className="link-draw inline-flex items-center gap-1.5 text-[13px] text-dim hover:text-fg">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/github.svg" alt="" width={14} height={14} className="mark-ink h-3.5 w-3.5" />
              View on GitHub
              <ExternalLink size={12} aria-hidden />
            </a>
          )}
        </div>

        {result && (
          <dl className="grid grid-cols-2 gap-2">
            {[
              { label: "Files", value: result.files },
              { label: "Chunks", value: result.chunks },
            ].map((stat) => (
              <div key={stat.label} className="rounded-md border border-line bg-surface px-3.5 py-3">
                <dt className="text-[13px] text-faint">{stat.label}</dt>
                <dd className="tnum mt-1 font-display text-[26px] font-semibold leading-none text-fg">{stat.value.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <RailSection
        title="Pipeline"
        meta={failed ? "Stopped" : complete ? "All steps done" : running ? `${STAGES[running].name}, ${percent}%` : "Queued"}
      >
        <PipelineScene
          steps={steps}
          complete={complete}
          label={failed ? "Indexing pipeline, stopped" : complete ? "Indexing pipeline, complete" : `Indexing pipeline, ${running ? STAGES[running].name : "queued"}`}
        />
        <ol className="mt-4 space-y-2">
          {STAGE_ORDER.map((key) => {
            const status = stageStatus(key, stage, failed);
            return (
              <li key={key} className="flex items-center gap-2.5 text-[13px]">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    status === "complete" ? STAGES[key].fill : status === "running" ? `${STAGES[key].fill} animate-pulse` : status === "failed" ? "bg-err" : "border border-line-strong"
                  }`}
                  aria-hidden
                />
                <span className={status === "queued" ? "text-faint" : "text-dim"}>{STAGES[key].name}</span>
                <span className="ml-auto text-[12px] text-faint">
                  {status === "complete" ? "Done" : status === "running" ? "Working" : status === "failed" ? <span className="text-err">Failed</span> : ""}
                </span>
              </li>
            );
          })}
        </ol>
      </RailSection>

      {(files.length > 0 || filesLoading) && (
        <RailSection title="Files" meta={filesLoading ? undefined : `${files.length.toLocaleString()} indexed`}>
          {filesLoading ? (
            <div className="flex items-center gap-2 text-[13px] text-faint">
              <Loader2 size={13} className="animate-spin" aria-hidden />
              Loading files…
            </div>
          ) : (
            <FileTree paths={files} onSelect={onSelectFile} />
          )}
        </RailSection>
      )}
    </div>
  );
}

/* =========================================================
   INDEXING VIEW
   The spectrum (one colour per stage) is revealed as the job advances.
========================================================= */

function IndexingView({
  repoLabel,
  stage,
  percent,
  message,
  elapsed,
  error,
  wasCancelled,
  onRetry,
  onCancel,
  canCancel,
  cancelling,
  notices,
  logs,
}: {
  repoLabel: string;
  stage: string;
  percent: number;
  message: string;
  elapsed: string | null;
  error: string;
  wasCancelled: boolean;
  onRetry: () => void;
  onCancel: () => void;
  canCancel: boolean;
  cancelling: boolean;
  notices: ReactNode;
  logs: string[];
}) {
  const failed = Boolean(error);

  return (
    <motion.section {...enter}>
      {/* Title on the left, the live figure and the one action on the right. */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div className="min-w-0">
          <h1 className={TITLE}>{failed ? (wasCancelled ? "Indexing cancelled" : "Indexing stopped") : "Reading the repository"}</h1>
          <p className="mt-2 max-w-[72ch] text-[15px] leading-7 text-dim">
            {failed
              ? wasCancelled
                ? `${repoLabel} was not indexed. Start again when you are ready.`
                : error
              : `Downloading ${repoLabel}, splitting it into chunks and embedding them. You can ask questions as soon as it finishes.`}
          </p>
        </div>

        <div className="flex items-center gap-5">
          {!failed && (
            <div className="text-right">
              <div className="tnum font-display text-[28px] font-semibold leading-none text-fg">{percent}%</div>
              {elapsed && <div className="tnum mt-1 text-[12px] text-faint">{elapsed} elapsed</div>}
            </div>
          )}
          {failed ? (
            <button type="button" onClick={onRetry} className={button("primary", "sm")}>
              <RotateCcw size={14} aria-hidden />
              {wasCancelled ? "Index again" : "Try again"}
            </button>
          ) : (
            <button type="button" onClick={onCancel} disabled={!canCancel} className={button("ghost", "sm")}>
              {cancelling ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <X size={14} aria-hidden />}
              {cancelling ? "Cancelling…" : "Cancel indexing"}
            </button>
          )}
        </div>
      </header>

      {/* Spectrum track: five equal stage segments, coloured up to the current progress. */}
      <div className="mt-10 rounded-md border border-line bg-surface" aria-hidden={failed}>
        <div className="p-5 pb-0">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Indexing progress"
            className="relative h-2 overflow-hidden rounded-full bg-surface-2"
          >
            <motion.div
              className={`spectrum absolute inset-0 ${failed ? "opacity-40 grayscale" : ""}`}
              initial={{ clipPath: "inset(0 100% 0 0)" }}
              animate={{ clipPath: `inset(0 ${100 - Math.max(percent, failed ? 0 : 2)}% 0 0)` }}
              transition={{ duration: 0.6, ease: EASE }}
            />
          </div>
        </div>

        <ol className="hidden grid-cols-5 sm:grid">
          {STAGE_ORDER.map((key) => {
            const status = stageStatus(key, stage, failed);
            return (
              <li key={key} className="min-w-0 px-5 py-4">
                <div className={`flex items-center gap-1.5 text-[14px] font-medium ${status === "queued" ? "text-faint" : status === "failed" ? "text-err" : STAGES[key].ink}`}>
                  {status === "complete" && <Check size={14} className="shrink-0" aria-hidden />}
                  {status === "failed" && <AlertTriangle size={14} className="shrink-0" aria-hidden />}
                  {status === "running" && <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden />}
                  <span className="truncate">{STAGES[key].name}</span>
                </div>
                <div className="mt-0.5 truncate text-[12px] text-faint">
                  {status === "complete" ? "Done" : status === "running" ? "In progress" : status === "failed" ? "Failed here" : "Waiting"}
                </div>
              </li>
            );
          })}
        </ol>

        {!failed && (
          <div className="mt-4 border-t border-line px-5 py-3 text-[14px] text-fg sm:mt-0" aria-live="polite">
            {/* Phones show the current step here instead of the five columns. */}
            {STAGE_ORDER.includes(stage as Stage) && (
              <span className="mr-2 text-faint sm:hidden">
                {STAGES[stage as Stage].name}, step {STAGE_ORDER.indexOf(stage as Stage) + 1} of {STAGE_ORDER.length}:
              </span>
            )}
            {message}
          </div>
        )}
      </div>

      {notices}

      {logs.length > 0 && (
        <details className="group mt-10 border-t border-line pt-4">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] text-dim hover:text-fg [&::-webkit-details-marker]:hidden">
            <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden />
            Worker log ({logs.length} {logs.length === 1 ? "line" : "lines"})
          </summary>
          <pre className="code mt-3 max-h-64 overflow-auto rounded-md border border-line bg-surface p-3 text-[12px] leading-5 text-dim">
            {logs.map((line) => line.replace(/^\S+T(\d\d:\d\d:\d\d)\.\d+Z\s+/, "$1  ")).join("\n")}
          </pre>
        </details>
      )}
    </motion.section>
  );
}

/* =========================================================
   EMPTY STATE
========================================================= */

const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } },
};
const rise = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.34, ease: EASE } },
};

function EmptyState({
  name,
  result,
  onAsk,
}: {
  name: string;
  result: { files: number; chunks: number } | null;
  onAsk: (question: string) => void;
}) {
  const group = (title: string, hint: string, Icon: LucideIcon, questions: string[]) => (
    <motion.div variants={rise} className="rounded-lg border border-line bg-surface p-5 sm:p-6">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
          <Icon size={18} aria-hidden />
        </span>
        <div>
          <h2 className="h-label !text-fg">{title}</h2>
          <p className="mt-0.5 text-[13px] text-faint">{hint}</p>
        </div>
      </div>
      <ul className="mt-4 space-y-2">
        {questions.map((q) => (
          <li key={q}>
            <button
              type="button"
              onClick={() => onAsk(q)}
              className="group flex w-full items-center gap-3 rounded-md border border-line bg-bg px-4 py-3.5 text-left text-[15px] leading-6 text-dim transition-[transform,border-color,color] duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:text-fg active:translate-y-0 active:scale-[0.99]"
            >
              <span className="flex-1">{q}</span>
              <ArrowUpRight size={16} className="shrink-0 text-faint transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent-text" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </motion.div>
  );

  return (
    <motion.section variants={stagger} initial="hidden" animate="show">
      <motion.div variants={rise} className="relative overflow-hidden rounded-lg border border-line bg-surface p-6 sm:p-9">
        <motion.span
          aria-hidden
          className="absolute inset-x-0 top-0 h-0.5 origin-left bg-accent"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.9, ease: EASE, delay: 0.15 }}
        />
        <p className="inline-flex items-center gap-2 text-[13px] font-medium text-accent-text">
          <span className="relative flex h-2 w-2" aria-hidden>
            <span className="absolute inset-0 animate-ping rounded-full bg-accent opacity-60" />
            <span className="relative h-2 w-2 rounded-full bg-accent" />
          </span>
          Indexed and ready
        </p>
        <h1 className="h-page h-page--xl mt-4">
          Ask <span className="font-mono text-[0.86em] font-medium text-accent-text">{name}</span> anything
        </h1>
        <p className="mt-4 text-[16px] leading-7 text-dim">Every answer cites the files and lines it came from.</p>
        {result && (
          <dl className="mt-7 grid max-w-md grid-cols-2 gap-3">
            {[
              { label: "Files indexed", value: result.files },
              { label: "Code chunks", value: result.chunks },
            ].map((stat) => (
              <div key={stat.label} className="rounded-md border border-line bg-bg px-4 py-3.5">
                <dt className="text-[13px] text-faint">{stat.label}</dt>
                <dd className="tnum mt-1 font-display text-[30px] font-semibold leading-none text-fg">{stat.value.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        )}
      </motion.div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        {group("Quick answers", "Find a file or feature", Zap, STARTERS.quick)}
        {group("Deep dives", "Flows, architecture, diagrams", Network, STARTERS.deep)}
      </div>
    </motion.section>
  );
}

/* =========================================================
   TURN (a question and its answer)
========================================================= */

function Turn({ question, answer, pending }: { question: ChatMessage; answer?: ChatMessage; pending: boolean }) {
  const hits = answer?.hits ?? [];
  const files = new Set(hits.map((hit) => hit.path)).size;
  const agent = Boolean(answer?.steps && answer.steps.length > 0);
  const citeLabel = (n: number) => {
    const hit = hits[n - 1];
    return hit ? `${hit.path}:${hit.startLine}-${hit.endLine}` : null;
  };

  return (
    <motion.article
      id={`turn-${question.id}`}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease: EASE }}
      className="scroll-mt-6 [&+&]:mt-14"
    >
      <h2 className="h-page h-page--sm max-w-[90ch] text-pretty">
        {question.content}
      </h2>

      <div className="mt-5 overflow-hidden rounded-lg border border-line bg-surface">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface-2/50 px-5 py-3 text-[13px] text-faint sm:px-7">
          <span className="font-semibold text-fg">Answer</span>
          {answer && !answer.failed && (
            <>
              <span className="rounded-sm border border-line-strong px-1.5 py-px text-[12px] text-dim">{agent ? "Agent" : "Search"}</span>
              {hits.length > 0 && (
                <span>
                  Based on {hits.length} code excerpt{hits.length === 1 ? "" : "s"} from {files} file{files === 1 ? "" : "s"}
                </span>
              )}
            </>
          )}
        </div>

        <div className="min-w-0 p-5 sm:p-7">
          {pending && <Thinking />}

          {answer?.failed && (
            <div className="flex items-start gap-2.5 rounded-md border border-err/30 bg-err/[0.06] px-4 py-3 text-[14px] leading-6 text-fg">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-err" aria-hidden />
              <div>
                <div className="font-medium">This question could not be answered</div>
                <div className="text-dim">{answer.content}</div>
              </div>
            </div>
          )}

          {answer?.steps && answer.steps.length > 0 && <AgentSteps steps={answer.steps} />}

          {answer && !answer.failed && (
            <>
              <AnswerView content={answer.content} citeLabel={citeLabel} />
              {answer.llmError && (
                <p className="mt-5 text-[13px] text-warn">The written answer or its quality check is unavailable: {answer.llmError}</p>
              )}
            </>
          )}
        </div>
      </div>

      {answer && !answer.failed && answer.metrics && <QualityScorecard metrics={answer.metrics} />}
    </motion.article>
  );
}

function AgentSteps({ steps }: { steps: AgentStep[] }) {
  return (
    <details className="group mb-7 rounded-md border border-line bg-bg" open>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[14px] font-medium text-fg [&::-webkit-details-marker]:hidden">
        <ChevronRight size={15} className="text-faint transition-transform group-open:rotate-90" aria-hidden />
        Investigation
        <span className="font-normal text-faint">
          {steps.length} tool call{steps.length === 1 ? "" : "s"}
        </span>
      </summary>
      <ol className="relative mx-4 mb-4 border-l border-line-strong pl-5">
        {steps.map((step, index) => (
          <motion.li
            key={index}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.28, ease: EASE, delay: Math.min(index, 8) * 0.06 }}
            className="relative py-2 text-[14px] leading-6"
          >
            <span
              className={`absolute -left-[26px] top-[14px] h-2.5 w-2.5 rounded-full border-2 border-bg ${step.ok ? "bg-accent" : "bg-err"}`}
              aria-hidden
            />
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className={`rounded-sm bg-surface-2 px-2 py-0.5 font-mono text-[13px] ${step.ok ? "text-fg" : "text-err"}`}>{step.tool}</span>
              <span className="min-w-0 max-w-full truncate font-mono text-[13px] text-faint">{Object.values(step.args).join(", ")}</span>
              <span className="tnum ml-auto text-[12px] text-faint">{step.ms < 1000 ? `${Math.round(step.ms)} ms` : `${(step.ms / 1000).toFixed(1)} s`}</span>
            </div>
            <p className="mt-0.5 text-dim">{step.summary}</p>
          </motion.li>
        ))}
      </ol>
    </details>
  );
}

function Thinking() {
  return (
    <div aria-live="polite">
      <div className="flex items-center gap-2 text-[15px] text-dim">
        <Loader2 size={15} className="animate-spin text-accent-text" aria-hidden />
        Searching the code and writing an answer…
      </div>
      <div className="mt-5 space-y-3" aria-hidden>
        {[92, 84, 60].map((w) => (
          <div key={w} className="h-3.5 animate-pulse rounded-sm bg-surface-2" style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  );
}

/* =========================================================
   COMPOSER
========================================================= */

function Composer({
  textareaRef,
  value,
  onChange,
  onSubmit,
  ready,
  busy,
  agentMode,
  onAgentMode,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  ready: boolean;
  busy: boolean;
  agentMode: boolean;
  onAgentMode: (on: boolean) => void;
}) {
  const canSend = ready && !busy && value.trim().length > 0;
  return (
    <div className="shrink-0 border-t border-line bg-bg">
      <form
        className={`${PAGE_WIDTH} py-3`}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="flex items-end gap-2 rounded-md border border-line-strong bg-surface p-1.5 transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_1px_var(--accent)]">
          <label htmlFor="ask" className="sr-only">
            Ask a question about this repository
          </label>
          <textarea
            id="ask"
            ref={textareaRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                onSubmit();
              }
            }}
            disabled={!ready}
            placeholder={ready ? "Ask about a file, feature or flow" : "Questions open once indexing finishes"}
            rows={1}
            className="field-in-frame max-h-[200px] min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 text-[15px] leading-6 text-fg outline-none placeholder:truncate placeholder:text-faint disabled:cursor-not-allowed"
          />
          <button type="submit" disabled={!canSend} aria-label="Ask" className={button("primary", "sm", "w-9 px-0")}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <ArrowUp size={16} aria-hidden />}
          </button>
        </div>
        <div className="mt-1.5 flex items-center gap-3 px-1 text-[12px] text-faint">
          <label className="flex cursor-pointer items-center gap-1.5 text-dim">
            <input type="checkbox" checked={agentMode} onChange={(event) => onAgentMode(event.target.checked)} disabled={busy} />
            Agent mode
          </label>
          <span className="hidden sm:inline">
            {agentMode
              ? "Uses tools (search, read file, symbols, references, dependency graph). Slower, can follow a flow."
              : "Enter to ask, Shift + Enter for a new line"}
          </span>
        </div>
      </form>
    </div>
  );
}

/* =========================================================
   ANSWER QUALITY
========================================================= */

// Every metric comes from the LLM judge, so they are null (and hidden) when no LLM is configured
// or the judge request failed.
function QualityScorecard({ metrics }: { metrics: RetrievalMetrics }) {
  const rows = [
    { label: "Faithfulness", hint: "Claims backed by the code", value: metrics.faithfulness },
    { label: "Groundedness", hint: "Answer stays inside the excerpts", value: metrics.groundedness },
    { label: "Answer relevance", hint: "Addresses the question", value: metrics.answerRelevance },
    { label: "Context precision", hint: "Excerpts that were useful", value: metrics.contextPrecision },
    { label: "Context recall", hint: "Needed code that was found", value: metrics.contextRecall },
    { label: "Retrieval precision", hint: "Share of results that matter", value: metrics.precision },
    { label: "Retrieval recall", hint: "Share of relevant code found", value: metrics.recall },
    { label: "F1", hint: "Precision and recall combined", value: metrics.f1 },
    { label: "MRR", hint: "How high the first hit ranked", value: metrics.mrr },
  ].filter((m): m is { label: string; hint: string; value: number } => typeof m.value === "number");
  if (rows.length === 0) return null;

  const fill = (v: number) => (v >= 0.7 ? "bg-ok" : v >= 0.4 ? "bg-warn" : "bg-err");
  const ink = (v: number) => (v >= 0.7 ? "text-ok" : v >= 0.4 ? "text-warn" : "text-err");

  return (
    <motion.section
      aria-label="Answer quality"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.34, ease: EASE, delay: 0.1 }}
      className="mt-5 rounded-lg border border-line bg-surface p-5 sm:p-7"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="h-section min-w-[12rem] flex-1">Answer quality</h3>
        <p className="text-[13px] text-faint">Scored by a second model</p>
      </div>
      <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((m, index) => (
          <div key={m.label} className="rounded-md border border-line bg-bg px-4 py-4">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[14px] font-medium text-fg">{m.label}</dt>
              <dd className={`tnum font-display text-[26px] font-semibold leading-none ${ink(m.value)}`}>{Math.round(m.value * 100)}%</dd>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
              <motion.div
                className={`h-full rounded-full ${fill(m.value)}`}
                initial={{ width: 0 }}
                animate={{ width: `${Math.round(m.value * 100)}%` }}
                transition={{ duration: 0.7, ease: EASE, delay: 0.2 + index * 0.05 }}
              />
            </div>
            <p className="mt-2.5 text-[13px] leading-5 text-faint">{m.hint}</p>
          </div>
        ))}
      </dl>
    </motion.section>
  );
}

/* =========================================================
   HELPERS
========================================================= */

function stageStatus(key: Stage, stage: string, failed: boolean): StepStatus {
  const currentIndex = STAGE_ORDER.indexOf(stage as Stage);
  const index = STAGE_ORDER.indexOf(key);
  if (failed && currentIndex === index) return "failed";
  if (stage === "completed" || (currentIndex !== -1 && index < currentIndex)) return "complete";
  if (!failed && currentIndex === index) return "running";
  return "queued";
}

function groupTurns(messages: ChatMessage[]) {
  const turns: { question: ChatMessage; answer?: ChatMessage }[] = [];
  for (const message of messages) {
    if (message.role === "user") turns.push({ question: message });
    else if (turns.length > 0 && !turns[turns.length - 1]!.answer) turns[turns.length - 1]!.answer = message;
  }
  return turns;
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="mt-4 flex items-start gap-2.5 rounded-md border border-warn/30 bg-warn/[0.06] px-3.5 py-3 text-[13px] leading-6 text-dim">
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function parseOwnerRepo(url: string): { owner: string; name: string } {
  try {
    const segments = new URL(url).pathname.replace(/^\/+|\/+$/g, "").split("/");
    return { owner: segments[0] ?? "", name: (segments[1] ?? "").replace(/\.git$/, "") };
  } catch {
    return { owner: "", name: "" };
  }
}

/* =========================================================
   FILE TREE
========================================================= */

interface TreeNode {
  name: string;
  path: string;
  children: TreeNode[];
}

function buildTree(paths: string[]): TreeNode {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const p of paths) {
    let current = root;
    for (const part of p.split("/").filter(Boolean)) {
      let child = current.children.find((c) => c.name === part);
      if (!child) {
        child = { name: part, path: current.path ? `${current.path}/${part}` : part, children: [] };
        current.children.push(child);
      }
      current = child;
    }
  }
  const sort = (node: TreeNode) => {
    node.children.sort((a, b) => {
      const folder = (n: TreeNode) => (n.children.length > 0 ? 0 : 1);
      return folder(a) - folder(b) || a.name.localeCompare(b.name);
    });
    node.children.forEach(sort);
  };
  sort(root);
  return root;
}

// File-type icons (VS Code Icons, MIT) in public/icons/files, by extension or exact name.
const FILE_ICONS: Record<string, string> = {
  ts: "typescript-official", mts: "typescript-official", cts: "typescript-official", tsx: "reactts",
  js: "js-official", mjs: "js-official", cjs: "js-official", jsx: "reactjs",
  py: "python", md: "markdown", mdx: "markdown", json: "json", css: "css", scss: "scss", sass: "scss",
  html: "html", htm: "html", yml: "yaml", yaml: "yaml", go: "go", rs: "rust", java: "java", sql: "sql",
  sh: "shell", bash: "shell", zsh: "shell", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp",
  php: "php", rb: "ruby", svg: "svg", txt: "text",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", ico: "image",
  toml: "config", ini: "config", env: "config", lock: "config", xml: "config", conf: "config",
  dockerfile: "docker", ".gitignore": "git", ".gitattributes": "git",
};

function fileIcon(fileName: string) {
  const lower = fileName.toLowerCase();
  return FILE_ICONS[lower] ?? FILE_ICONS[lower.split(".").pop() ?? ""] ?? null;
}

function FileTreeNode({ node, depth, onSelect }: { node: TreeNode; depth: number; onSelect?: (path: string) => void }) {
  const pad = { paddingLeft: depth * 12 };
  if (node.children.length === 0) {
    const icon = fileIcon(node.name);
    return (
      <button
        type="button"
        onClick={() => onSelect?.(node.path)}
        className="flex w-full items-center gap-2 py-[3px] text-left text-[13px] text-dim hover:text-fg"
        style={pad}
        title={`${node.path} (show dependency graph)`}
      >
        {icon ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/icons/files/${icon}.svg`} alt="" width={14} height={14} loading="lazy" className="h-3.5 w-3.5 shrink-0 object-contain" />
        ) : (
          <FileCode2 size={14} className="shrink-0 text-faint" aria-hidden />
        )}
        <span className="truncate">{node.name}</span>
      </button>
    );
  }
  return (
    <details open={depth === 0} className="group/dir">
      <summary
        className="flex cursor-pointer list-none items-center gap-1.5 py-[3px] text-[13px] text-dim hover:text-fg [&::-webkit-details-marker]:hidden"
        style={pad}
      >
        <ChevronRight size={12} className="-ml-0.5 shrink-0 text-faint transition-transform group-open/dir:rotate-90" aria-hidden />
        <Folder size={13} className="shrink-0 text-accent-text" aria-hidden />
        <span className="truncate">{node.name}</span>
      </summary>
      {node.children.map((child) => (
        <FileTreeNode key={child.path} node={child} depth={depth + 1} onSelect={onSelect} />
      ))}
    </details>
  );
}

function FileTree({ paths, onSelect }: { paths: string[]; onSelect?: (path: string) => void }) {
  const tree = buildTree(paths);
  return (
    <div className="-mx-1 px-1">
      {tree.children.map((child) => (
        <FileTreeNode key={child.path} node={child} depth={0} onSelect={onSelect} />
      ))}
    </div>
  );
}
