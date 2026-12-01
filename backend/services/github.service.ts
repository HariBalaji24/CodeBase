import axios from "axios";
import { describeGitHubError, isIndexableFile, toRepoFile, type RepoFile } from "./unzip.service.ts";
import { shouldSkipFile } from "./chunk.service.ts";

/*
 * Reads a repository through the GitHub REST API instead of the zipball:
 *   - getRepoSnapshot: the default branch's latest commit plus every indexable file with
 *     its blob SHA and size (2 requests, whatever the repo size). Blob SHAs change only
 *     when a file's content changes, so they tell which files need re-indexing.
 *   - fetchRepoFiles: downloads specific files from raw.githubusercontent.com, which does
 *     not use up the REST API's hourly quota.
 */

export type SnapshotFile = { path: string; sha: string; size: number };

export type RepoSnapshot = {
  commitSha: string;
  // Indexable files only (the zip extraction's path/extension/size rules, minus files the
  // chunker skips).
  files: SnapshotFile[];
  // GitHub cut the listing short (over ~100k entries); the file list is then incomplete.
  truncated: boolean;
};

const API = "https://api.github.com";
const authHeaders = (): Record<string, string> =>
  process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};

const github = axios.create({
  baseURL: API,
  timeout: 30_000,
  headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
});

// The default branch's latest commit SHA (one cheap request).
export const getLatestCommitSha = async (owner: string, repo: string, timeoutMs = 30_000): Promise<string> => {
  try {
    const { data } = await github.get<string>(`/repos/${owner}/${repo}/commits/HEAD`, {
      headers: { ...authHeaders(), Accept: "application/vnd.github.sha" },
      responseType: "text",
      timeout: timeoutMs,
    });
    return data.trim();
  } catch (error) {
    throw describeGitHubError(error, `${owner}/${repo}`);
  }
};

export const getRepoSnapshot = async (owner: string, repo: string): Promise<RepoSnapshot> => {
  const commitSha = await getLatestCommitSha(owner, repo);
  try {
    const { data } = await github.get<{
      truncated: boolean;
      tree: { path: string; type: string; sha: string; size?: number }[];
    }>(`/repos/${owner}/${repo}/git/trees/${commitSha}`, {
      params: { recursive: 1 },
      headers: authHeaders(),
    });
    // Files the chunker skips never get chunks, so they would look "new" on every update.
    const files = data.tree
      .filter(
        (entry) =>
          entry.type === "blob" && isIndexableFile(entry.path, entry.size ?? 0) && !shouldSkipFile(entry.path),
      )
      .map((entry) => ({ path: entry.path, sha: entry.sha, size: entry.size ?? 0 }));
    return { commitSha, files, truncated: data.truncated };
  } catch (error) {
    throw describeGitHubError(error, `${owner}/${repo}`);
  }
};

const FETCH_CONCURRENCY = 8;
const FETCH_ATTEMPTS = 3;

const encodePath = (filePath: string) => filePath.split("/").map(encodeURIComponent).join("/");

export const fetchRaw = async (owner: string, repo: string, commitSha: string, filePath: string): Promise<Buffer> => {
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${commitSha}/${encodePath(filePath)}`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { data } = await axios.get<ArrayBuffer>(url, {
        responseType: "arraybuffer",
        timeout: 30_000,
        headers: authHeaders(),
      });
      return Buffer.from(data);
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable || attempt >= FETCH_ATTEMPTS) {
        throw new Error(`Could not fetch ${filePath} from GitHub: ${status ? `HTTP ${status}` : (error as Error).message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
    }
  }
};

// Downloads the given files at one commit, FETCH_CONCURRENCY at a time. Files that turn out
// not to be text are dropped, like in the zip extraction.
export const fetchRepoFiles = async (
  owner: string,
  repo: string,
  commitSha: string,
  files: SnapshotFile[],
  onProgress?: (done: number, total: number) => void | Promise<void>,
): Promise<RepoFile[]> => {
  const results: (RepoFile | null)[] = new Array(files.length).fill(null);
  let next = 0;
  let done = 0;

  const worker = async () => {
    while (next < files.length) {
      const index = next++;
      const file = files[index]!;
      results[index] = toRepoFile(file.path, await fetchRaw(owner, repo, commitSha, file.path));
      done += 1;
      await onProgress?.(done, files.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, files.length) }, worker));
  return results.filter((file): file is RepoFile => file !== null);
};
