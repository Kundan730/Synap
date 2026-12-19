import crypto from "crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { ThinkingLevel } from "@google/genai";
import { requireAuth } from "@/lib/auth";
import { query, queryFast } from "@/lib/db";
import {
  GEMINI_CODE_MODEL,
  GEMINI_MANIM_MODEL,
  GEMINI_MODEL,
  geminiGenerateText,
  getGeminiApiKey,
  stripCodeFences,
} from "@/lib/gemini";
import { prevalidateManimCode } from "@/lib/manimValidate";
import { guardApiRequestAsync, isSafeId, publicErrorMessage, readJsonBody } from "@/lib/security";

export const maxDuration = 120;

const MAX_VIDEO_BYTES = 12 * 1024 * 1024;

const MANIM_SYSTEM_PROMPT = `You write short Manim (Python) scripts that render educational ANIMATIONS (mp4 videos).

CRITICAL — YOU MUST USE self.play() — NOT self.add():
- The script MUST contain at least 3 self.play(...) calls.
- Introduce every visible mobject via self.play(Create(obj)) or self.play(FadeIn(obj)) or self.play(Write(obj)).
- Define exactly ONE Scene subclass named Scene (literally "class Scene(Scene):").
- Start with: from manim import *
- Only use safe math/animation libraries (manim, numpy, math, random, itertools, functools, typing, collections, colorsys). Never use os, sys, subprocess, open, eval, exec, socket, urllib, or requests.
- Keep the script 20-55 lines, syntactically complete, and end construct() with self.wait(<seconds>).
- For math, use MathTex with raw strings and valid LaTeX (e.g. MathTex(r"\\frac{a}{b}")).
- Output ONLY valid Python code, no markdown fences or commentary.`;

async function storeVideoInPostgres(buffer: Buffer, ownerId: string): Promise<string> {
  const id = crypto.randomBytes(12).toString("hex");
  await query(
    `INSERT INTO manim_videos (id, owner_id, content_type, size_bytes, data, created_at)
     VALUES ($1, $2, 'video/mp4', $3, $4, NOW())`,
    [id, ownerId, buffer.byteLength, buffer]
  );
  return id;
}

