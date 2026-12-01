import type { ContextEntry } from "./retrieval.service.ts";

export type Citation = ContextEntry & { count: number };

// A citation whose claim names code or lines the cited excerpt doesn't contain.
export type UnsupportedCitation = {
  indices: number[];
  claim: string;
  missingNames: string[];
  // "lines 141-169" mentioned in the claim but outside every cited excerpt's range.
  badLines: string[];
};

export type CitationReport = {
  // True when every citation points at a real excerpt and the answer cites at
  // least one excerpt (or there were no excerpts to cite).
  valid: boolean;
  citations: Citation[];
  invalidCitations: number[];
  usedIndices: number[];
  uncited: boolean;
  // Citations whose claim names code (`backticks`) or line numbers, so they can be checked.
  checkable: number;
  supported: number;
  // supported / (checkable + out-of-range citations); null when nothing could be checked.
  accuracy: number | null;
  unsupported: UnsupportedCitation[];
};

export type ValidatedAnswer = {
  answer: string;
  report: CitationReport;
};

const CITATION = /\[(\d+)\]/g;
// A run of citations that cite one claim together: "[1][3]", "[1], [3]".
const CITATION_GROUP = /\[\d+\](?:[\s,]*\[\d+\])*/g;
const BACKTICKED = /`([^`\n]+)`/g;
const LINE_MENTION = /\blines?\s+(\d+)(?:\s*(?:-|–|—|‑|to)\s*(\d+))?/gi;
const IDENTIFIER = /[A-Za-z_$][\w$]*/g;
const CODE_WORDS = new Set([
  "const", "let", "var", "function", "return", "await", "async", "new", "this", "true", "false", "null",
  "undefined", "if", "else", "for", "while", "import", "export", "from", "class", "extends", "typeof",
]);

// The name a backticked reference must match: `AuthService.login()` -> "login",
// `src/auth/auth.service.ts` -> the path, `res.clearCookie("x")` -> the longest identifier.
const keyName = (ref: string): { name: string; isPath: boolean } | null => {
  const text = ref.trim().replace(/\(\s*\)$/, "");
  if (/[\w-]+\/[\w./-]+|^[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|json|ya?ml|md)$/i.test(text)) {
    return { name: text.replace(/^\.?\//, ""), isPath: true };
  }
  if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(text)) {
    const name = text.split(".").at(-1)!;
    return name.length >= 3 && !CODE_WORDS.has(name) ? { name, isPath: false } : null;
  }
  const words = (text.match(IDENTIFIER) ?? []).filter((word) => word.length >= 4 && !CODE_WORDS.has(word));
  const longest = words.sort((a, b) => b.length - a.length)[0];
  return longest ? { name: longest, isPath: false } : null;
};

// Checks that each [n] maps to an excerpt supplied to the model, and, when chunk contents are
// given, that the claim each citation backs is in the cited excerpt: names in `backticks` must
// appear in its code or path, and "lines a-b" must overlap its line range.
// Citations outside the excerpt range are removed so the UI can't link to a chunk that was never
// in the context.
export const validateCitations = (
  answer: string,
  entries: ContextEntry[],
  contents: Map<string, string> = new Map(),
): ValidatedAnswer => {
  const byIndex = new Map(entries.map((entry) => [entry.index, entry]));
  const counts = new Map<number, number>();
  const invalid: number[] = [];

  for (const match of answer.matchAll(CITATION)) {
    const index = Number(match[1]);
    if (byIndex.has(index)) {
      counts.set(index, (counts.get(index) ?? 0) + 1);
    } else {
      invalid.push(index);
    }
  }

  // Claim check, one citation group at a time. The claim is the text since the previous
  // citation or the start of the line, whichever is later.
  let checkable = 0;
  let supported = 0;
  const unsupported: UnsupportedCitation[] = [];
  let previousEnd = 0;
  for (const group of answer.matchAll(CITATION_GROUP)) {
    const start = Math.max(previousEnd, answer.lastIndexOf("\n", group.index) + 1);
    previousEnd = group.index + group[0].length;
    const claim = answer.slice(start, group.index);
    // Out-of-range indices are counted once, through `invalid`.
    const indices = [...group[0].matchAll(CITATION)].map((match) => Number(match[1])).filter((index) => byIndex.has(index));
    const cited = indices.map((index) => byIndex.get(index)!);
    if (cited.length === 0) continue;

    const refs = [...claim.matchAll(BACKTICKED)].flatMap((match) => keyName(match[1]!) ?? []);
    const lines = [...claim.matchAll(LINE_MENTION)].map((match) => {
      const from = Number(match[1]);
      return { text: match[0], from, to: match[2] ? Number(match[2]) : from };
    });
    const hasContent = cited.some((entry) => contents.has(entry.id));
    const namesCheckable = hasContent && refs.length > 0;
    if (!namesCheckable && lines.length === 0) continue;

    const missingNames = namesCheckable
      ? refs
          .filter(({ name, isPath }) =>
            !cited.some((entry) =>
              isPath
                ? entry.path.endsWith(name) || name.endsWith(entry.path)
                : (contents.get(entry.id) ?? "").includes(name) || entry.path.includes(name) || entry.symbols.includes(name),
            ),
          )
          .map(({ name }) => name)
      : [];
    const badLines = lines
      .filter(({ from, to }) => !cited.some((entry) => from <= entry.endLine && to >= entry.startLine))
      .map(({ text }) => text);

    checkable += indices.length;
    if (missingNames.length === 0 && badLines.length === 0) supported += indices.length;
    else unsupported.push({ indices, claim: claim.trim().slice(-240), missingNames, badLines });
  }

  const cleaned = answer
    .replace(CITATION, (match, raw: string) => (byIndex.has(Number(raw)) ? match : ""))
    .replace(/[ \t]+\n/g, "\n")
    .trim();

  const citations: Citation[] = [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .flatMap(([index, count]) => {
      const entry = byIndex.get(index);
      return entry ? [{ ...entry, count }] : [];
    });

  const usedIndices = citations.map((citation) => citation.index);
  const uncited = entries.length > 0 && usedIndices.length === 0;
  const denominator = checkable + invalid.length;

  return {
    answer: cleaned,
    report: {
      valid: invalid.length === 0 && !uncited,
      citations,
      invalidCitations: [...new Set(invalid)],
      usedIndices,
      uncited,
      checkable,
      supported,
      accuracy: denominator > 0 ? Number((supported / denominator).toFixed(4)) : null,
      unsupported,
    },
  };
};
