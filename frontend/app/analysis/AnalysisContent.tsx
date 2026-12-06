"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  ChevronRight,
  Command as CommandIcon,
  ExternalLink,
  FileText,
  GitFork,
  Info,
  Keyboard,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";

import { Mark } from "@/components/home/Logo";
import { UserMenu } from "@/components/auth/UserMenu";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { StatusChip, type IndexState } from "@/components/shell/StatusChip";
import { DependencyPanel } from "@/components/analysis/DependencyPanel";
import { EmptySearchIllustration } from "@/components/illustrations/Illustrations";
import { toast } from "@/components/ui/Toast";
import { CommandPalette, ShortcutsDialog, type Command } from "@/components/workspace/CommandPalette";
import { ChatComposer, chipLabel, type ContextChip } from "@/components/workspace/ChatComposer";
import { EmptyConversation, TurnView, groupTurns, type ChatMessage } from "@/components/workspace/Conversation";
import { FileExplorer } from "@/components/workspace/FileExplorer";
import { IndexingTimeline, STAGE_ORDER, STAGES, type Stage } from "@/components/workspace/IndexingTimeline";
import { RepositorySwitcher, useRepositories, workspaceHref } from "@/components/workspace/RepositorySwitcher";
import { Resizer, readWidth, type PanelSize } from "@/components/workspace/Resizer";
import { SourceInspector, type InspectorTarget } from "@/components/workspace/SourceInspector";
import { button, iconButton } from "@/lib/ui";

import {
  startAnalysis,
  getAnalysisStatus,
  cancelAnalysis,
  searchRepository,
  askAgent,
  getChatHistory,
  clearChatHistory,
  listRepositoryFiles,
  ApiError,
  type AnalysisStatus as AnalysisJobStatus,
} from "../../services/analysis.service";

/* =========================================================
   LAYOUT CONSTANTS
========================================================= */

const SIDEBAR: PanelSize = { min: 220, max: 400, initial: 264 };
const INSPECTOR: PanelSize = { min: 360, max: 760, initial: 480 };
const KEYS = { sidebar: "codebase.sidebarWidth", inspector: "codebase.inspectorWidth", sidebarOpen: "codebase.sidebarOpen", agent: "codebase.agentMode" };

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

