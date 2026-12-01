import "dotenv/config";
import {
  AutoModel,
  AutoTokenizer,
  mean_pooling,
  type PreTrainedModel,
  type PreTrainedTokenizer,
} from "@huggingface/transformers";

// bge-small (33M params) vs nomic-embed-text (137M): ~4x fewer FLOPs per token on CPU,
// which is where this runs. Free, local, no API key.
export const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL ?? "Xenova/bge-small-en-v1.5";
// Texts are sorted by length before batching (see embedTexts), so a batch pads very little
// and a bigger batch size pays off instead of just raising peak memory.
const BATCH_SIZE = Number(process.env.EMBEDDING_BATCH_SIZE) || 16;
// Attention cost grows quadratically with length. 512 covers nearly every code chunk; the
// rare longer one gets truncated instead of making the whole batch pay for its length.
const DEFAULT_MAX_TOKENS = 512;

/*
 * How each model family expects to be called. Retrieval models are trained with
 * asymmetric prefixes ("search_query: " vs "search_document: " for nomic, "query: " /
 * "passage: " for E5); leaving them out measurably lowers similarity quality.
 * pooling is how per-token vectors become one vector: BGE models are trained on the
 * [CLS] token, the others on the mean of all tokens.
 */
export type EmbeddingProfile = {
  maxTokens: number;
  queryPrefix: string;
  documentPrefix: string;
  pooling: "mean" | "cls";
};

export const profileFor = (model: string): EmbeddingProfile => {
  const name = model.toLowerCase();
  const override = Number(process.env.EMBEDDING_MAX_TOKENS);
  const pick = (maxTokens: number, queryPrefix = "", documentPrefix = "", pooling: "mean" | "cls" = "mean"): EmbeddingProfile => ({
    maxTokens: Number.isFinite(override) && override > 0 ? override : Math.min(maxTokens, DEFAULT_MAX_TOKENS),
    queryPrefix,
    documentPrefix,
    pooling,
  });

  if ((name.includes("bge-") && name.includes("-en")) || name.includes("arctic-embed")) {
    return pick(512, "Represent this sentence for searching relevant passages: ", "", "cls");
  }
  if (name.includes("nomic-embed-text")) return pick(2048, "search_query: ", "search_document: ");
  if (/(^|[/-])e5([-_]|$)/.test(name)) return pick(512, "query: ", "passage: ");
  if (name.includes("minilm") || name.includes("mpnet")) return pick(256);
  return pick(512);
};

type Embedder = { tokenizer: PreTrainedTokenizer; model: PreTrainedModel };
const embedders = new Map<string, Promise<Embedder>>();

const loadEmbedder = async (name: string): Promise<Embedder> => {
  const [tokenizer, model] = await Promise.all([
    AutoTokenizer.from_pretrained(name),
    AutoModel.from_pretrained(name, {
      dtype: "q8",
      session_options: { enableCpuMemArena: false },
    }),
  ]);
  return { tokenizer, model };
};

const getEmbedder = (name: string) => {
  let embedder = embedders.get(name);
  if (!embedder) {
    embedder = loadEmbedder(name).catch((err) => {
      embedders.delete(name);
      throw new Error(`Could not load embedding model "${name}": ${err.message}`);
    });
    embedders.set(name, embedder);
  }
  return embedder;
};

export const warmUpEmbeddings = async (model = EMBEDDING_MODEL) => {
  const startedAt = Date.now();
  await getEmbedder(model);
  return Date.now() - startedAt;
};

export type EmbedOptions = {
  model?: string;
  batchSize?: number;
  // Overrides the model profile's token limit (used to reproduce older settings in eval/).
  maxTokens?: number;
  onBatch?: (done: number, total: number) => void | Promise<void>;
};

// Raw embeddings: texts are embedded exactly as given (no prefix). Pooled per the model's
// profile, L2-normalised, returned in input order.
export const embedTexts = async (
  texts: string[],
  onBatch?: (done: number, total: number) => void | Promise<void>,
  options: Omit<EmbedOptions, "onBatch"> = {},
): Promise<number[][]> => {
  const name = options.model ?? EMBEDDING_MODEL;
  const batchSize = options.batchSize ?? BATCH_SIZE;
  const { tokenizer, model } = await getEmbedder(name);
  const profile = profileFor(name);
  const maxTokens = options.maxTokens ?? profile.maxTokens;
  const vectors: number[][] = new Array(texts.length);
  // Sorted shortest-first so each batch pads to a similar length instead of to the one
  // long outlier in it; results are scattered back to their original positions below.
  const order = texts.map((_, index) => index).sort((a, b) => texts[a]!.length - texts[b]!.length);

  for (let i = 0; i < order.length; i += batchSize) {
    const batchIndices = order.slice(i, i + batchSize);
    const inputs = tokenizer(
      batchIndices.map((index) => texts[index]!),
      { padding: true, truncation: true, max_length: maxTokens },
    );
    const { last_hidden_state } = await model(inputs);
    const pooled =
      profile.pooling === "cls"
        ? last_hidden_state.slice(null, 0, null).normalize(2, -1)
        : mean_pooling(last_hidden_state, inputs.attention_mask).normalize(2, -1);
    (pooled.tolist() as number[][]).forEach((vector, j) => (vectors[batchIndices[j]!] = vector));
    await onBatch?.(Math.min(i + batchSize, order.length), order.length);
  }

  return vectors;
};

// Chunks to index: each text gets the model's document prefix.
export const embedDocuments = (texts: string[], options: EmbedOptions = {}): Promise<number[][]> => {
  const { documentPrefix } = profileFor(options.model ?? EMBEDDING_MODEL);
  return embedTexts(
    texts.map((text) => documentPrefix + text),
    options.onBatch,
    options,
  );
};

// Search queries: each text gets the model's query prefix.
export const embedQueries = (texts: string[], options: Omit<EmbedOptions, "onBatch"> = {}): Promise<number[][]> => {
  const { queryPrefix } = profileFor(options.model ?? EMBEDDING_MODEL);
  return embedTexts(
    texts.map((text) => queryPrefix + text),
    undefined,
    { batchSize: Math.max(1, texts.length), ...options },
  );
};
