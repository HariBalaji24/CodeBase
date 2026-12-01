import { saveChatTurn, listChatMessages, clearChatMessages } from "../services/chat.service.ts";
import type { Request, Response } from "express";
import type { Job } from "bullmq";
import {
  CANCELLED_MESSAGE,
  QUEUE_PREFIX,
  REPO_QUEUE_NAME,
  clearCancel,
  ensureQueueReady,
  requestCancel,
  isWorkerOnline,
  repoJobId,
  repoQueue,
  type RepoJobData,
  type RepoJobResult,
} from "../services/queue.service.ts";
import { ServiceUnavailableError } from "../services/redis.service.ts";
import {
  collectionNameFor,
  ensureChromaReady,
  getIndexInfo,
  getRepoStats,
  indexVersionFor,
  listChunks,
  listIndexedRepos,
  type IndexInfo,
} from "../services/vectorstore.service.ts";
import { EMBEDDING_MODEL } from "../services/embedding.service.ts";
import { answerWithAgent } from "../services/agent.service.ts";
import { findCycles, getDependencies, listGraphFiles } from "../services/graph.service.ts";
import { ToolInputError, findReferences, findSymbol, getFileTree, readFile, searchCode } from "../services/tools.service.ts";
import { getLatestCommitSha } from "../services/github.service.ts";
import {
  evaluateRetrieval,
  printMetrics,
  type GroundTruthItem,
} from "../services/evaluation.service.ts";
import { answerRepositoryQuestion } from "../services/rag.service.ts";
import { isInProcessWorkerRunning } from "../workers/repo.worker.ts";
import { parseRepoUrl } from "./repository.controller.ts";

const IN_PROGRESS_STATES = new Set(["waiting", "active", "delayed", "prioritized", "waiting-children"]);

const sendError = (res: Response, error: unknown, fallback: string) => {
  if (error instanceof ServiceUnavailableError) {
    return res.status(503).json({ message: error.message, code: error.code });
  }
  console.error(error);
  return res.status(500).json({ message: fallback });
};

const workerOnline = async () =>
  isInProcessWorkerRunning() || (await isWorkerOnline().catch(() => false));

// Everything the frontend needs to show what a job is doing.
const describeJob = async (job: Job<RepoJobData, RepoJobResult>) => {
  const state = await job.getState();
  const { logs } = await repoQueue.getJobLogs(job.id!, -15, -1);
  return {
    jobId: job.id!,
    state,
    progress: job.progress,
    result: job.returnvalue ?? null,
    error: job.failedReason ?? null,
    attemptsMade: job.attemptsMade,
    maxAttempts: job.opts.attempts ?? 1,
    queuedAt: job.timestamp,
    startedAt: job.processedOn ?? null,
    finishedAt: job.finishedOn ?? null,
    logs,
    // Only relevant while the job still needs a worker to pick it up or finish it.
    workerOnline: IN_PROGRESS_STATES.has(state) ? await workerOnline() : true,
    cached: false,
  };
};

// Status for a repo whose index already exists in Chroma (no queue job needed).
const indexedStatus = (jobId: string, owner: string, repo: string, index: IndexInfo) => ({
  jobId,
  state: "completed",
  progress: { stage: "saving", percent: 100, message: "Already indexed", files: index.files, chunks: index.chunks },
  result: { files: index.files, chunks: index.chunks, collection: collectionNameFor(owner, repo) },
  error: null,
  attemptsMade: 0,
  maxAttempts: 0,
  queuedAt: null,
  startedAt: null,
  finishedAt: index.indexedAt ? Date.parse(index.indexedAt) : null,
  logs: [],
  workerOnline: true,
  cached: true,
});

// True when GitHub has a newer commit than the index. Indexes from before commits were
// recorded, and any GitHub error or slow answer, count as "no": the existing index is served.
const hasNewCommits = async (owner: string, repo: string, index: IndexInfo): Promise<boolean> => {
  if (!index.commitSha) return false;
  const latest = await getLatestCommitSha(owner, repo, 5_000).catch(() => null);
  return latest !== null && latest !== index.commitSha;
};

