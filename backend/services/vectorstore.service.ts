import { ChromaClient, CloudClient, type Collection } from "chromadb";
import dotenv from "dotenv";
import { CHUNKER_VERSION, type StructureChunk } from "./chunk.service.ts";
import { ServiceUnavailableError } from "./redis.service.ts";

dotenv.config();


const cloudApiKey = process.env.CHROMA_API_KEY;
const usingCloud = Boolean(cloudApiKey);

export const chromaTarget = usingCloud
  ? "Chroma Cloud"
  : (process.env.CHROMA_URL ?? "http://localhost:8000");

const client = cloudApiKey
  ? new CloudClient({
      apiKey: cloudApiKey,
      ...(process.env.CHROMA_TENANT ? { tenant: process.env.CHROMA_TENANT } : {}),
      ...(process.env.CHROMA_DATABASE ? { database: process.env.CHROMA_DATABASE } : {}),
    })
  : (() => {
      const url = new URL(chromaTarget);
      return new ChromaClient({
        host: url.hostname,
        port: Number(url.port) || (url.protocol === "https:" ? 443 : 80),
        ssl: url.protocol === "https:",
      });
    })();

const chromaUnavailableMessage = () =>
  usingCloud
    ? "Chroma Cloud is not reachable. Check CHROMA_API_KEY, CHROMA_TENANT and CHROMA_DATABASE."
    : `Chroma is not reachable at ${chromaTarget}. Start it locally with \`npm run redis\` (needs Docker), ` +
      "or set CHROMA_API_KEY in backend/.env to use Chroma Cloud.";

// A Chroma request that never answers would otherwise hang the caller forever.
const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

// Throws ServiceUnavailableError when Chroma can't be reached.
export const ensureChromaReady = async (timeoutMs = 8000) => {
  try {
    await withTimeout(client.heartbeat(), timeoutMs, "Chroma heartbeat");
  } catch {
    throw new ServiceUnavailableError(chromaUnavailableMessage(), "CHROMA_UNAVAILABLE");
  }
};

// One collection per repo, e.g. "repo__facebook__react".
export const collectionNameFor = (owner: string, repo: string) =>
  `repo__${owner}__${repo}`.toLowerCase().replace(/[^a-z0-9_-]/g, "-");

const isNotFound = (error: unknown) =>
  error instanceof Error && (error.name === "ChromaNotFoundError" || /not found|does not exist/i.test(error.message));

