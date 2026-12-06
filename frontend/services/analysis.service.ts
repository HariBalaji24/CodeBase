"use client";
import axios from "axios";
import { authHeaders } from "./auth.service";

export type AnalysisStage =
  | "downloading"
  | "parsing"
  | "chunking"
  | "embedding"
  | "saving";

export type AnalysisProgress = {
  stage: AnalysisStage;
  percent: number;
  message?: string;
  files?: number;
  chunks?: number;
};

export type AnalysisStatus = {
  jobId: string;
  state: "waiting" | "active" | "completed" | "failed" | "delayed" | string;
  progress?: AnalysisProgress | number | null;
  result?: { files: number; chunks: number } | null;
  error?: string | null;
  attemptsMade?: number;
  maxAttempts?: number;
  queuedAt?: number | null;
  startedAt?: number | null;
  finishedAt?: number | null;
  logs?: string[];
  // false while a job is waiting but no worker process is running to pick it up
  workerOnline?: boolean;
  cached?: boolean;
};

// Error carrying the backend's machine-readable code (e.g. REDIS_UNAVAILABLE).
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

const backendUrl = () => {
  const url = process.env.NEXT_PUBLIC_BACKEND_URL;
  return url;
};

const toError = (error: unknown) => {
  if (axios.isCancel(error)) return new ApiError("Stopped.", undefined, "ABORTED");
  if (axios.isAxiosError(error)) {
    if (!error.response) {
      const reason = error.code === "ECONNABORTED" ? "did not respond in time" : "could not be reached";
      return new ApiError(`The backend at ${backendUrl()} ${reason}. Is it running?`);
    }
    return new ApiError(
      error.response.data?.message ?? error.message,
      error.response.status,
      error.response.data?.code,
    );
  }
  return error instanceof Error ? error : new Error(String(error));
};

