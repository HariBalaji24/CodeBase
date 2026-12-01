import os from "node:os";
import { UnrecoverableError, Worker, type Job } from "bullmq";
import {
  CANCELLED_MESSAGE,
  QUEUE_PREFIX,
  REPO_QUEUE_NAME,
  WORKER_HEARTBEAT,
  clearCancel,
  isCancelRequested,
  type RepoJobData,
  type RepoJobProgress,
  type RepoJobResult,
  type RepoJobStage,
} from "../services/queue.service.ts";
import { createWorkerConnection, throttledErrorLogger } from "../services/redis.service.ts";
import { RepoTooLargeError, downloadRepoZip, extractTextFiles, type RepoFile } from "../services/unzip.service.ts";
import { fetchRepoFiles, getRepoSnapshot, type SnapshotFile } from "../services/github.service.ts";
import { chunkFilesStructureAware } from "../services/chunk.service.ts";
import { EMBEDDING_MODEL, embedDocuments, warmUpEmbeddings } from "../services/embedding.service.ts";
import { getIndexedFiles, saveIndex, updateIndex } from "../services/vectorstore.service.ts";

// Where each stage starts on the single 0-100 progress bar.
const STAGE_START: Record<RepoJobStage, number> = {
  downloading: 0,
  parsing: 10,
  chunking: 15,
  embedding: 20,
  saving: 95,
};

// Up to this many files are fetched one by one; more than that, one zip download is faster.
const FETCH_FILES_MAX = Number(process.env.FETCH_FILES_MAX) || 100;
// When the zip is over the size cap, files are fetched one by one up to this many.
const FALLBACK_FETCH_MAX = Number(process.env.FALLBACK_FETCH_MAX) || 3000;

const shortSha = (sha: string) => sha.slice(0, 7);

type Report = (progress: RepoJobProgress, force?: boolean) => Promise<void>;
type Log = (message: string) => Promise<unknown>;