// The existing collection, or null. Never creates one.
const findCollection = async (owner: string, repo: string): Promise<Collection | null> => {
  try {
    return await withTimeout(
      client.getCollection({ name: collectionNameFor(owner, repo) }),
      15_000,
      "Chroma getCollection",
    );
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
};

export type EmbeddedStructureChunk = StructureChunk & { embedding: number[] };

// Identifies how an index was built. A different version means the stored chunks and
// vectors are incompatible with the current chunker or embedding model.
export const indexVersionFor = (model: string) => `chunker-${CHUNKER_VERSION}/${model}`;

export type RepoIndex = {
  owner: string;
  repo: string;
  repourl: string;
  model: string;
  files: number;
  chunks: EmbeddedStructureChunk[];
  // The commit the index reflects, and each file's git blob SHA at that commit. Stored so a
  // later run can re-index only the files whose content changed.
  commitSha?: string;
  fileShas?: Map<string, string>;
};

// Module specifiers mentioned by a chunk's imports, e.g. "react|./utils.ts".
// Stored on the chunk so dependency expansion can follow them later.
const DEPENDENCY_QUOTED = /["']([^"']+)["']/g;

const dependencySpecifiers = (imports: string[], { maxItems = 40, maxChars = 2_000 } = {}): string =>
  [...new Set(
    imports.flatMap((statement) => {
      // Older chunkers stored whole import statements; the current one stores the specifiers.
      const quoted = [...statement.matchAll(DEPENDENCY_QUOTED)].map((match) => match[1] ?? "").filter(Boolean);
      return quoted.length > 0 ? quoted : [statement.trim()].filter(Boolean);
    }),
  )]
    .slice(0, maxItems)
    .join("|")
    .slice(0, maxChars);

// Replaces the repo's collection with a fresh one. The collection is marked
// complete only after every chunk is written, so a run that dies half-way is
// never mistaken for a finished index.
const corpusCache = new Map<string, { chunks: ChunkRecord[]; expiresAt: number }>();
const CORPUS_CACHE_TTL_MS = 5 * 60 * 1000;

const WRITE_BATCH_SIZE = 100;

// Every import of a file, uncapped, stored once on the file's first chunk. The dependency graph
// reads it; `dependencies` (capped, on every chunk) stays what retrieval uses.
const FILE_IMPORTS_MAX_CHARS = 20_000;

const upsertChunks = async (collection: Collection, index: RepoIndex) => {
  const firstChunkOfFile = new Set<string>();
  const seenFiles = new Set<string>();
  for (const chunk of index.chunks) {
    if (!seenFiles.has(chunk.path)) {
      seenFiles.add(chunk.path);
      firstChunkOfFile.add(chunk.id);
    }
  }
  for (let i = 0; i < index.chunks.length; i += WRITE_BATCH_SIZE) {
    const batch = index.chunks.slice(i, i + WRITE_BATCH_SIZE);
    await withTimeout(
      collection.upsert({
        ids: batch.map((c) => c.id),
        embeddings: batch.map((c) => c.embedding),
        documents: batch.map((c) => c.content),
        metadatas: batch.map((c) => ({
          path: c.path,
          startLine: c.startLine,
          endLine: c.endLine,
          ...(typeof c.metadata.part === "number" ? { part: c.metadata.part, parts: c.metadata.parts ?? 1 } : {}),
          scope: c.metadata.scope,
          chunkType: c.metadata.type,
          symbols: c.metadata.symbols.join(","),
          parentSymbol: c.metadata.parentSymbol || "",
          language: c.metadata.language,
          dependencies: dependencySpecifiers(c.metadata.imports.filter((spec) => !spec.startsWith("?"))),
          ...(firstChunkOfFile.has(c.id)
            ? { fileImports: dependencySpecifiers(c.metadata.imports, { maxItems: Infinity, maxChars: FILE_IMPORTS_MAX_CHARS }) }
            : {}),
          blobSha: index.fileShas?.get(c.path) ?? "",
        })),
      }),
      60_000,
      "Chroma upsert",
    );
  }
};

// Marks the collection as a complete index of `index` (Chroma replaces the whole metadata).
const markComplete = (collection: Collection, index: RepoIndex, chunks: number) =>
  withTimeout(
    collection.modify({
      metadata: {
        owner: index.owner,
        repo: index.repo,
        repourl: index.repourl,
        model: index.model,
        files: index.files,
        chunks,
        indexedAt: new Date().toISOString(),
        indexVersion: indexVersionFor(index.model),
        commitSha: index.commitSha ?? "",
        complete: true,
      },
    }),
    30_000,
    "Chroma modify",
  );

// Drops a repo's collection so the next indexing run rebuilds it from scratch (a chunker change
// that did not bump CHUNKER_VERSION would otherwise be skipped as "no files changed").
export const deleteIndex = async (owner: string, repo: string): Promise<void> => {
  const name = collectionNameFor(owner, repo);
  if (await findCollection(owner, repo)) await withTimeout(client.deleteCollection({ name }), 30_000, "Chroma deleteCollection");
  corpusCache.delete(name);
};

export const saveIndex = async (index: RepoIndex): Promise<string> => {
  const name = collectionNameFor(index.owner, index.repo);

  if (await findCollection(index.owner, index.repo)) {
    await withTimeout(client.deleteCollection({ name }), 30_000, "Chroma deleteCollection");
  }

  const collection = await withTimeout(
    client.createCollection({
      name,
      metadata: { owner: index.owner, repo: index.repo, complete: false },
      embeddingFunction: null, // we always pass our own embeddings
      configuration: { hnsw: { space: "cosine" } }, // embeddings are normalised
    }),
    30_000,
    "Chroma createCollection",
  );

  await upsertChunks(collection, index);
  await markComplete(collection, index, index.chunks.length);
  corpusCache.delete(name);

  return name;
};

export type IndexedFiles = {
  commitSha: string | null;
  // path -> blob SHA at indexing time and the ids of the file's chunks
  files: Map<string, { sha: string; ids: string[] }>;
};

// What a complete, current-version index holds per file, or null when there is nothing to
// update incrementally (no index, a half-written one, an older chunker/model, or an index
// built before blob SHAs were recorded).
export const getIndexedFiles = async (owner: string, repo: string, model: string): Promise<IndexedFiles | null> => {
  const collection = await findCollection(owner, repo);
  const metadata = collection?.metadata;
  if (!collection || metadata?.complete !== true || metadata.indexVersion !== indexVersionFor(model)) return null;

  const PAGE = 1000;
  const files = new Map<string, { sha: string; ids: string[] }>();
  for (let offset = 0; ; offset += PAGE) {
    const result = await withTimeout(
      collection.get({ limit: PAGE, offset, include: ["metadatas"] }),
      30_000,
      "Chroma get",
    );
    for (const [i, id] of result.ids.entries()) {
      const chunk = asMetadata(result.metadatas[i]);
      const filePath = asText(chunk.path);
      const sha = asText(chunk.blobSha);
      if (!filePath) continue;
      if (!sha) return null;
      const entry = files.get(filePath) ?? { sha, ids: [] };
      entry.ids.push(id);
      files.set(filePath, entry);
    }
    if (result.ids.length < PAGE) break;
  }

  return { commitSha: asText(metadata.commitSha), files };
};

// Updates a complete index in place: writes the re-indexed files' chunks, then deletes
// `staleIds` (old chunks of changed or removed files) that the new chunks didn't overwrite.
// New chunks are written first, so a search during the update never misses a file.
export const updateIndex = async (
  index: RepoIndex,
  staleIds: string[],
): Promise<{ collection: string; chunks: number }> => {
  const name = collectionNameFor(index.owner, index.repo);
  const collection = await findCollection(index.owner, index.repo);
  if (!collection) throw new Error(`Collection "${name}" disappeared during the update.`);

  await upsertChunks(collection, index);

  const written = new Set(index.chunks.map((chunk) => chunk.id));
  const toDelete = staleIds.filter((id) => !written.has(id));
  for (let i = 0; i < toDelete.length; i += WRITE_BATCH_SIZE) {
    await withTimeout(
      collection.delete({ ids: toDelete.slice(i, i + WRITE_BATCH_SIZE) }),
      60_000,
      "Chroma delete",
    );
  }

  const total = await withTimeout(collection.count(), 30_000, "Chroma count");
  await markComplete(collection, index, total);
  corpusCache.delete(name);

  return { collection: name, chunks: total };
};

export type IndexInfo = {
  files: number;
  chunks: number;
  indexedAt: string | null;
  indexVersion: string | null;
  commitSha: string | null;
};

// Details of a completed index, or null if the repo hasn't been fully indexed.
export const getIndexInfo = async (owner: string, repo: string): Promise<IndexInfo | null> => {
  const collection = await findCollection(owner, repo);
  if (!collection || collection.metadata?.complete !== true) return null;

  const metadata = collection.metadata;
  return {
    files: Number(metadata.files ?? 0),
    chunks: Number(metadata.chunks ?? 0),
    indexedAt: typeof metadata.indexedAt === "string" ? metadata.indexedAt : null,
    indexVersion: typeof metadata.indexVersion === "string" ? metadata.indexVersion : null,
    commitSha: typeof metadata.commitSha === "string" && metadata.commitSha ? metadata.commitSha : null,
  };
};

export type IndexedRepo = {
  owner: string;
  repo: string;
  repourl: string;
  model: string;
  files: number;
  chunks: number;
  indexedAt: string | null;
};

// Every fully indexed repo, newest first. Reads collection metadata only, so
// it stays cheap no matter how many chunks each repo has.
export const listIndexedRepos = async (): Promise<IndexedRepo[]> => {
  const PAGE = 100;
  const collections: Collection[] = [];

  for (let offset = 0; ; offset += PAGE) {
    const page = await withTimeout(
      client.listCollections({ limit: PAGE, offset }),
      15_000,
      "Chroma listCollections",
    );
    collections.push(...page);
    if (page.length < PAGE) break;
  }

  return collections
    .flatMap((collection) => {
      const m = collection.metadata;
      if (!m || m.complete !== true || typeof m.owner !== "string" || typeof m.repo !== "string") return [];
      return [
        {
          owner: m.owner,
          repo: m.repo,
          repourl: typeof m.repourl === "string" ? m.repourl : `https://github.com/${m.owner}/${m.repo}`,
          model: typeof m.model === "string" ? m.model : "",
          files: Number(m.files ?? 0),
          chunks: Number(m.chunks ?? 0),
          indexedAt: typeof m.indexedAt === "string" ? m.indexedAt : null,
        },
      ];
    })
    .sort((a, b) => Date.parse(b.indexedAt ?? "") - Date.parse(a.indexedAt ?? "") || 0);
};

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript",
  ".mjs": "JavaScript", ".cjs": "JavaScript", ".py": "Python", ".rb": "Ruby", ".go": "Go",
  ".rs": "Rust", ".java": "Java", ".kt": "Kotlin", ".swift": "Swift", ".c": "C", ".h": "C",
  ".cpp": "C++", ".hpp": "C++", ".cs": "C#", ".php": "PHP", ".scala": "Scala",
  ".html": "HTML", ".css": "CSS", ".scss": "CSS", ".vue": "Vue", ".svelte": "Svelte",
  ".json": "JSON", ".yml": "YAML", ".yaml": "YAML", ".toml": "TOML", ".xml": "XML",
  ".md": "Markdown", ".mdx": "Markdown", ".txt": "Text", ".sql": "SQL", ".graphql": "GraphQL",
  ".prisma": "Prisma", ".sh": "Shell",
};