// POST /analyze  { repourl, force? } -> start (or reuse) indexing for a repo
// Chat history is a convenience: a failure to save it must never lose the answer just produced.
const remember = async (req: Request, owner: string, repo: string, question: string, answer: string | null, meta: Record<string, unknown>) => {
  if (!req.user) return;
  try {
    await saveChatTurn(req.user.id, owner, repo, question, answer ?? "", meta);
  } catch (error) {
    console.error("[chat] could not save the turn:", (error as Error).message);
  }
};

const startAnalysis = async (req: Request, res: Response) => {
  const { repourl, force } = req.body ?? {};

  if (typeof repourl !== "string" || !repourl.trim()) {
    return res.status(400).json({ message: "Please enter a GitHub repository URL." });
  }

  let parsed;
  try {
    parsed = parseRepoUrl(repourl.trim());
  } catch {
    parsed = null;
  }
  if (!parsed) {
    return res.status(400).json({ message: "That does not look like a GitHub repository URL." });
  }

  const { owner, repo } = parsed;
  const jobId = repoJobId(owner, repo);

  try {
    await ensureQueueReady();

    const existing = await repoQueue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      // Already running, or finished recently: report it rather than start over.
      if (IN_PROGRESS_STATES.has(state) || (state === "completed" && force !== true)) {
        return res.status(200).json({ message: "Analysis already exists", data: await describeJob(existing) });
      }
      await existing.remove(); // failed (or re-index forced): start a fresh job
    }

    // Check Chroma before queueing, rather than finding out after the whole download and embed.
    await ensureChromaReady();

    if (force !== true) {
      const index = await getIndexInfo(owner, repo);
      // An index built by an older chunker or another embedding model is rebuilt, and one
      // behind the repo's latest commit is updated (the worker re-indexes changed files only).
      if (index && index.indexVersion === indexVersionFor(EMBEDDING_MODEL) && !(await hasNewCommits(owner, repo, index))) {
        return res.status(200).json({ message: "Repository already indexed", data: indexedStatus(jobId, owner, repo, index) });
      }
    }

    await clearCancel(jobId); // a cancel request left from an earlier run must not stop this one
    const job = await repoQueue.add("index", { owner, repo, repourl: repourl.trim() }, { jobId });
    return res.status(202).json({ message: "Repository analysis queued", data: await describeJob(job) });
  } catch (error) {
    return sendError(res, error, "Could not start the analysis.");
  }
};

// GET /analyze/:jobId -> current state, progress, recent logs
const getAnalysisStatus = async (req: Request, res: Response) => {
  const jobId = req.params.jobId;
  if (typeof jobId !== "string" || !jobId) {
    return res.status(400).json({ message: "Missing job id." });
  }

  try {
    await ensureQueueReady();

    const job = await repoQueue.getJob(jobId);
    if (job) {
      return res.status(200).json({ message: "Job status", data: await describeJob(job) });
    }

    // Finished jobs are removed from the queue after an hour; the index itself stays.
    // Job ids are "<owner>__<repo>" and GitHub owners can't contain "_".
    const split = jobId.indexOf("__");
    if (split > 0) {
      const owner = jobId.slice(0, split);
      const repo = jobId.slice(split + 2);
      const index = await getIndexInfo(owner, repo).catch(() => null);
      if (index) {
        return res.status(200).json({ message: "Repository already indexed", data: indexedStatus(jobId, owner, repo, index) });
      }
    }

    return res.status(404).json({ message: "No analysis job found with that id.", code: "JOB_NOT_FOUND" });
  } catch (error) {
    return sendError(res, error, "Could not read the job status.");
  }
};

