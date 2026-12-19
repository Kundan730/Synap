import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { embedTexts, rankChunksHybrid, type DocumentChunk } from "@/lib/rag";
import { guardApiRequestAsync, isSafeId, publicErrorMessage, readJsonBody } from "@/lib/security";

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "rag-search", limit: 60, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody<{ uploadId?: unknown; query?: unknown; topK?: unknown }>(req);
  if (!bodyResult.ok) return bodyResult.response;

  const { uploadId, query: qText, topK } = bodyResult.data;
  if (!isSafeId(uploadId)) {
    return NextResponse.json({ error: "Valid uploadId is required" }, { status: 400 });
  }
  if (typeof qText !== "string" || !qText.trim() || qText.length > 500) {
    return NextResponse.json({ error: "Valid query is required" }, { status: 400 });
  }

  try {
    const res = await query<{ chunk_index: number; text: string; embedding: number[] | null }>(
      `SELECT chunk_index, text, embedding
       FROM doc_chunks WHERE owner_id = $1 AND upload_id = $2
       ORDER BY chunk_index ASC LIMIT 200`,
      [auth.session.uid, uploadId]
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ results: [] });
    }

    const chunks: DocumentChunk[] = res.rows.map((d) => ({
      chunkIndex: Number(d.chunk_index ?? 0),
      text: String(d.text ?? ""),
      embedding: Array.isArray(d.embedding) ? d.embedding : undefined,
    }));

    const hasEmbeddings = chunks.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0);
    const qEmb = hasEmbeddings ? (await embedTexts([qText.trim()]))[0] : undefined;
    const limit = Math.min(8, Math.max(1, Number(topK) || 4));
    const ranked = rankChunksHybrid(qText.trim(), chunks, qEmb, limit);

    return NextResponse.json({
      results: ranked.map((r) => ({
        chunkIndex: r.chunk.chunkIndex,
        text: r.chunk.text,
        score: Math.round(r.score * 1000) / 1000,
      })),
    });
  } catch (err) {
    console.error("RAG search error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Document search failed") },
      { status: 500 }
    );
  }
}