const languageOf = (filePath: string) => {
  const base = filePath.split("/").pop() ?? filePath;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot).toLowerCase() : "";
  return LANGUAGE_BY_EXTENSION[ext] ?? (ext ? ext.slice(1).toUpperCase() : "Other");
};

export type RepoStats = {
  files: number;
  chunks: number;
  linesCovered: number; // sum of chunk line spans (overlapping lines count twice)
  languages: { name: string; files: number; chunks: number }[];
  topFiles: { path: string; chunks: number }[];
};

// Metrics computed from the stored chunks of one repo. Returns null if it isn't indexed.
export const getRepoStats = async (owner: string, repo: string): Promise<RepoStats | null> => {
  const collection = await findCollection(owner, repo);
  if (!collection || collection.metadata?.complete !== true) return null;

  const PAGE = 300;
  const MAX_PAGES = 100; // 30k chunks is far beyond the 50 MB repo cap
  const chunksByFile = new Map<string, number>();
  let chunks = 0;
  let linesCovered = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await withTimeout(
      collection.get({ limit: PAGE, offset: page * PAGE, include: ["metadatas"] }),
      30_000,
      "Chroma get",
    );

    for (const metadata of result.metadatas) {
      const filePath = String(metadata?.path ?? "");
      if (!filePath) continue;
      chunks += 1;
      linesCovered += Math.max(0, Number(metadata?.endLine ?? 0) - Number(metadata?.startLine ?? 0) + 1);
      chunksByFile.set(filePath, (chunksByFile.get(filePath) ?? 0) + 1);
    }

    if (result.ids.length < PAGE) break;
  }

  const languages = new Map<string, { files: number; chunks: number }>();
  for (const [filePath, count] of chunksByFile) {
    const entry = languages.get(languageOf(filePath)) ?? { files: 0, chunks: 0 };
    entry.files += 1;
    entry.chunks += count;
    languages.set(languageOf(filePath), entry);
  }

  return {
    files: chunksByFile.size,
    chunks,
    linesCovered,
    languages: [...languages]
      .map(([name, value]) => ({ name, ...value }))
      .sort((a, b) => b.chunks - a.chunks),
    topFiles: [...chunksByFile]
      .map(([path, count]) => ({ path, chunks: count }))
      .sort((a, b) => b.chunks - a.chunks)
      .slice(0, 5),
  };
};