async function generateAndRenderManim(topic: string, ownerId: string): Promise<{
  videoUrl: string;
  cached?: boolean;
  sizeBytes?: number;
}> {
  const modalUrl = process.env.MODAL_MANIM_URL!;
  const modalToken = process.env.MODAL_MANIM_TOKEN!;
  const cacheKey = crypto
    .createHash("sha256")
    .update(`manim:${topic.trim().toLowerCase()}`)
    .digest("hex");

  const cachedRes = await queryFast<{ payload: { videoFileId?: string; videoDataUrl?: string; sizeBytes?: number } }>(
    `SELECT payload FROM viz_cache WHERE key = $1 AND created_at > NOW() - INTERVAL '7 days' LIMIT 1`,
    [cacheKey],
    600
  );
  const cachedPayload = cachedRes?.rows[0]?.payload;
  if (cachedPayload?.videoFileId) {
    return {
      videoUrl: `/api/manim/video/${cachedPayload.videoFileId}`,
      cached: true,
      sizeBytes: cachedPayload.sizeBytes,
    };
  }
  if (cachedPayload?.videoDataUrl) {
    return { videoUrl: cachedPayload.videoDataUrl, cached: true };
  }

  const generateCode = async (hint?: string): Promise<string> => {
    const prompt = hint
      ? `Previous attempt failed validation or render with: ${hint}\n\nWrite a clean, shorter, complete Manim scene explaining: "${topic}". End with self.wait().`
      : `Write a tight, educational Manim scene (~10s animation) explaining: "${topic}".`;

    const raw = await geminiGenerateText({
      prompt,
      systemInstruction: MANIM_SYSTEM_PROMPT,
      model: process.env.GEMINI_MANIM_MODEL || GEMINI_MANIM_MODEL,
      fallbackModels: [GEMINI_CODE_MODEL, GEMINI_MODEL, "gemini-2.5-flash", "gemini-3.1-flash-lite"],
      thinkingLevel: ThinkingLevel.LOW,
      temperature: 0.2,
      maxTokens: 3072,
      timeoutMs: 18_000,
    });

    return stripCodeFences(raw, "python");
  };

  const callModal = async (
    code: string,
    timeoutMs: number
  ): Promise<
    | { ok: true; videoBuffer: Buffer; sizeBytes: number }
    | { ok: false; diagnostic: string; status: number }
  > => {
    const modalRes = await fetch(modalUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${modalToken}`,
      },
      body: JSON.stringify({ code, scene_name: "Scene", quality: "l" }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!modalRes.ok) {
      let diagnostic = `Render server returned HTTP ${modalRes.status}`;
      try {
        const errJson = (await modalRes.json()) as { diagnostic?: string; error?: string };
        if (errJson.diagnostic) diagnostic = errJson.diagnostic.slice(0, 300);
        else if (errJson.error) diagnostic = errJson.error.slice(0, 200);
      } catch {
        // ignore non-JSON body
      }
      return { ok: false, status: modalRes.status, diagnostic };
    }

    const result = (await modalRes.json()) as { video_b64?: string; error?: string };
    if (!result.video_b64 || result.error) {
      return { ok: false, status: 500, diagnostic: result.error || "Missing video output" };
    }

    const videoBuffer = Buffer.from(result.video_b64, "base64");
    if (videoBuffer.byteLength === 0 || videoBuffer.byteLength > MAX_VIDEO_BYTES) {
      return { ok: false, status: 413, diagnostic: "Rendered video exceeded size limit" };
    }
    return { ok: true, videoBuffer, sizeBytes: videoBuffer.byteLength };
  };

  let code = await generateCode();
  let precheckErr = prevalidateManimCode(code);
  if (precheckErr) {
    code = await generateCode(precheckErr);
    precheckErr = prevalidateManimCode(code);
    if (precheckErr) {
      throw new Error(`Manim script validation failed: ${precheckErr}`);
    }
  }

  let outcome = await callModal(code, 38_000);
  if (!outcome.ok) {
    const retryCode = await generateCode(outcome.diagnostic);
    const retryCheck = prevalidateManimCode(retryCode);
    if (retryCheck) {
      throw new Error(`Manim retry failed validation: ${retryCheck}`);
    }
    outcome = await callModal(retryCode, 25_000);
  }

  if (!outcome.ok) {
    throw new Error(`Manim render failed: ${outcome.diagnostic}`);
  }

  try {
    const fileId = await storeVideoInPostgres(outcome.videoBuffer, ownerId);
    await queryFast(
      `INSERT INTO viz_cache (key, kind, payload, created_at)
       VALUES ($1, 'manim', $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, created_at = NOW()`,
      [cacheKey, JSON.stringify({ videoFileId: fileId, topic, sizeBytes: outcome.sizeBytes })],
      900
    );
    return { videoUrl: `/api/manim/video/${fileId}`, sizeBytes: outcome.sizeBytes };
  } catch {
    return {
      videoUrl: `data:video/mp4;base64,${outcome.videoBuffer.toString("base64")}`,
      sizeBytes: outcome.sizeBytes,
    };
  }
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "manim-status", limit: 120, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const jobId = req.nextUrl.searchParams.get("jobId");
  if (!isSafeId(jobId)) {
    return NextResponse.json({ error: "Invalid jobId" }, { status: 400 });
  }

  try {
    const res = await query<{
      job_id: string;
      status: string;
      topic: string;
      video_url: string | null;
      error: string | null;
      cached: boolean;
    }>(
      `SELECT job_id, status, topic, video_url, error, cached
       FROM manim_jobs WHERE job_id = $1 AND owner_id = $2 LIMIT 1`,
      [jobId, auth.session.uid]
    );
    const job = res.rows[0];
    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }
    return NextResponse.json({
      jobId: job.job_id,
      status: job.status,
      topic: job.topic,
      videoUrl: job.video_url ?? null,
      error: job.error ?? null,
      cached: Boolean(job.cached),
    });
  } catch (err) {
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to check Manim job status") },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "manim", limit: 10, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody<{ topic?: unknown; async?: unknown }>(req);
  if (!bodyResult.ok) return bodyResult.response;

  const topic = typeof bodyResult.data.topic === "string" ? bodyResult.data.topic.trim() : "";
  const useAsync = Boolean(bodyResult.data.async);

  if (!topic || topic.length > 600) {
    return NextResponse.json({ error: "Valid topic is required" }, { status: 400 });
  }
  if (!getGeminiApiKey()) {
    return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
  }
  if (!process.env.MODAL_MANIM_URL || !process.env.MODAL_MANIM_TOKEN) {
    return NextResponse.json(
      { error: "MODAL_MANIM_URL or MODAL_MANIM_TOKEN is not configured" },
      { status: 500 }
    );
  }

  if (useAsync) {
    const jobId = crypto.randomBytes(12).toString("hex");
    const inserted = await queryFast(
      `INSERT INTO manim_jobs (job_id, owner_id, topic, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'rendering', NOW(), NOW())`,
      [jobId, auth.session.uid, topic],
      1000
    );
    if (inserted) {
      after(async () => {
        try {
          const result = await generateAndRenderManim(topic, auth.session.uid);
          await query(
            `UPDATE manim_jobs SET status = 'ready', video_url = $1, cached = $2, size_bytes = $3, updated_at = NOW()
             WHERE job_id = $4`,
            [result.videoUrl, Boolean(result.cached), result.sizeBytes ?? null, jobId]
          );
        } catch (err) {
          await query(
            `UPDATE manim_jobs SET status = 'error', error = $1, updated_at = NOW()
             WHERE job_id = $2`,
            [publicErrorMessage(err, "Manim render failed"), jobId]
          ).catch(() => {});
        }
      });

      return NextResponse.json({ jobId, status: "rendering", topic }, { status: 202 });
    }
  }

  try {
    const result = await generateAndRenderManim(topic, auth.session.uid);
    return NextResponse.json({
      topic,
      videoUrl: result.videoUrl,
      videoDataUrl: result.videoUrl,
      cached: Boolean(result.cached),
    });
  } catch (err) {
    console.error("Manim API error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Manim rendering failed") },
      { status: 502 }
    );
  }
}
