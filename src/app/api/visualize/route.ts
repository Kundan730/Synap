import { createHash } from "crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { ThinkingLevel } from "@google/genai";
import { wrapAppletHtml } from "@/lib/appletWrap";
import { requireAuth } from "@/lib/auth";
import {
  GEMINI_CODE_MODEL,
  GEMINI_MODEL,
  VISUALIZATION_SYSTEM_PROMPT,
  geminiGenerateText,
  geminiStreamText,
  getGeminiApiKey,
} from "@/lib/gemini";
import { isPlausibleMermaidSyntax, sanitizeMermaidCode } from "@/lib/mermaidSanitize";
import { queryFast } from "@/lib/db";
import { guardApiRequestAsync, publicErrorMessage, readJsonBody } from "@/lib/security";

export const maxDuration = 60;

function cacheKey(type: string, topic: string, context?: string): string {
  const norm = `${type}:${topic.trim().toLowerCase()}:${(context || "").trim().slice(0, 1500)}`;
  return createHash("sha256").update(norm).digest("hex");
}

function buildAppletPrompt(topic: string, context?: string): string {
  return `Build a complete, self-contained, single-file HTML5 interactive canvas / simulation / visualizer for: "${topic}".
${context ? `Current context / iteration / bug-fix request: ${context.slice(0, 1400)}\n` : ""}
CRITICAL RULES:
- Output ONLY valid HTML starting with <!DOCTYPE html>. Zero markdown fences, zero explanations.
- Choose the best rendering technology for the task (ONLY use the exact allowed CDN URLs below, zero other external URLs!):
  - 3D Physics / Astronomy / Molecules / Geometry: Three.js r128:
    <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js"></script>
    Use standard <script> tags ONLY (never type="module" or import). Use procedural canvas textures and colors only — never fetch remote image textures.
  - 2D Simulations / Algorithms / Fractals / Particles / Games: HTML5 Canvas 2D or p5.js (https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.9.0/p5.min.js)
  - Data Charts / Dashboards: Chart.js (https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js)
  - General interactive UI / calculators / explainers / audio synths: clean HTML5 + CSS + Vanilla JS (zero external CDN needed!)
- Make it visually stunning (sleek dark HUD, smooth 60fps requestAnimationFrame, interactive controls/sliders/play-pause/reset/presets, crisp HUD legend).
- Fill the viewport cleanly: html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; overflow: hidden; background: #090d16; color: #f8fafc; font-family: system-ui, sans-serif; }
- Keep under 210 lines, complete, self-contained, and bug-free.`;
}