export type StoredChunk = {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  scope: string | null;
  chunkType: string | null;
  symbols: string[];
  parentSymbol: string | null;
  language: string | null;
  content: string;
};

export type ChunkPage = { total: number; chunks: StoredChunk[] };

// One page of the chunks stored for a repo, with their metadata. Returns null if
// the repo has never been indexed.
export const listChunks = async (
  owner: string,
  repo: string,
  limit = 50,
  offset = 0,
): Promise<ChunkPage | null> => {
  const collection = await findCollection(owner, repo);
  if (!collection) return null;

  const result = await withTimeout(
    collection.get({ limit, offset, include: ["metadatas", "documents"] }),
    30_000,
    "Chroma get",
  );

  const chunks = result.ids.map((id, i) => {
    const metadata = (result.metadatas[i] ?? {}) as Record<string, unknown>;
    const rawSymbols = typeof metadata.symbols === "string" ? metadata.symbols : "";

    return {
      id,
      path: String(metadata.path ?? ""),
      startLine: Number(metadata.startLine ?? 0),
      endLine: Number(metadata.endLine ?? 0),
      scope: typeof metadata.scope === "string" ? metadata.scope : null,
      chunkType: typeof metadata.chunkType === "string" ? metadata.chunkType : null,
      symbols: rawSymbols ? rawSymbols.split(",") : [],
      parentSymbol:
        typeof metadata.parentSymbol === "string" && metadata.parentSymbol ? metadata.parentSymbol : null,
      language: typeof metadata.language === "string" ? metadata.language : null,
      content: result.documents[i] ?? "",
    };
  });

  const total = Number(collection.metadata?.chunks ?? 0) || chunks.length;
  return { total, chunks };
};

