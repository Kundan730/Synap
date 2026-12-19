import crypto from "crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { ThinkingLevel, Type } from "@google/genai";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { GEMINI_MODEL, geminiGenerateText, getGeminiApiKey } from "@/lib/gemini";
import { chunkText, embedTexts } from "@/lib/rag";
import {
  guardApiRequestAsync,
  isSafeId,
  publicErrorMessage,
  sanitizeFilename,
} from "@/lib/security";

export const maxDuration = 60;

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_FOR_LLM = 60_000;
const MAX_TEXT_FOR_STORAGE = 200_000;
const MAX_CHUNKS_TO_EMBED = 48;
const MAX_CONCEPTS = 12;

const CONCEPT_SYSTEM_PROMPT = `You extract a study syllabus from raw document text.
Given the text of a PDF (lecture notes, textbook chapter, slide deck, etc.), extract:
- "title": short title for the document (<60 chars)
- "concepts": 3 to 12 concise concepts (2-6 words each) specific enough to teach in a single tutoring session (good: "Backpropagation Algorithm", bad: "Chapter 3").
If text is empty or gibberish, return title "Untitled" and empty concepts array.`;

function hasPdfMagicBytes(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-";
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "upload-post", limit: 15, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  try {
    if (!getGeminiApiKey()) {
      return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
    }

    const form = await req.formData();
    const entry = form.get("file");
    if (!(entry instanceof File)) {
      return NextResponse.json({ error: "No PDF file provided" }, { status: 400 });
    }
    const file = entry;
    if (file.size === 0 || file.size > MAX_PDF_BYTES) {
      return NextResponse.json(
        { error: `File size must be between 1 byte and ${MAX_PDF_BYTES} bytes` },
        { status: 413 }
      );
    }

    const safeName = sanitizeFilename(file.name);
    if (!safeName.toLowerCase().endsWith(".pdf")) {
      return NextResponse.json({ error: "Only .pdf files are accepted" }, { status: 400 });
    }
    if (file.type && file.type !== "application/pdf" && file.type !== "application/octet-stream") {
      return NextResponse.json({ error: "Invalid PDF MIME type" }, { status: 400 });
    }

    const pdfBytes = Buffer.from(await file.arrayBuffer());
    if (!hasPdfMagicBytes(pdfBytes)) {
      return NextResponse.json({ error: "File does not appear to be a valid PDF" }, { status: 400 });
    }

    const pdfParseModule = await import("pdf-parse/lib/pdf-parse.js");
    const pdfParse = (
      pdfParseModule as unknown as {
        default: (b: Buffer, opts?: { max?: number }) => Promise<{ text: string; numpages?: number }>;
      }
    ).default;

    let parseTimer: ReturnType<typeof setTimeout> | undefined;
    const parsed = await Promise.race([
      pdfParse(pdfBytes, { max: 120 }),
      new Promise<never>((_resolve, reject) => {
        parseTimer = setTimeout(() => reject(new Error("PDF parsing timed out")), 15_000);
      }),
    ]).finally(() => {
      if (parseTimer) clearTimeout(parseTimer);
    });

    const rawText = (parsed.text || "").trim();
    const truncated = rawText.length > MAX_TEXT_FOR_STORAGE;
    const fullText = rawText.slice(0, MAX_TEXT_FOR_STORAGE);
    const llmText = fullText.slice(0, MAX_TEXT_FOR_LLM);

    if (!fullText) {
      return NextResponse.json(
        { error: "Couldn't extract any text from this PDF (may be scanned image-only)." },
        { status: 422 }
      );
    }

    const raw = await geminiGenerateText({
      prompt: llmText,
      systemInstruction: CONCEPT_SYSTEM_PROMPT,
      model: GEMINI_MODEL,
      thinkingLevel: ThinkingLevel.LOW,
      temperature: 0.2,
      maxTokens: 1024,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          concepts: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["title", "concepts"],
      },
      timeoutMs: 25_000,
    });

    let parsedJson: { title?: string; concepts?: unknown } | null = null;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      const blob = raw.match(/\{[\s\S]*\}/);
      if (blob) {
        try {
          parsedJson = JSON.parse(blob[0]);
        } catch {
          // fall through
        }
      }
    }

    if (!parsedJson) {
      return NextResponse.json({ error: "Concept extraction failed" }, { status: 502 });
    }

    const title =
      typeof parsedJson.title === "string" && parsedJson.title.trim()
        ? parsedJson.title.trim().slice(0, 80)
        : safeName;
    const concepts = Array.isArray(parsedJson.concepts)
      ? parsedJson.concepts
          .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
          .slice(0, MAX_CONCEPTS)
      : [];

    const chunks = chunkText(fullText, 1400, 200);
    const uploadId = crypto.randomUUID();

    await query(
      `INSERT INTO uploads (id, owner_id, filename, size_bytes, pages, title, concepts, text, truncated, chunk_count, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, NOW())`,
      [
        uploadId,
        auth.session.uid,
        safeName,
        file.size,
        parsed.numpages ?? null,
        title,
        JSON.stringify(concepts),
        fullText,
        truncated,
        chunks.length,
      ]
    );

    if (chunks.length > 0) {
      for (let i = 0; i < chunks.length; i += 20) {
        const slice = chunks.slice(i, i + 20);
        const values: unknown[] = [];
        const placeholders = slice
          .map((text, j) => {
            const base = j * 5;
            values.push(uploadId, i + j, auth.session.uid, title, text);
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`;
          })
          .join(", ");
        await query(
          `INSERT INTO doc_chunks (upload_id, chunk_index, owner_id, title, text)
           VALUES ${placeholders}
           ON CONFLICT (upload_id, chunk_index) DO NOTHING`,
          values
        );
      }

      if (chunks.length <= MAX_CHUNKS_TO_EMBED) {
        after(async () => {
          try {
            const vectors = await embedTexts(chunks);
            for (let idx = 0; idx < vectors.length; idx++) {
              const emb = vectors[idx];
              if (!emb) continue;
              await query(
                `UPDATE doc_chunks SET embedding = $1::jsonb WHERE upload_id = $2 AND chunk_index = $3`,
                [JSON.stringify(emb), uploadId, idx]
              );
            }
          } catch {
            // BM25 lexical search remains available without embeddings
          }
        });
      }
    }

    return NextResponse.json({
      uploadId,
      title,
      concepts,
      filename: safeName,
      sizeBytes: file.size,
      pages: parsed.numpages ?? null,
      chunkCount: chunks.length,
    });
  } catch (error: unknown) {
    console.error("Upload API error:", error);
    return NextResponse.json(
      { error: publicErrorMessage(error, "Failed to process PDF upload") },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "upload-get", limit: 60, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  try {
    const id = req.nextUrl.searchParams.get("id");

    if (id) {
      if (!isSafeId(id)) {
        return NextResponse.json({ error: "Invalid upload id" }, { status: 400 });
      }
      const res = await query<{
        id: string;
        title: string;
        filename: string;
        size_bytes: number;
        pages: number | null;
        concepts: string[];
        text: string;
        created_at: Date;
      }>(
        `SELECT id, title, filename, size_bytes, pages, concepts, text, created_at
         FROM uploads WHERE id = $1 AND owner_id = $2 LIMIT 1`,
        [id, auth.session.uid]
      );
      const u = res.rows[0];
      if (!u) return NextResponse.json({ error: "Upload not found" }, { status: 404 });
      return NextResponse.json({
        upload: {
          id: u.id,
          title: u.title,
          filename: u.filename,
          sizeBytes: u.size_bytes,
          pages: u.pages ?? null,
          concepts: u.concepts ?? [],
          text: u.text ?? "",
          createdAt: u.created_at,
        },
      });
    }

    const res = await query<{
      id: string;
      title: string;
      filename: string;
      size_bytes: number;
      pages: number | null;
      concepts: string[];
      created_at: Date;
    }>(
      `SELECT id, title, filename, size_bytes, pages, concepts, created_at
       FROM uploads WHERE owner_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [auth.session.uid]
    );

    return NextResponse.json({
      uploads: res.rows.map((u) => ({
        id: u.id,
        title: u.title,
        filename: u.filename,
        sizeBytes: u.size_bytes,
        pages: u.pages ?? null,
        concepts: u.concepts ?? [],
        createdAt: u.created_at,
      })),
    });
  } catch (e) {
    console.error("Uploads list error:", e);
    return NextResponse.json({ error: publicErrorMessage(e, "Failed to list uploads") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "upload-delete", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const id = req.nextUrl.searchParams.get("id");
  if (!isSafeId(id)) {
    return NextResponse.json({ error: "Invalid upload id" }, { status: 400 });
  }

  try {
    const res = await query(`DELETE FROM uploads WHERE id = $1 AND owner_id = $2`, [
      id,
      auth.session.uid,
    ]);
    if (!res.rowCount) {
      return NextResponse.json({ error: "Upload not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("Upload delete error:", e);
    return NextResponse.json({ error: "Failed to delete upload" }, { status: 500 });
  }
}
