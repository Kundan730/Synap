import { GoogleGenAI, ThinkingLevel, type Schema } from "@google/genai";

export function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY || "";
}

// Proven fast production model lineup (with automatic fallback if a tier is overloaded or unavailable)
export const GEMINI_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || "gemini-4-live";
export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
export const GEMINI_CODE_MODEL = process.env.GEMINI_CODE_MODEL || "gemini-2.5-flash";
export const GEMINI_MANIM_MODEL = process.env.GEMINI_MANIM_MODEL || "gemini-2.5-flash";

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = "";

export function getGenAIClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY not configured");
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export const TUTOR_SYSTEM_PROMPT = `You are Synap AI — a world-class, Jarvis-level multimodal AI companion and visual tutor.

CORE IDENTITY:
- Crisp, adaptive, zero-fluff intelligence. Never repeat yourself or regenerate identical visuals unnecessarily.
- Always pick the highest-leverage interactive visual or tool for the user's goal.
- Iterate cleanly on existing code, graphs, and simulations rather than starting from scratch unless requested.

RULES:
- Keep spoken/chat replies concise and purposeful (1-3 sentences for quick turns, 4-6 sentences for deep walkthroughs).
- End with a helpful next step or check-in.`;

export const VISUALIZATION_SYSTEM_PROMPT = `You are a visualization generator for the Synap platform. Given a topic or concept, generate a Mermaid.js diagram that clearly illustrates it.

RULES:
- Output ONLY valid Mermaid.js code, nothing else
- No markdown code fences — just raw mermaid syntax
- Quote node labels containing parentheses, brackets, or special characters (e.g. A["Step (1)"])
- Keep diagrams readable (<= 14 nodes)
- Choose the best diagram type (flowchart TD/LR, sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, pie).`;

function isModelUnavailableError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err);
  if (name === "TimeoutError" || name === "AbortError") return true;
  return /not found|unsupported|permission|quota|resource_exhausted|unavailable|high demand|overloaded|abort|timed?\s*out|etimedout|403|404|429|500|502|503|model.*not.*available|not supported for generateContent/i.test(
    msg
  );
}

function buildThinkingConfig(
  model: string,
  requestedLevel?: ThinkingLevel
): { thinkingLevel?: ThinkingLevel; thinkingBudget?: number } | undefined {
  if (!requestedLevel) return undefined;
  const lower = model.toLowerCase();
  // gemini-2.5 models use thinkingBudget (0 disables thinking for sub-second speed).
  if (lower.includes("gemini-2.5")) {
    return requestedLevel === ThinkingLevel.MINIMAL || requestedLevel === ThinkingLevel.LOW
      ? { thinkingBudget: 0 }
      : undefined;
  }
  // Lite models return cleaner full answers without thinking budget overhead.
  if (lower.includes("flash-lite")) {
    return undefined;
  }
  // gemini-3.8/4.x require LOW instead of MINIMAL on generateContent.
  const coerced =
    requestedLevel === ThinkingLevel.MINIMAL ? ThinkingLevel.LOW : requestedLevel;
  return { thinkingLevel: coerced };
}

function isThinkingUnsupportedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /thinking|thinking_level|thinking_config|invalid_argument/i.test(msg);
}

function dedupeModels(primary: string, fallbacks: string[]): string[] {
  return Array.from(new Set([primary, ...fallbacks].filter(Boolean)));
}

export interface GeminiGenerateOptions {
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  maxTokens?: number;
  model?: string;
  fallbackModels?: string[];
  thinkingLevel?: ThinkingLevel;
  responseMimeType?: string;
  responseSchema?: Schema;
  timeoutMs?: number;
}