export type SearchHit = {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  score: number; // similarity, higher is closer (1 - cosine distance)
};

// A retrieval hit plus the metadata the hybrid pipeline needs.
export type ChunkRecord = SearchHit & {
  scope: string | null;
  chunkType: string | null;
  symbols: string[];
  parentSymbol: string | null;
  language: string | null;
  dependencies: string[];
  // Every import of the file (set on its first chunk only).
  fileImports: string[];
  // Set when the chunk is one part of a declaration too large for a single chunk.
  part?: number;
  parts?: number;
};

const asMetadata = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asText = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const toChunkRecord = (
  id: string,
  content: string,
  metadataValue: unknown,
  score: number,
): ChunkRecord => {
  const metadata = asMetadata(metadataValue);
  const rawSymbols = asText(metadata.symbols) ?? "";
  const rawDependencies = asText(metadata.dependencies) ?? "";
  const rawFileImports = asText(metadata.fileImports) ?? "";

  return {
    id,
    path: asText(metadata.path) ?? "",
    startLine: Number(metadata.startLine ?? 0),
    endLine: Number(metadata.endLine ?? 0),
    content,
    score,
    scope: asText(metadata.scope),
    chunkType: asText(metadata.chunkType),
    symbols: rawSymbols ? rawSymbols.split(",").filter(Boolean) : [],
    parentSymbol: asText(metadata.parentSymbol),
    language: asText(metadata.language),
    dependencies: rawDependencies ? rawDependencies.split("|").filter(Boolean) : [],
    fileImports: rawFileImports ? rawFileImports.split("|").filter(Boolean) : [],
    ...(typeof metadata.part === "number" && typeof metadata.parts === "number"
      ? { part: metadata.part, parts: metadata.parts }
      : {}),
  };
};

