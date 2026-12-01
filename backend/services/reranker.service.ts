import "dotenv/config";
import { AutoModelForSequenceClassification, AutoTokenizer } from "@huggingface/transformers";

// A cross-encoder reads the question and one chunk together and says how well the chunk answers
// the question. It is slower than comparing two stored vectors, so it only scores the few best
// candidates the cheap stages already picked. Free, local, no API key.
export const RERANKER_MODEL = process.env.RERANKER_MODEL ?? "Xenova/ms-marco-MiniLM-L-6-v2";
const MAX_TOKENS = Number(process.env.RERANKER_MAX_TOKENS) || 384;
const BATCH_SIZE = Number(process.env.RERANKER_BATCH_SIZE) || 8;

type Loaded = { tokenizer: any; model: any };
let loading: Promise<Loaded> | null = null;

const load = (): Promise<Loaded> => {
  if (!loading) {
    loading = Promise.all([
      AutoTokenizer.from_pretrained(RERANKER_MODEL),
      AutoModelForSequenceClassification.from_pretrained(RERANKER_MODEL, {
        dtype: "q8",
        session_options: { enableCpuMemArena: false },
      }),
    ])
      .then(([tokenizer, model]) => ({ tokenizer, model }))
      .catch((err) => {
        loading = null;
        throw new Error(`Could not load reranker model "${RERANKER_MODEL}": ${err.message}`);
      });
  }
  return loading;
};

// Relevance logit of each document for the query, in input order (higher = more relevant).
export const rerankScores = async (query: string, documents: string[]): Promise<number[]> => {
  const { tokenizer, model } = await load();
  const scores: number[] = new Array(documents.length);
  const order = documents.map((_, index) => index).sort((a, b) => documents[a]!.length - documents[b]!.length);
  for (let i = 0; i < order.length; i += BATCH_SIZE) {
    const batch = order.slice(i, i + BATCH_SIZE);
    const inputs = tokenizer(
      batch.map(() => query),
      { text_pair: batch.map((index) => documents[index]!), padding: true, truncation: true, max_length: MAX_TOKENS },
    );
    const { logits } = await model(inputs);
    const values = logits.tolist() as number[][];
    values.forEach((row, j) => (scores[batch[j]!] = row[0]!));
  }
  return scores;
};
