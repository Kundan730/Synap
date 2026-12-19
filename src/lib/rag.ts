import { getGenAIClient } from "./gemini";

export interface DocumentChunk {
  chunkIndex: number;
  text: string;
  embedding?: number[];
}

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "your", "have", "what",
  "about", "into", "when", "where", "which", "would", "could", "should", "there",
  "their", "they", "them", "been", "being", "were", "will", "just", "more", "some",
  "than", "then", "also", "very", "such", "does", "did", "how", "why", "who", "can",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_+\-/]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

/**
 * Splits long documents along paragraph/sentence boundaries with overlap so context
 * never tears mid-equation or mid-paragraph.
 */
export function chunkText(text: string, chunkSize = 1400, overlap = 200): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];

  const paragraphs = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = "";

  const pushWithOverlap = (buf: string) => {
    const trimmed = buf.trim();
    if (trimmed) chunks.push(trimmed);
  };

  for (const para of paragraphs) {
    if (para.length > chunkSize) {
      if (current.trim()) {
        pushWithOverlap(current);
        current = "";
      }
      for (let start = 0; start < para.length; start += chunkSize - overlap) {
        pushWithOverlap(para.slice(start, start + chunkSize));
        if (start + chunkSize >= para.length) break;
      }
      continue;
    }

    if ((current ? current.length + 2 : 0) + para.length > chunkSize) {
      pushWithOverlap(current);
      const tail = current.slice(-overlap).trimStart();
      current = tail ? `${tail}\n\n${para}` : para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }

  if (current.trim()) pushWithOverlap(current);
  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Fast BM25-inspired lexical ranking used standalone or fused with embedding similarity.
 */
export function rankChunksLexical(
  query: string,
  chunks: DocumentChunk[],
  topK = 5
): Array<{ chunk: DocumentChunk; score: number }> {
  const qTerms = tokenize(query);
  if (qTerms.length === 0 || chunks.length === 0) {
    return chunks.slice(0, topK).map((chunk, i) => ({ chunk, score: 1 / (i + 1) }));
  }

  const docs = chunks.map((chunk) => {
    const terms = tokenize(chunk.text);
    const freq = new Map<string, number>();
    for (const t of terms) freq.set(t, (freq.get(t) ?? 0) + 1);
    return { chunk, freq, len: terms.length || 1 };
  });

  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  const N = docs.length;
  const k1 = 1.4;
  const b = 0.75;

  const idf = new Map<string, number>();
  for (const term of new Set(qTerms)) {
    let df = 0;
    for (const d of docs) {
      if (d.freq.has(term)) df += 1;
    }
    idf.set(term, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
  }

  const scored = docs.map((d) => {
    let score = 0;
    for (const term of qTerms) {
      const tf = d.freq.get(term) ?? 0;
      if (tf === 0) continue;
      const denom = tf + k1 * (1 - b + (b * d.len) / avgLen);
      score += (idf.get(term) ?? 0) * ((tf * (k1 + 1)) / denom);
    }
    return { chunk: d.chunk, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Reciprocal Rank Fusion over lexical + optional dense vector rankings.
 */
export function rankChunksHybrid(
  query: string,
  chunks: DocumentChunk[],
  queryEmbedding?: number[],
  topK = 5
): Array<{ chunk: DocumentChunk; score: number }> {
  const lexical = rankChunksLexical(query, chunks, Math.max(topK * 3, 12));
  const rrfScores = new Map<number, { chunk: DocumentChunk; score: number }>();
  const RRF_K = 60;

  lexical.forEach(({ chunk }, rank) => {
    const existing = rrfScores.get(chunk.chunkIndex) ?? { chunk, score: 0 };
    existing.score += 1 / (RRF_K + rank + 1);
    rrfScores.set(chunk.chunkIndex, existing);
  });

  if (queryEmbedding && queryEmbedding.length > 0) {
    const semantic = chunks
      .filter((c) => Array.isArray(c.embedding) && c.embedding.length === queryEmbedding.length)
      .map((chunk) => ({ chunk, sim: cosineSimilarity(queryEmbedding, chunk.embedding!) }))
      .sort((a, b) => b.sim - a.sim)
      .slice(0, Math.max(topK * 3, 12));

    semantic.forEach(({ chunk }, rank) => {
      const existing = rrfScores.get(chunk.chunkIndex) ?? { chunk, score: 0 };
      existing.score += 1.25 / (RRF_K + rank + 1);
      rrfScores.set(chunk.chunkIndex, existing);
    });
  }

  return Array.from(rrfScores.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Attempts to generate Gemini embeddings for a batch of texts. Returns null array on failure
 * so document ingestion/search always degrades smoothly to BM25 lexical retrieval.
 */
export async function embedTexts(texts: string[]): Promise<Array<number[] | undefined>> {
  if (!process.env.GEMINI_API_KEY || texts.length === 0) {
    return texts.map(() => undefined);
  }
  const ai = getGenAIClient();
  const model = process.env.GEMINI_EMBED_MODEL || "gemini-embedding-001";
  const out: Array<number[] | undefined> = [];

  for (let i = 0; i < texts.length; i += 16) {
    const batch = texts.slice(i, i + 16);
    try {
      const res = await ai.models.embedContent({
        model,
        contents: batch.map((t) => t.slice(0, 4000)),
        config: { outputDimensionality: 256 },
      });
      const embeddings = res.embeddings ?? [];
      for (let j = 0; j < batch.length; j++) {
        const vals = embeddings[j]?.values;
        out.push(Array.isArray(vals) && vals.length > 0 ? vals : undefined);
      }
    } catch {
      for (let j = 0; j < batch.length; j++) out.push(undefined);
    }
  }
  return out;
}
