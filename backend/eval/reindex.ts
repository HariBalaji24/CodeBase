/*
 * Re-indexes repositories without the queue, using the worker's own pipeline (processRepo).
 * Use after a chunker change that bumps CHUNKER_VERSION, so the stored metadata is rebuilt.
 *
 *   npm run reindex -- [--fresh] <owner>/<repo> [<owner>/<repo> ...]
 *
 * --fresh drops the repo's collection first, for a change that did not bump CHUNKER_VERSION.
 *
 * Needs Chroma and Redis running (docker compose up -d). Reads the latest commit from GitHub.
 */
import type { Job } from "bullmq";

import { deleteIndex } from "../services/vectorstore.service.ts";
import { processRepo } from "../workers/repo.worker.ts";
import type { RepoJobData, RepoJobResult } from "../services/queue.service.ts";

const fresh = process.argv.includes("--fresh");
const targets = process.argv.slice(2).filter((arg) => arg !== "--fresh");
if (targets.length === 0 || targets.some((target) => !/^[^/\s]+\/[^/\s]+$/.test(target))) {
  console.error("usage: npm run reindex -- [--fresh] <owner>/<repo> [<owner>/<repo> ...]");
  process.exit(1);
}

for (const target of targets) {
  const [owner = "", repo = ""] = target.split("/");
  const job = {
    id: `${owner}__${repo}`,
    data: { owner, repo, repourl: `https://github.com/${owner}/${repo}` },
    attemptsMade: 0,
    updateProgress: async () => {},
    log: async () => 0,
  } as unknown as Job<RepoJobData, RepoJobResult>;

  if (fresh) await deleteIndex(owner, repo);
  const started = Date.now();
  const result = await processRepo(job);
  console.log(`${target}: ${result.files} files, ${result.chunks} chunks in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
process.exit(0);