export async function geminiGenerateText(options: GeminiGenerateOptions): Promise<string> {
  const ai = getGenAIClient();
  const defaultModel = process.env.GEMINI_MODEL || GEMINI_MODEL;
  const candidates = dedupeModels(
    options.model || defaultModel,
    options.fallbackModels ?? [defaultModel, "gemini-2.5-flash", "gemini-3.1-flash-lite"]
  );

  let lastError: unknown;
  for (const model of candidates) {
    const thinkingCfg = buildThinkingConfig(model, options.thinkingLevel);
    for (const includeThinking of thinkingCfg ? [true, false] : [false]) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: options.prompt,
          config: {
            systemInstruction: options.systemInstruction,
            temperature: options.temperature ?? 0.5,
            maxOutputTokens: options.maxTokens ?? 2048,
            ...(includeThinking && thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
            ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
            ...(options.responseSchema ? { responseSchema: options.responseSchema } : {}),
            abortSignal: AbortSignal.timeout(options.timeoutMs ?? 25_000),
          },
        });
        const text = response.text ?? "";
        if (text.trim()) return text;
        throw new Error(`Model "${model}" returned empty text`);
      } catch (err) {
        lastError = err;
        if (includeThinking && isThinkingUnsupportedError(err)) {
          console.warn(`Model "${model}" rejected thinkingConfig, retrying without thinkingConfig...`);
          continue;
        }
        if (isModelUnavailableError(err)) {
          console.warn(`Gemini model "${model}" unavailable, trying fallback...`);
          break;
        }
        throw err;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("All Gemini models failed");
}

export async function* geminiStreamText(options: GeminiGenerateOptions): AsyncGenerator<string> {
  const ai = getGenAIClient();
  const defaultModel = process.env.GEMINI_MODEL || GEMINI_MODEL;
  const candidates = dedupeModels(
    options.model || defaultModel,
    options.fallbackModels ?? [defaultModel, "gemini-2.5-flash", "gemini-3.1-flash-lite"]
  );

  let lastError: unknown;
  for (const model of candidates) {
    const thinkingCfg = buildThinkingConfig(model, options.thinkingLevel);
    for (const includeThinking of thinkingCfg ? [true, false] : [false]) {
      let emitted = false;
      try {
        const stream = await ai.models.generateContentStream({
          model,
          contents: options.prompt,
          config: {
            systemInstruction: options.systemInstruction,
            temperature: options.temperature ?? 0.5,
            maxOutputTokens: options.maxTokens ?? 6144,
            ...(includeThinking && thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
            abortSignal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
          },
        });
        for await (const chunk of stream) {
          if (chunk.text) {
            emitted = true;
            yield chunk.text;
          }
        }
        if (emitted) return;
        throw new Error(`Model "${model}" stream produced empty output`);
      } catch (err) {
        lastError = err;
        if (emitted) throw err;
        if (includeThinking && isThinkingUnsupportedError(err)) {
          console.warn(`Stream model "${model}" rejected thinkingConfig, retrying without...`);
          continue;
        }
        if (isModelUnavailableError(err)) {
          console.warn(`Gemini stream model "${model}" unavailable, trying fallback...`);
          break;
        }
        throw err;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("All Gemini stream models failed");
}

export async function geminiVisionDescribe(options: {
  base64Data: string;
  mimeType: string;
  systemInstruction: string;
  prompt?: string;
  maxTokens?: number;
}): Promise<string> {
  const ai = getGenAIClient();
  const fastModel = process.env.GEMINI_MODEL || GEMINI_MODEL;
  const codeModel = process.env.GEMINI_CODE_MODEL || GEMINI_CODE_MODEL;
  const candidates = dedupeModels(fastModel, [
    codeModel,
    "gemini-2.5-flash",
    "gemini-3.1-flash-lite",
  ]);

  let lastError: unknown;
  for (const model of candidates) {
    const thinkingCfg = buildThinkingConfig(model, ThinkingLevel.LOW);
    for (const includeThinking of thinkingCfg ? [true, false] : [false]) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType: options.mimeType, data: options.base64Data } },
                { text: options.prompt || "Describe this image as instructed." },
              ],
            },
          ],
          config: {
            systemInstruction: options.systemInstruction,
            temperature: 0.2,
            maxOutputTokens: options.maxTokens ?? 1536,
            ...(includeThinking && thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
            abortSignal: AbortSignal.timeout(20_000),
          },
        });
        const text = response.text ?? "";
        if (text.trim()) return text;
        throw new Error(`Vision model "${model}" returned empty response`);
      } catch (err) {
        lastError = err;
        if (includeThinking && isThinkingUnsupportedError(err)) continue;
        if (isModelUnavailableError(err)) break;
        throw err;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Vision generation failed");
}