function scheduleVizCacheSave(key: string, kind: string, payload: Record<string, unknown>): void {
  after(async () => {
    try {
      await queryFast(
        `INSERT INTO viz_cache (key, kind, payload, created_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, created_at = NOW()`,
        [key, kind, JSON.stringify(payload)],
        900
      );
    } catch {
      // Cache write failure is non-fatal
    }
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "visualize", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody<{
    topic?: unknown;
    context?: unknown;
    type?: unknown;
    stream?: unknown;
  }>(req);
  if (!bodyResult.ok) return bodyResult.response;

  try {
    const { topic, context, type, stream } = bodyResult.data;

    if (!topic || typeof topic !== "string" || topic.trim().length === 0 || topic.length > 1000) {
      return NextResponse.json({ error: "Valid topic is required" }, { status: 400 });
    }
    if (!getGeminiApiKey()) {
      return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
    }

    const mode = type === "applet" ? "applet" : "mermaid";
    const ctxStr = typeof context === "string" ? context : undefined;
    const key = cacheKey(mode, topic, ctxStr);

    const cachedRes = await queryFast<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM viz_cache WHERE key = $1 AND created_at > NOW() - INTERVAL '7 days' LIMIT 1`,
      [key],
      600
    );
    const cachedPayload = cachedRes?.rows[0]?.payload;
    if (cachedPayload) {
      if (stream && mode === "applet") {
        const encoder = new TextEncoder();
        const body = encoder.encode(
          `data: ${JSON.stringify({ done: true, ...cachedPayload, cached: true })}\n\n`
        );
        return new Response(body, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
          },
        });
      }
      return NextResponse.json({ ...cachedPayload, cached: true });
    }

    if (mode === "applet") {
      const prompt = buildAppletPrompt(topic.trim(), ctxStr);
      const codeModel = process.env.GEMINI_CODE_MODEL || GEMINI_CODE_MODEL;
      const fastModel = process.env.GEMINI_MODEL || GEMINI_MODEL;

      if (stream) {
        const encoder = new TextEncoder();
        let closed = false;

        const readable = new ReadableStream({
          async start(controller) {
            let accumulated = "";
            let lastLineNotify = 0;

            const safeEnqueue = (chunk: string) => {
              if (closed || req.signal.aborted) return;
              try {
                controller.enqueue(encoder.encode(chunk));
              } catch {
                closed = true;
              }
            };

            try {
              for await (const delta of geminiStreamText({
                prompt,
                systemInstruction:
                  "You are an expert creative developer. Output ONLY complete, runnable HTML/JS applet code with zero markdown.",
                model: codeModel,
                fallbackModels: [fastModel, "gemini-2.5-flash", "gemini-3.1-flash-lite"],
                thinkingLevel: ThinkingLevel.LOW,
                temperature: 0.5,
                maxTokens: 6144,
                timeoutMs: 28_000,
              })) {
                if (closed || req.signal.aborted) return;
                accumulated += delta;
                const lines = accumulated.split("\n").length;
                if (lines - lastLineNotify >= 8) {
                  lastLineNotify = lines;
                  safeEnqueue(
                    `data: ${JSON.stringify({ progress: lines, chars: accumulated.length })}\n\n`
                  );
                }
              }

              // Validate raw LLM output length BEFORE wrapAppletHtml injects ~1.5 KB of bootScript.
              if (accumulated.trim().length < 120) {
                throw new Error("Applet output was incomplete");
              }

              const { html, cdnCount, blockedCdnCount, scriptCount } = wrapAppletHtml(accumulated);
              if (scriptCount === 0 && !/<(?:canvas|svg|div|button|input)\b/i.test(html)) {
                throw new Error("Applet contained no runnable content");
              }

              console.log(
                `✅ Applet streamed: ${html.length} chars, ${cdnCount} CDN(s) allowed, ${blockedCdnCount} blocked, ${scriptCount} script(s)`
              );
              const payload = { htmlCode: html, topic: topic.trim() };
              scheduleVizCacheSave(key, "applet", payload);
              safeEnqueue(`data: ${JSON.stringify({ done: true, ...payload })}\n\n`);
              if (!closed) {
                closed = true;
                controller.close();
              }
            } catch (err) {
              console.error("Applet stream error:", err);
              safeEnqueue(
                `data: ${JSON.stringify({ error: publicErrorMessage(err, "Applet generation failed") })}\n\n`
              );
              if (!closed) {
                closed = true;
                controller.close();
              }
            }
          },
          cancel() {
            closed = true;
          },
        });

        return new Response(readable, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          },
        });
      }

      const raw = await geminiGenerateText({
        prompt,
        systemInstruction:
          "You are an expert creative developer. Output ONLY complete, runnable HTML/JS applet code with zero markdown.",
        model: codeModel,
        fallbackModels: [fastModel, "gemini-2.5-flash", "gemini-3.1-flash-lite"],
        thinkingLevel: ThinkingLevel.LOW,
        temperature: 0.5,
        maxTokens: 6144,
        timeoutMs: 28_000,
      });

      if (raw.trim().length < 120) {
        return NextResponse.json({ error: "Applet output was incomplete" }, { status: 502 });
      }

      const { html, cdnCount, blockedCdnCount, scriptCount } = wrapAppletHtml(raw);
      console.log(
        `✅ Applet generated: ${html.length} chars, ${cdnCount} CDN(s) allowed, ${blockedCdnCount} blocked, ${scriptCount} script(s)`
      );
      const payload = { htmlCode: html, topic: topic.trim() };
      scheduleVizCacheSave(key, "applet", payload);
      return NextResponse.json(payload);
    }

    const prompt = ctxStr
      ? `Generate a Mermaid.js diagram for: "${topic.trim()}"\n\nAdditional context: ${ctxStr.slice(0, 1500)}`
      : `Generate a Mermaid.js diagram for: "${topic.trim()}"`;

    const rawText = await geminiGenerateText({
      prompt,
      systemInstruction: VISUALIZATION_SYSTEM_PROMPT,
      model: process.env.GEMINI_MODEL || GEMINI_MODEL,
      thinkingLevel: ThinkingLevel.LOW,
      temperature: 0.2,
      maxTokens: 1024,
      timeoutMs: 22_000,
    });

    const mermaid = sanitizeMermaidCode(rawText);
    if (!isPlausibleMermaidSyntax(mermaid)) {
      return NextResponse.json(
        { error: "Generated diagram syntax was invalid" },
        { status: 502 }
      );
    }

    const payload = { mermaid, topic: topic.trim() };
    scheduleVizCacheSave(key, "mermaid", payload);

    return NextResponse.json(payload);
  } catch (error: unknown) {
    console.error("Visualize API error:", error);
    return NextResponse.json(
      { error: publicErrorMessage(error, "Visualization generation failed") },
      { status: 500 }
    );
  }
}