// Exported for scripts that index a repo without the queue (eval/reindex.ts).
export const processRepo = async (job: Job<RepoJobData, RepoJobResult>): Promise<RepoJobResult> => {
  const { owner, repo, repourl } = job.data;
  let lastReportAt = 0;

  // Progress updates are Redis writes; during embedding they are capped at one
  // a second so a hosted Redis with a command quota isn't flooded.
  // Every progress report is also where a cancel request is noticed (checked at most once
  // a second). UnrecoverableError fails the job without a retry.
  let lastCancelCheckAt = 0;
  const report: Report = async (progress, force = true) => {
    const now = Date.now();
    if (job.id && now - lastCancelCheckAt >= 1000) {
      lastCancelCheckAt = now;
      if (await isCancelRequested(job.id)) {
        await clearCancel(job.id).catch(() => {});
        await log("Cancelled by the user");
        throw new UnrecoverableError(CANCELLED_MESSAGE);
      }
    }
    if (!force && now - lastReportAt < 1000) return;
    lastReportAt = now;
    await job.updateProgress(progress);
  };
  const log: Log = (message) => {
    console.log(`[worker] ${job.id}: ${message}`);
    return job.log(`${new Date().toISOString()}  ${message}`);
  };

  await log(`Started (attempt ${job.attemptsMade + 1})`);

  // 1. What is in the repo now: the latest commit and every indexable file's blob SHA.
  await report({ stage: "downloading", percent: STAGE_START.downloading, message: `Reading the file list of ${owner}/${repo}` });
  const snapshot = await getRepoSnapshot(owner, repo);
  const shas = new Map(snapshot.files.map((file) => [file.path, file.sha]));
  await log(
    `Commit ${shortSha(snapshot.commitSha)}: ${snapshot.files.length} indexable files` +
      (snapshot.truncated ? " (GitHub truncated the file list, so the index is rebuilt from the zip)" : ""),
  );

  // 2. What the existing index already holds. A truncated listing can't tell removed files
  //    apart from unlisted ones, so it always rebuilds.
  const previous = snapshot.truncated ? null : await getIndexedFiles(owner, repo, EMBEDDING_MODEL);
  let wanted: SnapshotFile[] = snapshot.files;
  let staleIds: string[] = [];
  if (previous) {
    wanted = snapshot.files.filter((file) => previous.files.get(file.path)?.sha !== file.sha);
    const stale = [...previous.files].filter(([filePath, { sha }]) => shas.get(filePath) !== sha);
    staleIds = stale.flatMap(([, { ids }]) => ids);
    const removed = stale.filter(([filePath]) => !shas.has(filePath)).length;
    await log(
      `Updating the index from ${previous.commitSha ? shortSha(previous.commitSha) : "an earlier commit"}: ` +
        `${wanted.length} new or changed, ${removed} removed, ${snapshot.files.length - wanted.length} unchanged files`,
    );
  }

  // 3. The contents of the files to (re)index.
  const files = await loadFiles(owner, repo, snapshot.commitSha, wanted, snapshot.truncated, log, report);
  if (!previous && files.length === 0) {
    throw new UnrecoverableError("No source files found in this repository (only binaries, dependencies or files over 200 KB).");
  }

  // 4. Chunk and embed only those files.
  await report({ stage: "chunking", percent: STAGE_START.chunking, message: "Parsing AST and extracting semantic chunks", files: files.length });
  const structureChunks = await chunkFilesStructureAware(files, undefined, (done, total) =>
    report(
      {
        stage: "chunking",
        percent: STAGE_START.chunking + Math.floor((done / total) * (STAGE_START.embedding - STAGE_START.chunking)),
        message: `Chunked ${done} of ${total} files`,
        files: total,
      },
      done === total,
    ),
  );
  const chunkedFiles = new Set(structureChunks.map((chunk) => chunk.path)).size;
  await log(`Split ${chunkedFiles} files into ${structureChunks.length} chunks`);

  await report({
    stage: "embedding",
    percent: STAGE_START.embedding,
    message: structureChunks.length > 0 ? "Loading embedding model" : "Nothing new to embed",
    files: files.length,
    chunks: structureChunks.length,
  });
  // Each chunk is embedded with its context header (path, kind, symbols, signature).
  const embeddings = await embedDocuments(structureChunks.map((chunk) => chunk.embeddingText), {
    onBatch: (done, total) =>
      report(
        {
          stage: "embedding",
          percent: STAGE_START.embedding + Math.floor((done / total) * (STAGE_START.saving - STAGE_START.embedding)),
          message: `Embedded ${done} of ${total} chunks`,
          files: files.length,
          chunks: total,
        },
        done === total,
      ),
  });
  await log(`Embedded ${embeddings.length} chunks`);

  // 5. Write: in place when updating, otherwise into a fresh collection.
  await report({
    stage: "saving",
    percent: STAGE_START.saving,
    message: "Saving embeddings to Chroma",
    files: files.length,
    chunks: structureChunks.length,
  });
  const index = {
    owner,
    repo,
    repourl,
    model: EMBEDDING_MODEL,
    files: snapshot.truncated ? files.length : snapshot.files.length,
    chunks: structureChunks.map((chunk, i) => ({ ...chunk, embedding: embeddings[i] ?? [] })),
    commitSha: snapshot.commitSha,
    fileShas: shas,
  };
  const { collection, chunks } = previous
    ? await updateIndex(index, staleIds)
    : { collection: await saveIndex(index), chunks: index.chunks.length };
  await log(
    previous
      ? `Updated Chroma collection "${collection}": wrote ${index.chunks.length} chunks, ${chunks} in total`
      : `Saved ${chunks} chunks to Chroma collection "${collection}"`,
  );
  await report({
    stage: "saving",
    percent: 100,
    message: `Indexed ${chunks} chunks from ${index.files} files`,
    files: index.files,
    chunks,
  });

  return { files: index.files, chunks, collection };
};