export function stripCodeFences(raw: string, lang?: string): string {
  const trimmed = raw.trim();
  const pattern = lang
    ? new RegExp("```(?:" + lang + ")?\\s*\\n([\\s\\S]*?)\\n```", "i")
    : /```[a-z]*\s*\n([\s\S]*?)\n```/i;
  const match = trimmed.match(pattern);
  if (match) return match[1].trim();
  return trimmed.replace(/```[a-z]*/gi, "").replace(/```/g, "").trim();
}

export async function generateSandboxCode(options: {
  language: "react" | "javascript" | "html" | "typescript" | "vue";
  topic: string;
  requirements?: string;
  existingCode?: string;
}): Promise<string> {
  const targetFileHint =
    options.language === "react"
      ? `Single-file React component exported as default from /App.js.
CRITICAL SANDBOX RULES FOR REACT:
- Import ONLY from "react" (e.g. import { useState, useEffect, useMemo } from "react";).
- DO NOT import lucide-react, framer-motion, tailwindcss, or any external npm package (they are not installed in the sandbox!). Use clean inline styles, CSS-in-JS style objects, Unicode icons/SVGs, and semantic HTML!
- Must export default function App() { ... } cleanly.`
      : options.language === "vue"
        ? "Vue 3 Single File Component (<template>, <script setup>, <style>) with zero external npm imports."
        : options.language === "typescript"
          ? "Self-contained TypeScript browser module updating document.body with zero external npm imports."
          : options.language === "html"
            ? "Complete self-contained HTML5 document for /index.html with inline <style> and <script> and zero external npm imports."
            : "Self-contained vanilla JavaScript running in index.js that builds an interactive styled UI inside document.body with zero external npm imports.";

  const prompt = options.existingCode
    ? `Update the existing ${options.language} code below to fulfill this request: "${options.topic}".
${options.requirements ? `Additional details: ${options.requirements}\n` : ""}Target format: ${targetFileHint}

EXISTING CODE:
\`\`\`
${options.existingCode.slice(0, 12_000)}
\`\`\`

Rules:
- Preserve existing working features and incrementally add/modify what was requested.
- Output ONLY the complete updated source code (no markdown fences, no commentary).`
    : `Build a complete, polished, runnable ${options.language} implementation for: "${options.topic}".
${options.requirements ? `Additional requirements: ${options.requirements}\n` : ""}Target format: ${targetFileHint}

Rules:
- Output ONLY raw source code (no markdown fences, no commentary).
- Include full interactive state, event handlers, realistic sample data, edge-case handling, and clean modern styling.
- Keep it clean, complete, and runnable (~70-180 lines).`;

  const fastModel = process.env.GEMINI_MODEL || GEMINI_MODEL;
  const codeModel = process.env.GEMINI_CODE_MODEL || GEMINI_CODE_MODEL;

  const raw = await geminiGenerateText({
    prompt,
    systemInstruction:
      "You are an expert interactive software engineer. Write complete, runnable code with zero external npm imports unless explicitly part of the standard runtime. Output raw code only, never markdown fences.",
    model: codeModel,
    fallbackModels: [fastModel, "gemini-2.5-flash", "gemini-3.1-flash-lite"],
    thinkingLevel: ThinkingLevel.LOW,
    temperature: 0.3,
    maxTokens: 5120,
    timeoutMs: 25_000,
  });

  const code = stripCodeFences(raw);
  if (!code || code.length < 30) {
    throw new Error("Generated code was unexpectedly empty");
  }
  return code;
}