// DELETE /analyze/:jobId -> cancel an analysis that has not finished.
// A job no worker has started is removed at once ("removed"). A running one is flagged and
// the worker stops at its next step ("stopping"); the job then shows as failed.
const cancelAnalysis = async (req: Request, res: Response) => {
  const jobId = req.params.jobId;
  if (typeof jobId !== "string" || !jobId) {
    return res.status(400).json({ message: "Missing job id." });
  }

  try {
    await ensureQueueReady();

    const job = await repoQueue.getJob(jobId);
    const state = job ? await job.getState() : null;
    if (!job || !state || !IN_PROGRESS_STATES.has(state)) {
      return res.status(409).json({ message: "This analysis is not running, so there is nothing to cancel.", code: "NOT_RUNNING" });
    }

    if (state !== "active") {
      // remove() throws if a worker picked the job up in the meantime; then flag it instead.
      const removed = await job.remove().then(
        () => true,
        () => false,
      );
      if (removed) return res.status(200).json({ message: CANCELLED_MESSAGE, data: { jobId, outcome: "removed" } });
    }

    await requestCancel(jobId);
    return res.status(202).json({ message: "Cancelling the analysis.", data: { jobId, outcome: "stopping" } });
  } catch (error) {
    return sendError(res, error, "Could not cancel the analysis.");
  }
};

// POST /analyze/:owner/:repo/search  { query, topK? } -> similarity search over the repo's chunks
const searchRepository = async (req: Request, res: Response) => {
  const { owner, repo } = req.params;
  const { query, topK } = req.body ?? {};

  if (typeof owner !== "string" || typeof repo !== "string") {
    return res.status(400).json({ message: "Missing owner/repo." });
  }
  if (typeof query !== "string" || !query.trim()) {
    return res.status(400).json({ message: "Please provide a search query." });
  }

  try {
    await ensureChromaReady();
    if (!(await getIndexInfo(owner, repo))) {
      return res.status(404).json({ message: `"${owner}/${repo}" has not been indexed yet. Run analysis first.` });
    }

    // Without an explicit topK, retrieval picks one (more for multi-step questions).
    const topKValue = Number(topK) > 0 ? Math.min(Math.round(Number(topK)), 20) : undefined;
    const data = await answerRepositoryQuestion({
      owner,
      repo,
      query: query.trim(),
      topK: topKValue,
    });

    await remember(req, owner, repo, query.trim(), data.answer, { mode: "search", hits: data.hits, metrics: data.metrics, llmError: data.llmError });
    return res.status(200).json({ message: "Search results", data });
  } catch (error) {
    return sendError(res, error, "Could not search the repository index.");
  }
};

// POST /analyze/:owner/:repo/agent -> the model picks tools (search, read, symbols, references,
// file tree) turn by turn, then answers from what they returned. Body: { query }.
const askAgent = async (req: Request, res: Response) => {
  const { owner, repo } = req.params;
  const { query } = req.body ?? {};
  if (typeof owner !== "string" || typeof repo !== "string") {
    return res.status(400).json({ message: "Missing owner/repo." });
  }
  if (typeof query !== "string" || !query.trim()) {
    return res.status(400).json({ message: "Please provide a question." });
  }

  try {
    await ensureChromaReady();
    if (!(await getIndexInfo(owner, repo))) {
      return res.status(404).json({ message: `"${owner}/${repo}" has not been indexed yet. Run analysis first.` });
    }
    const data = await answerWithAgent({ owner, repo, query: query.trim() });
    await remember(req, owner, repo, query.trim(), data.answer, { mode: "agent", hits: data.hits, steps: data.steps, llmError: data.llmError });
    return res.status(200).json({ message: "Agent answer", data });
  } catch (error) {
    return sendError(res, error, "The agent could not answer the question.");
  }
};