function useMedia(query: string) {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

/* =========================================================
   PAGE
========================================================= */

export function AnalysisContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const repo =
    searchParams.get("repo") ??
    (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("repo") : null) ??
    "";
  const { owner, name } = parseOwnerRepo(repo);
  const repoLabel = owner && name ? `${owner}/${name}` : "Repository";

  const desktop = useMedia("(min-width: 1024px)");

  /* ---------- layout ---------- */
  const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === "undefined" || window.localStorage.getItem(KEYS.sidebarOpen) !== "0");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarW, setSidebarW] = useState(() => readWidth(KEYS.sidebar, SIDEBAR));
  const [inspectorW, setInspectorW] = useState(() => readWidth(KEYS.inspector, INSPECTOR));
  const [inspector, setInspector] = useState<InspectorTarget | null>(null);
  const [inspectorExpanded, setInspectorExpanded] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [graphFile, setGraphFile] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const persist = (key: string, value: number | string) => window.localStorage.setItem(key, String(value));
  const toggleSidebar = useCallback(() => {
    if (window.matchMedia("(min-width: 1024px)").matches)
      setSidebarOpen((open) => {
        persist(KEYS.sidebarOpen, open ? "0" : "1");
        return !open;
      });
    else setDrawerOpen((o) => !o);
  }, []);

  /* ---------- conversation ---------- */
  const [input, setInput] = useState("");
  const [chips, setChips] = useState<ContextChip[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searching, setSearching] = useState(false);
  const [agentMode, setAgentMode] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(KEYS.agent) === "1");
  const [historyError, setHistoryError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [activeTurn, setActiveTurn] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  /* ---------- indexing ---------- */
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const [analysisStage, setAnalysisStage] = useState<string>("queued");
  const [analysisError, setAnalysisError] = useState("");
  const [analysisResult, setAnalysisResult] = useState<{ files: number; chunks: number } | null>(null);
  const [jobState, setJobState] = useState("starting");
  const [progressMessage, setProgressMessage] = useState("Contacting the backend…");
  const [workerOnline, setWorkerOnline] = useState(true);
  const [jobLogs, setJobLogs] = useState<string[]>([]);
  const [queuedAt, setQueuedAt] = useState<number | null>(null);
  const [connectionError, setConnectionError] = useState("");
  const [runId, setRunId] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const pollingStopped = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  const [files, setFiles] = useState<{ paths: string[]; partial: boolean } | null>(null);
  const [filesError, setFilesError] = useState("");

  // POST /analyze queues a BullMQ job (download, parse, chunk, embed, save). GET /analyze/:jobId is polled.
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
        if (status.progress && typeof status.progress === "object") setAnalysisStage(status.progress.stage);
        return true;
      }
      const progress = status.progress;
      if (progress && typeof progress === "object") {
        setAnalysisProgress(progress.percent);
        setAnalysisStage(progress.stage);
        setProgressMessage(progress.message ?? STAGE_LABELS[progress.stage] ?? progress.stage);
      } else if (status.state === "delayed") {
        setProgressMessage(`Retrying after an error (attempt ${(status.attemptsMade ?? 0) + 1} of ${status.maxAttempts ?? 2})`);
      } else if (status.state === "waiting") {
        setProgressMessage("Waiting for a worker to pick up the job");
      } else {
        setProgressMessage("Starting analysis");
      }
      return false;
    };

    const poll = async (id: string, failures = 0) => {
      if (cancelled || pollingStopped.current) return;
      try {
        const status = await getAnalysisStatus(id);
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
      timer = setTimeout(() => poll(id, failures), failures ? Math.min(1500 * 2 ** failures, 10_000) : 1500);
    };

    (async () => {
      try {
        const status = await startAnalysis(repo);
        if (cancelled) return;
        if (!applyStatus(status)) poll(status.jobId);
      } catch (err) {
        if (cancelled) return;
        setAnalysisError(err instanceof Error ? err.message : "Unable to start repository analysis.");
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [repo, runId]);

  useEffect(() => {
    if (analysisComplete || analysisError) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [analysisComplete, analysisError]);

  // Every indexed file, for the explorer, the palette and @ references.
  useEffect(() => {
    if (!analysisComplete || !owner || !name) return;
    let cancelled = false;
    listRepositoryFiles(owner, name).then(
      (result) => !cancelled && setFiles(result),
      (err) => !cancelled && setFilesError(err instanceof Error ? err.message : "Could not list files."),
    );
    return () => {
      cancelled = true;
    };
  }, [analysisComplete, owner, name]);

  // Saved conversation for this repository.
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
        setMessages((current) => [...restored, ...current.filter((m) => m.id > (restored.at(-1)?.id ?? 0) && !restored.some((r) => r.id === m.id))]);
      },
      (err: Error) => !cancelled && setHistoryError(err.message),
    );
    return () => {
      cancelled = true;
    };
  }, [owner, name]);

  const turns = useMemo(() => groupTurns(messages), [messages]);

  // A new question scrolls to the top of its turn, so the answer reads from the start.
  const lastUserId = [...messages].reverse().find((m) => m.role === "user")?.id;
  useEffect(() => {
    if (!lastUserId) return;
    document.getElementById(`turn-${lastUserId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [lastUserId]);

  // The question in view, for the sidebar.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !turns.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActiveTurn(Number(top.target.id.replace("turn-", "")));
      },
      { root, rootMargin: "0px 0px -60% 0px" },
    );
    root.querySelectorAll("article[id^='turn-']").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [turns.length, analysisComplete]);

  const elapsed = queuedAt ? formatDuration(now - queuedAt) : null;
  const wasCancelled = analysisError === CANCELLED_MESSAGE;

  const cancel = async () => {
    if (!jobId || cancelling) return;
    setCancelling(true);
    setCancelError("");
    try {
      if ((await cancelAnalysis(jobId)) === "removed") {
        pollingStopped.current = true;
        setAnalysisError(CANCELLED_MESSAGE);
      }
    } catch (err) {
      setCancelling(false);
      if (err instanceof ApiError && err.code === "NOT_RUNNING") return;
      setCancelError(err instanceof Error ? err.message : "Could not cancel the analysis.");
    }
  };

  /* ---------- ask ---------- */
  const askQuestion = async (question?: string) => {
    const typed = (question ?? input).trim();
    if (!typed || searching || !analysisComplete || !owner || !name) return;
    const context = question ? [] : chips;
    const value = context.length ? `Regarding ${context.map((c) => `\`${chipLabel(c)}\``).join(", ")}: ${typed}` : typed;

    setMessages((prev) => [...prev, { id: Date.now(), role: "user", content: value }]);
    if (!question) {
      setInput("");
      setChips([]);
    }
    setSearching(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = agentMode
        ? await askAgent(owner, name, value, controller.signal)
        : { ...(await searchRepository(owner, name, value, undefined, controller.signal)), steps: undefined };
      setMessages((prev) => [
        ...prev,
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
      const stopped = err instanceof ApiError && err.code === "ABORTED";
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, role: "assistant", content: err instanceof Error ? err.message : "The question could not be answered.", failed: true, stopped },
      ]);
    } finally {
      abortRef.current = null;
      setSearching(false);
      textareaRef.current?.focus();
    }
  };

  const clearHistory = async () => {
    if (!owner || !name) return;
    try {
      await clearChatHistory(owner, name);
      setMessages([]);
      setHistoryError("");
      setInspector(null);
      toast("Conversation cleared");
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "The conversation could not be cleared.");
    } finally {
      setConfirmClear(false);
    }
  };

  /* ---------- inspector ---------- */
  const openCite = useCallback(
    (turnId: number, index: number) => {
      const turn = turns.find((t) => t.question.id === turnId);
      const hits = turn?.answer?.hits ?? [];
      if (!hits[index]) return;
      setInspector({ kind: "cite", hits, index, turn: turnId });
      setDrawerOpen(false);
    },
    [turns],
  );
  const openFile = useCallback((path: string) => {
    setInspector({ kind: "file", path });
    setDrawerOpen(false);
  }, []);
  const stepSource = useCallback((index: number) => {
    setInspector((cur) => (cur?.kind === "cite" && cur.hits[index] ? { ...cur, index } : cur));
  }, []);
  const attach = (path: string, range?: { start: number; end: number }) => {
    setChips((prev) => (prev.some((c) => c.path === path) ? prev : [...prev, { path, range }]));
    if (!desktop) setInspector(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.ctrlKey && e.key === "\\") {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (paletteOpen || shortcutsOpen || isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        textareaRef.current?.focus();
      } else if (e.key === "?") {
        setShortcutsOpen(true);
      } else if (e.key === "Escape" && inspector && !graphFile) {
        if (inspectorExpanded) setInspectorExpanded(false);
        else setInspector(null);
      } else if ((e.key === "[" || e.key === "]") && inspector?.kind === "cite") {
        stepSource(inspector.index + (e.key === "]" ? 1 : -1));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paletteOpen, shortcutsOpen, inspector, inspectorExpanded, graphFile, stepSource, toggleSidebar]);

  /* ---------- palette ---------- */
  const { repos } = useRepositories(paletteOpen);
  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [
      { id: "ask", group: "Actions", label: "Ask a question", hint: "/", icon: <MessageSquare size={14} />, run: () => textareaRef.current?.focus() },
      { id: "sidebar", group: "Actions", label: sidebarOpen ? "Hide sidebar" : "Show sidebar", hint: "Ctrl \\", icon: <PanelLeft size={14} />, run: toggleSidebar },
      ...(inspector ? [{ id: "close-insp", group: "Actions", label: "Close source inspector", hint: "Esc", icon: <PanelRight size={14} />, run: () => setInspector(null) }] : []),
      { id: "agent", group: "Actions", label: agentMode ? "Switch to search mode" : "Switch to agent mode", icon: <Search size={14} />, run: () => setAgentMode((a) => !a) },
      ...(owner && name ? [{ id: "impact", group: "Actions", label: "Open impact analysis", icon: <GitFork size={14} />, run: () => router.push(`/impact?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(name)}`) }] : []),
      ...(turns.length ? [{ id: "clear", group: "Actions", label: "Clear conversation", icon: <Trash2 size={14} />, run: () => { setSidebarOpen(true); setConfirmClear(true); } }] : []),
      { id: "keys", group: "Actions", label: "Keyboard shortcuts", hint: "?", icon: <Keyboard size={14} />, run: () => setShortcutsOpen(true) },
      ...turns.map((t) => ({
        id: `q-${t.question.id}`,
        group: "Questions",
        label: t.question.content,
        icon: <MessageSquare size={14} />,
        run: () => document.getElementById(`turn-${t.question.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
      })),
      ...(files?.paths ?? []).map((p) => ({ id: `f-${p}`, group: "Files", label: p.split("/").pop() ?? p, hint: p.split("/").slice(0, -1).join("/"), keywords: p, icon: <FileText size={14} />, run: () => openFile(p) })),
      ...(repos ?? [])
        .filter((r) => `${r.owner}/${r.repo}` !== repoLabel)
        .map((r) => ({ id: `r-${r.owner}/${r.repo}`, group: "Repositories", label: `${r.owner}/${r.repo}`, icon: <Mark size={14} />, run: () => router.push(workspaceHref(r.repourl)) })),
    ];
    return list;
  }, [sidebarOpen, toggleSidebar, inspector, agentMode, owner, name, router, turns, files, repos, repoLabel, openFile]);

  useEffect(() => {
    window.localStorage.setItem(KEYS.agent, agentMode ? "1" : "0");
  }, [agentMode]);

  const indexState: IndexState = analysisError ? "failed" : analysisComplete ? "ready" : jobState === "waiting" || jobState === "starting" ? "queued" : "indexing";
  const activeCite = inspector?.kind === "cite" ? inspector : null;
  const activePath = inspector?.kind === "file" ? inspector.path : activeCite ? activeCite.hits[activeCite.index]?.path : null;

  /* ---------- render ---------- */
  const sidebar = (
    <Sidebar
      ready={analysisComplete}
      repo={repo}
      owner={owner}
      name={name}
      result={analysisResult}
      indexState={indexState}
      stage={analysisStage}
      percent={analysisProgress}
      filter={filter}
      onFilter={setFilter}
      turns={turns.map((t) => ({ id: t.question.id, text: t.question.content, failed: Boolean(t.answer?.failed) }))}
      activeTurn={activeTurn}
      onJump={(id) => {
        setDrawerOpen(false);
        document.getElementById(`turn-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
      files={files}
      filesError={filesError}
      activePath={activePath ?? null}
      onOpenFile={openFile}
      onNewQuestion={() => {
        setDrawerOpen(false);
        textareaRef.current?.focus();
      }}
      onPalette={() => setPaletteOpen(true)}
      confirmClear={confirmClear}
      onConfirmClear={setConfirmClear}
      onClear={clearHistory}
      historyError={historyError}
      busy={searching}
    />
  );

  const inspectorEl = inspector && owner && name && (
    <SourceInspector
      key={inspector.kind === "file" ? `f:${inspector.path}` : `c:${inspector.turn}`}
      owner={owner}
      repo={name}
      repoUrl={repo}
      target={inspector}
      expanded={inspectorExpanded}
      onExpand={setInspectorExpanded}
      onNavigate={stepSource}
      onClose={() => {
        setInspector(null);
        setInspectorExpanded(false);
      }}
      onDependencies={setGraphFile}
      onAttach={attach}
      mobile={!desktop}
    />
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg">
      <a href="#conversation" className="sr-only rounded-sm bg-accent px-4 py-2 text-sm font-medium text-accent-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-[90]">
        Skip to conversation
      </a>

      {/* ---------- top bar ---------- */}
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line bg-sidebar px-2">
        <button type="button" onClick={toggleSidebar} aria-label="Toggle sidebar" title="Toggle sidebar  Ctrl \" aria-expanded={desktop ? sidebarOpen : drawerOpen} className={iconButton("", "sm")}>
          <PanelLeft size={16} aria-hidden />
        </button>
        <Link href="/dashboard" aria-label="All repositories" className="press grid h-8 w-8 place-items-center rounded-sm hover:bg-surface-2">
          <Mark size={18} />
        </Link>
        <span className="text-faint" aria-hidden>
          /
        </span>
        <RepositorySwitcher owner={owner || "owner"} name={name || "repository"} />
        <StatusChip state={indexState} label={wasCancelled ? "Cancelled" : indexState === "indexing" ? `Indexing ${analysisProgress}%` : undefined} className="ml-1 hidden md:inline-flex" />

        <div className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => setPaletteOpen(true)} className="press hidden h-8 items-center gap-2 rounded-sm border border-line bg-surface pl-2.5 pr-1.5 text-[12.5px] text-faint hover:border-line-strong hover:text-dim md:flex">
            <Search size={13} aria-hidden />
            <span className="w-28 text-left lg:w-40">Search…</span>
            <kbd className="kbd">⌘K</kbd>
          </button>
          <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search and commands" className={iconButton("md:hidden", "sm")}>
            <CommandIcon size={15} aria-hidden />
          </button>
          <button type="button" onClick={() => setShortcutsOpen(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts  ?" className={iconButton("max-md:hidden", "sm")}>
            <Keyboard size={15} aria-hidden />
          </button>
          <ThemeToggle className="!h-8 !w-8" />
          <UserMenu />
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* ---------- sidebar (desktop) ---------- */}
        {desktop && sidebarOpen && (
          <div className="panel-in-left relative shrink-0 border-r border-line bg-sidebar" style={{ width: sidebarW }}>
            <aside id="ws-sidebar" aria-label="Repository navigation" className="h-full">
              {sidebar}
            </aside>
            <Resizer edge="right" width={sidebarW} size={SIDEBAR} label="Resize sidebar" controls="ws-sidebar" onResize={setSidebarW} onCommit={(w) => { setSidebarW(w); persist(KEYS.sidebar, w); }} />
          </div>
        )}

        {/* ---------- conversation ---------- */}
        <main id="conversation" className="flex min-w-0 flex-1 flex-col">
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
            {!analysisComplete ? (
              <IndexingTimeline
                repoLabel={repoLabel}
                stage={analysisStage}
                percent={analysisProgress}
                message={progressMessage}
                elapsed={elapsed}
                error={analysisError}
                waiting={jobState === "waiting"}
                onRetry={() => setRunId((id) => id + 1)}
                onCancel={cancel}
                canCancel={Boolean(jobId) && !cancelling}
                cancelling={cancelling}
                logs={jobLogs}
                notices={
                  <>
                    {cancelError && <Notice>{cancelError}</Notice>}
                    {jobState === "waiting" && !workerOnline && (
                      <Notice>
                        No worker is running, so this job is waiting in the queue. Start the backend with <code className="code">npm run dev</code> (it runs the worker too), or run{" "}
                        <code className="code">npm run worker</code> if the API was started with RUN_WORKER=false.
                      </Notice>
                    )}
                    {connectionError && <Notice>{connectionError} Retrying…</Notice>}
                  </>
                }
              />
            ) : (
              <div className="mx-auto w-full max-w-[760px] px-5 pb-10 sm:px-8">
                {turns.length === 0 ? (
                  <EmptyConversation name={name || repoLabel} files={analysisResult?.files} chunks={analysisResult?.chunks} onAsk={(q) => askQuestion(q)} />
                ) : (
                  <div className="pt-6">
                    {turns.map((turn, i) => (
                      <TurnView
                        key={turn.question.id}
                        turn={turn}
                        pending={!turn.answer && searching && i === turns.length - 1}
                        last={i === turns.length - 1}
                        activeSource={activeCite?.turn === turn.question.id ? activeCite.index : null}
                        onCite={openCite}
                        onRetry={(q) => askQuestion(q)}
                        onAsk={(q) => askQuestion(q)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <ChatComposer
            textareaRef={textareaRef}
            value={input}
            onChange={setInput}
            onSubmit={() => askQuestion()}
            onStop={() => abortRef.current?.abort()}
            ready={analysisComplete}
            busy={searching}
            agentMode={agentMode}
            onAgentMode={setAgentMode}
            files={files?.paths ?? []}
            chips={chips}
            onRemoveChip={(p) => setChips((prev) => prev.filter((c) => c.path !== p))}
            repoLabel={name || repoLabel}
          />
        </main>

        {/* ---------- source inspector ---------- */}
        {inspectorEl && desktop && !inspectorExpanded && (
          <div className="panel-in-right relative shrink-0 border-l border-line" style={{ width: inspectorW }}>
            <Resizer edge="left" width={inspectorW} size={INSPECTOR} label="Resize source inspector" onResize={setInspectorW} onCommit={(w) => { setInspectorW(w); persist(KEYS.inspector, w); }} />
            {inspectorEl}
          </div>
        )}
        {inspectorEl && desktop && inspectorExpanded && (
          <div className="fade-in fixed inset-x-0 bottom-0 top-12 z-40 bg-bg" role="dialog" aria-modal="true" aria-label="Source, full screen">
            {inspectorEl}
          </div>
        )}
        {inspectorEl && !desktop && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <div className="fade-in absolute inset-0 bg-black/45 max-md:hidden" onClick={() => setInspector(null)} aria-hidden />
            <div role="dialog" aria-modal="true" aria-label="Source" className="panel-in-right relative h-full w-full md:w-[min(560px,92vw)] md:border-l md:border-line">
              {inspectorEl}
            </div>
          </div>
        )}
      </div>

      {/* ---------- drawer (tablet + phone) ---------- */}
      {!desktop && drawerOpen && (
        <Drawer onClose={() => setDrawerOpen(false)}>{sidebar}</Drawer>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {graphFile && owner && name && <DependencyPanel owner={owner} repo={name} file={graphFile} onClose={() => setGraphFile(null)} />}
    </div>
  );
}

/* =========================================================
   SIDEBAR
========================================================= */

function SideSection({ title, meta, children, defaultOpen = true, action }: { title: string; meta?: ReactNode; children: ReactNode; defaultOpen?: boolean; action?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-t border-line first:border-t-0">
      <div className="flex h-9 items-center gap-1 pl-2 pr-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1 rounded-sm py-1 text-left text-[11.5px] font-medium text-faint hover:text-dim">
          <ChevronRight size={12} className={`shrink-0 transition-transform duration-150 ${open ? "rotate-90" : ""}`} aria-hidden />
          <span className="truncate">{title}</span>
          {meta && <span className="tnum ml-1 truncate font-mono font-normal">{meta}</span>}
        </button>
        {action}
      </div>
      <div className="disclosure" data-open={open} inert={!open}>
        <div>
          <div className="px-1.5 pb-3">{children}</div>
        </div>
      </div>
    </section>
  );
}

function Sidebar({
  ready,
  repo,
  owner,
  name,
  result,
  indexState,
  stage,
  percent,
  filter,
  onFilter,
  turns,
  activeTurn,
  onJump,
  files,
  filesError,
  activePath,
  onOpenFile,
  onNewQuestion,
  onPalette,
  confirmClear,
  onConfirmClear,
  onClear,
  historyError,
  busy,
}: {
  ready: boolean;
  repo: string;
  owner: string;
  name: string;
  result: { files: number; chunks: number } | null;
  indexState: IndexState;
  stage: string;
  percent: number;
  filter: string;
  onFilter: (v: string) => void;
  turns: { id: number; text: string; failed: boolean }[];
  activeTurn: number | null;
  onJump: (id: number) => void;
  files: { paths: string[]; partial: boolean } | null;
  filesError: string;
  activePath: string | null;
  onOpenFile: (p: string) => void;
  onNewQuestion: () => void;
  onPalette: () => void;
  confirmClear: boolean;
  onConfirmClear: (v: boolean) => void;
  onClear: () => void;
  historyError: string;
  busy: boolean;
}) {
  const q = filter.trim().toLowerCase();
  const shownTurns = q ? turns.filter((t) => t.text.toLowerCase().includes(q)) : turns;
  const running = STAGE_ORDER.find((s) => s === stage) as Stage | undefined;

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 p-2">
        <button type="button" onClick={onNewQuestion} disabled={!ready} className={button("tonal", "sm", "w-full justify-start")}>
          <Plus size={14} aria-hidden /> New question
          <kbd className="kbd ml-auto">/</kbd>
        </button>
        <label className="flex h-8 items-center gap-2 rounded-sm border border-line bg-bg px-2.5 transition-colors focus-within:border-accent">
          <Search size={13} className="shrink-0 text-faint" aria-hidden />
          <span className="sr-only">Filter files and questions</span>
          <input value={filter} onChange={(e) => onFilter(e.target.value)} placeholder="Filter files, questions" className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-faint" />
          {filter ? (
            <button type="button" onClick={() => onFilter("")} aria-label="Clear filter" className="text-faint hover:text-fg">
              <X size={13} aria-hidden />
            </button>
          ) : (
            <button type="button" onClick={onPalette} className="kbd" aria-label="Open command palette">
              ⌘K
            </button>
          )}
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <SideSection title="Overview" defaultOpen={!ready || turns.length === 0}>
          <div className="space-y-2.5 px-1.5 pt-0.5">
            <div className="flex items-center justify-between">
              <StatusChip state={indexState} />
              {indexState === "indexing" && running && <span className="tnum font-mono text-[11.5px] text-faint">{STAGES[running].name} · {percent}%</span>}
            </div>
            {result && (
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-line bg-line">
                {[
                  ["files", result.files],
                  ["chunks", result.chunks],
                ].map(([k, v]) => (
                  <div key={k} className="bg-sidebar px-2.5 py-1.5">
                    <dd className="tnum font-mono text-[14px] text-fg">{Number(v).toLocaleString()}</dd>
                    <dt className="text-[11px] text-faint">{k}</dt>
                  </div>
                ))}
              </dl>
            )}
            <nav aria-label="Repository" className="-mx-1 grid">
              {repo && <SideLink href={repo} external icon={<ExternalLink size={13} />}>View on GitHub</SideLink>}
              {owner && name && <SideLink href={`/impact?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(name)}`} icon={<GitFork size={13} />}>Impact analysis</SideLink>}
              {repo && <SideLink href={`/details?repo=${encodeURIComponent(repo)}`} icon={<Info size={13} />}>Repository details</SideLink>}
            </nav>
          </div>
        </SideSection>

        <SideSection
          title="Conversation"
          meta={turns.length ? turns.length : undefined}
          action={
            turns.length > 0 && !confirmClear ? (
              <button type="button" onClick={() => onConfirmClear(true)} disabled={busy} aria-label="Clear conversation" title="Clear conversation" className={iconButton("!h-6 !w-6", "sm")}>
                <Trash2 size={12} aria-hidden />
              </button>
            ) : null
          }
        >
          {confirmClear && (
            <div role="alertdialog" aria-label="Clear conversation?" className="mx-1.5 mb-2 rounded-sm border border-line bg-bg p-2.5 text-[12.5px]">
              <p className="text-fg">Delete this repository&apos;s saved questions and answers?</p>
              <div className="mt-2 flex gap-1.5">
                <button type="button" autoFocus onClick={onClear} className={button("danger", "xs")}>
                  Delete
                </button>
                <button type="button" onClick={() => onConfirmClear(false)} className={button("ghost", "xs")}>
                  Keep
                </button>
              </div>
            </div>
          )}
          {historyError && <p className="px-1.5 pb-1 text-[12px] text-err">{historyError}</p>}
          {turns.length === 0 ? (
            <p className="px-1.5 text-[12.5px] leading-5 text-faint">{ready ? "No questions yet." : "Opens once indexing finishes."}</p>
          ) : shownTurns.length === 0 ? (
            <p className="px-1.5 text-[12.5px] text-faint">No question matches.</p>
          ) : (
            <ul>
              {shownTurns.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => onJump(t.id)}
                    aria-current={t.id === activeTurn ? "true" : undefined}
                    className={`flex w-full items-start gap-2 rounded-sm px-1.5 py-1.5 text-left text-[12.5px] leading-[18px] transition-colors duration-100 ${t.id === activeTurn ? "bg-surface-2 text-fg" : "text-dim hover:bg-surface hover:text-fg"}`}
                  >
                    <span className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${t.failed ? "bg-err" : t.id === activeTurn ? "bg-accent" : "bg-line-strong"}`} aria-hidden />
                    <span className="line-clamp-2">{t.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SideSection>

        <SideSection title="Files" meta={files ? `${files.paths.length.toLocaleString()}${files.partial ? "+" : ""}` : undefined}>
          {!ready ? (
            <p className="px-1.5 text-[12.5px] text-faint">Available once indexed.</p>
          ) : filesError ? (
            <p className="px-1.5 text-[12.5px] text-err">{filesError}</p>
          ) : !files ? (
            <div className="space-y-1.5 px-1.5" role="status" aria-label="Loading files">
              {[70, 52, 64, 40].map((w, i) => (
                <div key={i} className="h-3 animate-pulse rounded-xs bg-surface-2" style={{ width: `${w}%` }} />
              ))}
            </div>
          ) : q && !files.paths.some((p) => p.toLowerCase().includes(q)) ? (
            <div className="px-1.5 py-2">
              <EmptySearchIllustration className="w-24" />
              <p className="mt-2 text-[12.5px] text-dim">No file matches “{filter}”.</p>
              <p className="mt-1 text-[12px] leading-5 text-faint">Try part of a file name, or ask a question: search also matches code by meaning.</p>
            </div>
          ) : (
            <FileExplorer paths={files.paths} active={activePath} filter={filter} onOpen={onOpenFile} />
          )}
          {files?.partial && <p className="px-1.5 pt-1 text-[11.5px] text-faint">Large repository: the first files are listed. Use ⌘K to search.</p>}
        </SideSection>
      </div>
    </div>
  );
}

function SideLink({ href, children, icon, external = false }: { href: string; children: ReactNode; icon: ReactNode; external?: boolean }) {
  const cls = "flex h-7 items-center gap-2 rounded-sm px-2 text-[12.5px] text-dim hover:bg-surface hover:text-fg";
  return external ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>
      <span className="text-faint">{icon}</span>
      {children}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  ) : (
    <Link href={href} className={cls}>
      <span className="text-faint">{icon}</span>
      {children}
    </Link>
  );
}

function Drawer({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>("button, a, input")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50">
      <div className="fade-in absolute inset-0 bg-black/45" onClick={onClose} aria-hidden />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Repository navigation" className="panel-in-left absolute inset-y-0 left-0 flex w-[min(320px,86vw)] flex-col border-r border-line bg-sidebar">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-2">
          <span className="pl-1.5 text-[13px] font-medium text-fg">Navigation</span>
          <button type="button" onClick={onClose} aria-label="Close navigation" className={iconButton("", "sm")}>
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </div>
  );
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