// Semantic candidates with full metadata. Used by the hybrid retrieval pipeline.
export const queryChunks = async (
  owner: string,
  repo: string,
  queryEmbedding: number[],
  topK = 20,
): Promise<ChunkRecord[]> => {
  const collection = await findCollection(owner, repo);
  if (!collection) return [];

  const result = await withTimeout(
    collection.query({
      queryEmbeddings: [queryEmbedding],
      nResults: topK,
      include: ["documents", "metadatas", "distances"],
    }),
    30_000,
    "Chroma query",
  );

  const ids = result.ids[0] ?? [];
  const documents = result.documents[0] ?? [];
  const metadatas = result.metadatas[0] ?? [];
  const distances = result.distances?.[0] ?? [];

  return ids.map((id, i) =>
    toChunkRecord(id, documents[i] ?? "", metadatas[i], 1 - (distances[i] ?? 1)),
  );
};

// The repo's chunks (capped) for corpus-level scoring such as BM25. Cached
// briefly so a burst of questions doesn't re-download the whole collection.
export const getCorpusChunks = async (
  owner: string,
  repo: string,
  limit = 5_000,
): Promise<ChunkRecord[]> => {
  const key = collectionNameFor(owner, repo);
  const cached = corpusCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.chunks;

  const collection = await findCollection(owner, repo);
  if (!collection) return [];

  const PAGE = 500;
  const chunks: ChunkRecord[] = [];

  for (let offset = 0; offset < limit; offset += PAGE) {
    const pageSize = Math.min(PAGE, limit - offset);
    const result = await withTimeout(
      collection.get({
        limit: pageSize,
        offset,
        include: ["documents", "metadatas"],
      }),
      30_000,
      "Chroma corpus get",
    );

    result.ids.forEach((id, i) => {
      chunks.push(toChunkRecord(id, result.documents[i] ?? "", result.metadatas[i], 0));
    });

    if (result.ids.length < pageSize) break;
  }

  corpusCache.set(key, { chunks, expiresAt: Date.now() + CORPUS_CACHE_TTL_MS });
  return chunks;
};

// Stored vectors for specific chunks, so every retrieval candidate (including ones found only
// by keyword search) can be scored with exact cosine similarity.
export const getChunkEmbeddings = async (
  owner: string,
  repo: string,
  ids: string[],
): Promise<Map<string, number[]>> => {
  const vectors = new Map<string, number[]>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return vectors;

  const collection = await findCollection(owner, repo);
  if (!collection) return vectors;

  const PAGE = 200;
  for (let i = 0; i < unique.length; i += PAGE) {
    const result = await withTimeout(
      collection.get({ ids: unique.slice(i, i + PAGE), include: ["embeddings"] }),
      30_000,
      "Chroma embeddings get",
    );
    result.ids.forEach((id, index) => {
      const embedding = result.embeddings?.[index];
      if (embedding) vectors.set(id, Array.from(embedding as ArrayLike<number>));
    });
  }
  return vectors;
};

// The production retrieval store: one indexed repository in Chroma.
export const chromaRetrievalStore = (owner: string, repo: string) => ({
  key: collectionNameFor(owner, repo),
  vectorSearch: (embedding: number[], k: number) => queryChunks(owner, repo, embedding, k),
  corpus: (limit: number) => getCorpusChunks(owner, repo, limit),
  embeddings: (ids: string[]) => getChunkEmbeddings(owner, repo, ids),
});