// Few files: fetch them one by one. Many: one zip download, falling back to fetching them
// one by one when the zip is over the size cap. `wholeZip` takes every indexable file in
// the zip instead of only `wanted` (used when GitHub's file list was incomplete).
const loadFiles = async (
  owner: string,
  repo: string,
  commitSha: string,
  wanted: SnapshotFile[],
  wholeZip: boolean,
  log: Log,
  report: Report,
): Promise<RepoFile[]> => {
  const fetchEach = async () => {
    const files = await fetchRepoFiles(owner, repo, commitSha, wanted, (done, total) =>
      report(
        {
          stage: "downloading",
          percent: STAGE_START.downloading + Math.floor((done / total) * (STAGE_START.chunking - STAGE_START.downloading)),
          message: `Downloaded ${done} of ${total} files`,
        },
        done === total,
      ),
    );
    await log(`Fetched ${files.length} files individually`);
    return files;
  };

  if (!wholeZip && wanted.length === 0) return [];
  if (!wholeZip && wanted.length <= FETCH_FILES_MAX) return fetchEach();

  await report({ stage: "downloading", percent: STAGE_START.downloading, message: `Downloading ${owner}/${repo} from GitHub` });
  let zip: Buffer | null;
  try {
    zip = await downloadRepoZip(owner, repo, commitSha);
  } catch (error) {
    if (!(error instanceof RepoTooLargeError) || wholeZip) throw error;
    if (wanted.length > FALLBACK_FETCH_MAX) {
      throw new UnrecoverableError(
        `Repository archive is too big to download, and its ${wanted.length} source files are more than the ${FALLBACK_FETCH_MAX} that can be fetched one by one.`,
      );
    }
    await log(`${error.message} Fetching its ${wanted.length} source files one by one instead.`);
    return fetchEach();
  }
  const kb = zip.length / 1024;
  await log(`Downloaded repository archive (${kb < 1024 ? `${kb.toFixed(0)} KB` : `${(kb / 1024).toFixed(1)} MB`})`);

  await report({ stage: "parsing", percent: STAGE_START.parsing, message: "Extracting source files" });
  const wantedPaths = new Set(wanted.map((file) => file.path));
  const files = await extractTextFiles(zip, wholeZip ? undefined : (filePath) => wantedPaths.has(filePath));
  zip = null; // let the archive be garbage-collected before embedding
  await log(`Extracted ${files.length} source files`);
  return files;
};

let inProcessWorker: Worker<RepoJobData, RepoJobResult> | null = null;

// True when this process is running a worker that is connected and polling.
export const isInProcessWorkerRunning = () => Boolean(inProcessWorker?.isRunning());

export const startRepoWorker = () => {
  const connection = createWorkerConnection();
  connection.on("error", throttledErrorLogger("worker redis"));

  const worker = new Worker<RepoJobData, RepoJobResult>(REPO_QUEUE_NAME, processRepo, {
    connection,
    prefix: QUEUE_PREFIX,
    concurrency: 1, // embedding is CPU- and memory-heavy; one repo at a time
    lockDuration: 120_000, // renewed every 60s while a job runs
    stalledInterval: 60_000, // how often to look for jobs orphaned by a crashed worker
    maxStalledCount: 1, // an orphaned job is retried once, then marked failed
    // Idle long-poll in seconds. New jobs still wake the worker instantly; a long
    // poll just means fewer Redis requests while idle (hosted Redis bills per request).
    drainDelay: 60,
  });

  worker.on("failed", (job, err) => console.error(`[worker] ${job?.id} failed: ${err.message}`));
  worker.on("completed", (job, result) =>
    console.log(`[worker] ${job.id} done: ${result.files} files, ${result.chunks} chunks`),
  );
  // A listener is required (an unhandled "error" event would crash the process).
  // Connection problems are already reported by the connection's own logger.
  const logWorkerError = throttledErrorLogger("worker", null);
  worker.on("error", (err) => {
    if (connection.status !== "ready") return;
    logWorkerError(err);
  });

  // Tells the API a worker is alive; it expires on its own if this process dies.
  const beat = () => {
    if (connection.status !== "ready") return;
    const value = JSON.stringify({ host: os.hostname(), pid: process.pid, at: new Date().toISOString() });
    connection.set(WORKER_HEARTBEAT.key, value, "PX", WORKER_HEARTBEAT.ttlMs).catch(() => {});
  };
  connection.on("ready", beat);
  const heartbeat = setInterval(beat, WORKER_HEARTBEAT.intervalMs);

  // Load the model now so the first job doesn't wait for it (and problems show up at startup).
  warmUpEmbeddings()
    .then((ms) => console.log(`[worker] Embedding model ready (${(ms / 1000).toFixed(1)}s)`))
    .catch((err) => console.error(`[worker] ${err.message}. Jobs will retry loading it.`));

  inProcessWorker = worker;
  console.log(`[worker] Listening on queue "${QUEUE_PREFIX}:${REPO_QUEUE_NAME}"`);

  return {
    worker,
    stop: async () => {
      clearInterval(heartbeat);
      inProcessWorker = null;
      // Don't wait for a running job; its lock expires and it is picked up again.
      await worker.close(true);
      connection.disconnect(); // the heartbeat key then expires within a minute
    },
  };
};