// Asks the backend to download the repo and queue it for parsing + embedding.
// Returns the existing job/index instead if the repo was already analysed,
// unless force is set.
export async function startAnalysis(repourl: string, force = false): Promise<AnalysisStatus> {
  try {
    const response = await axios.post(
      `${backendUrl()}/analyze`,
      { repourl, force },
      { timeout: 30_000, headers: await authHeaders() },
    );
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

export async function getAnalysisStatus(jobId: string): Promise<AnalysisStatus> {
  try {
    const response = await axios.get(`${backendUrl()}/analyze/${encodeURIComponent(jobId)}`, {
      timeout: 15_000,
      headers: await authHeaders(),
    });
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

// Cancels an analysis that has not finished. "removed": the job had not started and is gone.
// "stopping": a worker is running it and stops at its next step; the job then reports failed.
export async function cancelAnalysis(jobId: string): Promise<"removed" | "stopping"> {
  try {
    const response = await axios.delete(`${backendUrl()}/analyze/${encodeURIComponent(jobId)}`, {
      timeout: 15_000,
      headers: await authHeaders(),
    });
    return response.data.data.outcome;
  } catch (error) {
    throw toError(error);
  }
}

export type SearchHit = {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  score: number;
};

export type RetrievalMetrics = {
  // Every metric comes from the LLM judge (precision / MRR from its verdict on each
  // retrieved excerpt), so all are null when GROQ_API_KEY isn't configured on the
  // backend (llmAvailable is false) or the judge request failed.
  precision: number | null;
  recall: number | null;
  f1: number | null;
  mrr: number | null;
  contextPrecision: number | null;
  contextRecall: number | null;
  answerRelevance: number | null;
  faithfulness: number | null;
  groundedness: number | null;
  reasoning: string | null;
};

export type SearchResponse = {
  hits: SearchHit[];
  answer: string | null;
  metrics: RetrievalMetrics;
  llmAvailable: boolean;
  llmError: string | null;
};

// Semantic search over an already-indexed repo's chunks, plus a generated
// answer and evaluation metrics for that retrieval.
export async function searchRepository(
  owner: string,
  repo: string,
  query: string,
  // Omitted by default so the backend's adaptive topK (bigger for multi-step / cross-file
  // questions) decides — a fixed client-side default silently overrode that on every search.
  topK?: number,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  try {
    const response = await axios.post(
      `${backendUrl()}/analyze/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/search`,
      { query, ...(topK ? { topK } : {}) },
      { timeout: 60_000, headers: await authHeaders(), signal }, // the first search may load the embedding model
    );
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

export type IndexedRepo = {
  owner: string;
  repo: string;
  repourl: string;
  model: string;
  files: number;
  chunks: number;
  indexedAt: string | null;
  // Not returned by the backend yet; the dashboard shows them only when present.
  language?: string | null;
  framework?: string | null;
  lines?: number;
};

export type RepoStats = {
  files: number;
  chunks: number;
  linesCovered: number;
  languages: { name: string; files: number; chunks: number }[];
  topFiles: { path: string; chunks: number }[];
};

// Every repo that has been fully analysed and stored, newest first.
export async function listRepositories(): Promise<IndexedRepo[]> {
  try {
    const response = await axios.get(`${backendUrl()}/repositories`, {
      timeout: 30_000,
      headers: await authHeaders(),
    });
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

// Metrics (languages, biggest files, ...) computed from one repo's stored chunks.
export async function getRepositoryStats(owner: string, repo: string): Promise<RepoStats> {
  try {
    const response = await axios.get(
      `${backendUrl()}/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/stats`,
      { timeout: 60_000, headers: await authHeaders() },
    );
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

export async function listRepositoryChunks(
  owner: string,
  repo: string,
  limit = 100,
  offset = 0,
): Promise<{ total: number; chunks: { path: string; startLine: number; endLine: number; scope: string | null; chunkType: string | null; symbols: string[]; parentSymbol: string | null; language: string | null; content?: string }[] } | null> {
  try {
    const response = await axios.get(
      `${backendUrl()}/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/chunks`,
      {
        params: { limit, offset, content: "false" },
        timeout: 30_000,
        headers: await authHeaders(),
      },
    );
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

export type AgentStep = {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  excerpts: number[];
  ok: boolean;
  ms: number;
};

export type AgentResponse = {
  hits: SearchHit[];
  answer: string | null;
  llmError: string | null;
  steps: AgentStep[];
  stopReason: string;
  timingsMs: { investigation: number; answer: number; total: number };
};

// The tool-calling agent: investigates with searchCode / readFile / findSymbol / findReferences /
// getDependencies / getFileTree, then answers from what it found. Slower than a plain search.
export async function askAgent(owner: string, repo: string, query: string, signal?: AbortSignal): Promise<AgentResponse> {
  try {
    const response = await axios.post(
      `${backendUrl()}/analyze/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/agent`,
      { query },
      { timeout: 180_000, headers: await authHeaders(), signal },
    );
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

export type DependencyInfo = {
  file: string;
  imports: string[];
  importedBy: string[];
  external: string[];
  impacted: { file: string; distance: number; via: string }[];
  impactedTotal: number;
};

// Import graph of one file: what it imports, who imports it, and what a change would reach.
export async function getDependencies(owner: string, repo: string, path: string, maxImpacted?: number): Promise<DependencyInfo> {
  try {
    const response = await axios.post(
      `${backendUrl()}/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tools/getDependencies`,
      { path, maxImpacted },
      { timeout: 30_000, headers: await authHeaders() },
    );
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

export type GraphFile = { file: string; imports: number; importedBy: number };

// Every file in the import graph, most-imported first: the picker for the impact page.
export async function listGraphFiles(owner: string, repo: string): Promise<GraphFile[]> {
  try {
    const response = await axios.post(
      `${backendUrl()}/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tools/listGraphFiles`,
      {},
      { timeout: 60_000, headers: await authHeaders() },
    );
    return response.data.data.files;
  } catch (error) {
    throw toError(error);
  }
}

export type StoredChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  meta: {
    mode?: "search" | "agent";
    hits?: SearchHit[];
    steps?: AgentStep[];
    metrics?: RetrievalMetrics;
    llmError?: string | null;
  } | null;
};

const chatUrl = (owner: string, repo: string) =>
  `${backendUrl()}/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/chat`;

// The signed-in user's saved conversation for this repository, oldest first.
export async function getChatHistory(owner: string, repo: string): Promise<StoredChatMessage[]> {
  try {
    const response = await axios.get(chatUrl(owner, repo), { timeout: 30_000, headers: await authHeaders() });
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

export async function clearChatHistory(owner: string, repo: string): Promise<void> {
  try {
    await axios.delete(chatUrl(owner, repo), { timeout: 30_000, headers: await authHeaders() });
  } catch (error) {
    throw toError(error);
  }
}

export type FileContent = {
  path: string;
  content: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  source: "github" | "index";
  complete: boolean;
  truncated: boolean;
};

// A file (or a line range of it) at the indexed commit; rebuilt from chunks when GitHub is unreachable.
export async function readRepositoryFile(owner: string, repo: string, path: string, startLine?: number, endLine?: number): Promise<FileContent> {
  try {
    const response = await axios.post(
      `${backendUrl()}/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tools/readFile`,
      { path, startLine, endLine },
      { timeout: 30_000, headers: await authHeaders() },
    );
    return response.data.data;
  } catch (error) {
    throw toError(error);
  }
}

// Every indexed file path, read from the chunk list in pages (metadata only, no code).
// Stops at maxChunks so a huge repository cannot stall the sidebar.
export async function listRepositoryFiles(owner: string, repo: string, maxChunks = 6000): Promise<{ paths: string[]; partial: boolean }> {
  const seen = new Set<string>();
  const PAGE = 500;
  let total = Infinity;
  let offset = 0;
  while (offset < total && offset < maxChunks) {
    const page = await listRepositoryChunks(owner, repo, PAGE, offset);
    if (!page) break;
    total = page.total;
    page.chunks.forEach((chunk) => chunk.path && seen.add(chunk.path));
    if (page.chunks.length === 0) break;
    offset += page.chunks.length;
  }
  return { paths: [...seen].sort(), partial: offset < total };
}