// POST /repositories/:owner/:repo/tools/:tool -> runs one agent tool directly.
//   searchCode { query, topK? }   readFile { path, startLine?, endLine? }
//   findSymbol { symbolName }     findReferences { symbolName }     getFileTree { path? }
const runRepositoryTool = async (req: Request, res: Response) => {
  const { owner, repo, tool } = req.params;
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof owner !== "string" || typeof repo !== "string" || typeof tool !== "string") {
    return res.status(400).json({ message: "Missing owner/repo/tool." });
  }
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const line = (value: unknown) => (Number(value) > 0 ? Number(value) : undefined);

  try {
    await ensureChromaReady();
    let data: unknown;
    switch (tool) {
      case "searchCode":
        data = await searchCode(owner, repo, text(body.query), Number(body.topK) > 0 ? Number(body.topK) : undefined);
        break;
      case "readFile":
        data = await readFile(owner, repo, text(body.path), { startLine: line(body.startLine), endLine: line(body.endLine) });
        break;
      case "findSymbol":
        data = await findSymbol(owner, repo, text(body.symbolName));
        break;
      case "findReferences":
        data = await findReferences(owner, repo, text(body.symbolName));
        break;
      case "getFileTree":
        data = await getFileTree(owner, repo, { path: text(body.path) });
        break;
      case "getDependencies":
        data = await getDependencies(owner, repo, text(body.path), {
          maxImpacted: Math.min(Math.max(Number(body.maxImpacted) || 40, 1), 300),
        });
        break;
      case "listGraphFiles":
        data = { files: await listGraphFiles(owner, repo) };
        break;
      case "findCycles":
        data = { cycles: await findCycles(owner, repo) };
        break;
      default:
        return res.status(404).json({
          message: `Unknown tool "${tool}". Available: searchCode, readFile, findSymbol, findReferences, getFileTree, getDependencies, listGraphFiles, findCycles.`,
        });
    }
    return res.status(200).json({ message: tool, data });
  } catch (error) {
    if (error instanceof ToolInputError) return res.status(400).json({ message: error.message });
    return sendError(res, error, `The ${tool} tool failed.`);
  }
};

// GET /repositories/:owner/:repo/chat -> this user's saved conversation for the repository
const getChatHistory = async (req: Request, res: Response) => {
  const { owner, repo } = req.params;
  if (typeof owner !== "string" || typeof repo !== "string" || !req.user) {
    return res.status(400).json({ message: "Missing owner/repo." });
  }
  try {
    const messages = await listChatMessages(req.user.id, owner, repo, Number(req.query.limit) || undefined);
    return res.status(200).json({ message: "Chat history", data: messages });
  } catch (error) {
    return sendError(res, error, "Could not load the chat history.");
  }
};

// DELETE /repositories/:owner/:repo/chat -> clears this user's saved conversation
const clearChatHistory = async (req: Request, res: Response) => {
  const { owner, repo } = req.params;
  if (typeof owner !== "string" || typeof repo !== "string" || !req.user) {
    return res.status(400).json({ message: "Missing owner/repo." });
  }
  try {
    const deleted = await clearChatMessages(req.user.id, owner, repo);
    return res.status(200).json({ message: "Chat history cleared", data: { deleted } });
  } catch (error) {
    return sendError(res, error, "Could not clear the chat history.");
  }
};

// GET /repositories/:owner/:repo/chunks -> paginated chunks with metadata
const listRepositoryChunks = async (req: Request, res: Response) => {
  const { owner, repo } = req.params;
  if (typeof owner !== "string" || typeof repo !== "string") {
    return res.status(400).json({ message: "Missing owner/repo." });
  }

  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const includeContent = req.query.content !== "false";

  try {
    await ensureChromaReady();
    if (!(await getIndexInfo(owner, repo))) {
      return res.status(404).json({ message: `"${owner}/${repo}" has not been indexed yet.` });
    }

    const result = await listChunks(owner, repo, limit, offset);
    if (!result) {
      return res.status(404).json({ message: `"${owner}/${repo}" has not been indexed yet.` });
    }

    const chunks = includeContent
      ? result.chunks
      : result.chunks.map(({ content: _content, ...rest }) => rest);

    return res.status(200).json({
      message: "Repository chunks",
      data: {
        collection: collectionNameFor(owner, repo),
        total: result.total,
        limit,
        offset,
        count: chunks.length,
        chunks,
      },
    });
  } catch (error) {
    return sendError(res, error, "Could not read the repository chunks.");
  }
};

// GET /repositories -> every repo that has been fully indexed
const listRepositories = async (_req: Request, res: Response) => {
  try {
    await ensureChromaReady();
    return res.status(200).json({ message: "Indexed repositories", data: await listIndexedRepos() });
  } catch (error) {
    return sendError(res, error, "Could not list the indexed repositories.");
  }
};

// GET /repositories/:owner/:repo/stats -> metrics computed from the repo's stored chunks
const getRepositoryStats = async (req: Request, res: Response) => {
  const { owner, repo } = req.params;
  if (typeof owner !== "string" || typeof repo !== "string") {
    return res.status(400).json({ message: "Missing owner/repo." });
  }

  try {
    await ensureChromaReady();
    const stats = await getRepoStats(owner, repo);
    if (!stats) {
      return res.status(404).json({ message: `"${owner}/${repo}" has not been indexed yet.` });
    }
    return res.status(200).json({ message: "Repository stats", data: stats });
  } catch (error) {
    return sendError(res, error, "Could not compute the repository stats.");
  }
};

// POST /evaluate/:owner/:repo/retrieval  { groundTruth: [{ query, relevantPaths }], kValues? } -> retrieval metrics
//
// BUG FIXED: this handler used to be declared as `const evaluateRetrieval`,
// the same name as the imported service function above. That shadowed the
// import for the entire module, so the call below resolved to itself instead
// of the real evaluateRetrieval() - infinite recursion on every request,
// which would have stack-overflowed the process the first time this endpoint
// was hit. Renamed the handler; the imported service function is now reachable.
const evaluateRetrievalHandler = async (req: Request, res: Response) => {
  const { owner, repo } = req.params;
  const { groundTruth, kValues, mode } = req.body ?? {};

  if (typeof owner !== "string" || typeof repo !== "string") {
    return res.status(400).json({ message: "Missing owner/repo." });
  }
  if (!Array.isArray(groundTruth) || groundTruth.length === 0) {
    return res.status(400).json({ message: "groundTruth array is required with at least one query." });
  }

  for (const item of groundTruth) {
    if (typeof item.query !== "string" || !item.query.trim()) {
      return res.status(400).json({ message: "Each groundTruth item must have a non-empty query string." });
    }
    const hasTargets =
      (Array.isArray(item.relevant) && item.relevant.length > 0) ||
      (Array.isArray(item.relevantPaths) && item.relevantPaths.length > 0) ||
      (Array.isArray(item.relevantChunkIds) && item.relevantChunkIds.length > 0);
    if (!hasTargets) {
      return res
        .status(400)
        .json({ message: "Each groundTruth item needs relevant ([{ path, anchor? }]), relevantPaths or relevantChunkIds." });
    }
  }

  try {
    await ensureChromaReady();
    if (!(await getIndexInfo(owner, repo))) {
      return res.status(404).json({ message: `"${owner}/${repo}" has not been indexed yet.` });
    }

    const metrics = await evaluateRetrieval(
      owner,
      repo,
      groundTruth as GroundTruthItem[],
      Array.isArray(kValues) ? kValues : undefined,
      mode === "vector" || mode === "keyword" ? mode : "hybrid",
    );
    return res.status(200).json({
      message: "Evaluation complete",
      data: metrics,
      summary: printMetrics(metrics),
    });
  } catch (error) {
    return sendError(res, error, "Could not run retrieval evaluation.");
  }
};

// GET /health -> is everything the analysis pipeline needs actually up?
const health = async (_req: Request, res: Response) => {
  const [redis, chroma] = await Promise.all([
    ensureQueueReady(3000).then(
      () => "ok",
      (error: Error) => error.message,
    ),
    ensureChromaReady(5000).then(
      () => "ok",
      (error: Error) => error.message,
    ),
  ]);
  const worker = redis === "ok" ? await workerOnline() : isInProcessWorkerRunning();
  const jobs =
    redis === "ok"
      ? await repoQueue.getJobCounts("waiting", "active", "delayed", "completed", "failed").catch(() => null)
      : null;

  const ok = redis === "ok" && chroma === "ok" && worker;
  return res.status(ok ? 200 : 503).json({
    status: ok ? "ok" : "degraded",
    redis,
    chroma,
    worker: worker
      ? "online"
      : "offline - queued jobs will wait. Start the API without RUN_WORKER=false, or run `npm run worker`.",
    queue: `${QUEUE_PREFIX}:${REPO_QUEUE_NAME}`,
    jobs,
  });
};

export default { getChatHistory, clearChatHistory, startAnalysis, getAnalysisStatus, cancelAnalysis, searchRepository, askAgent, runRepositoryTool, listRepositories, getRepositoryStats, listRepositoryChunks, health, evaluateRetrieval: evaluateRetrievalHandler };
