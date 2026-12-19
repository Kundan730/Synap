import { NextRequest, NextResponse } from "next/server";
import { ThinkingLevel } from "@google/genai";
import { requireAuth } from "@/lib/auth";
import { GEMINI_MODEL, geminiGenerateText, getGeminiApiKey, stripCodeFences } from "@/lib/gemini";
import { guardApiRequestAsync, publicErrorMessage, readJsonBody } from "@/lib/security";

export const maxDuration = 30;

const NOTES_PROMPT = `You generate concise study notes from a tutoring conversation.

Output strict Markdown. Structure:
- A short overall heading (## Topic)
- A bulleted list of the most important facts, definitions, and rules covered
- Each bullet 1-2 lines max
- 8-15 bullets total (3-5 if short)

Output ONLY the markdown. No preamble.`;

const SUMMARY_PROMPT = `You write short narrative recaps of a tutoring session.

Output strict Markdown. 2-3 short paragraphs:
1. What was the topic and what was covered
2. Key insights or 'aha' moments
3. (optional) What the learner should review next

Be specific to the conversation — don't write generic content. Output ONLY the markdown. No preamble.`;

const MAX_MESSAGES = 400;
const MAX_TRANSCRIPT_CHARS = 30_000;

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "notes", limit: 20, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody<{
    mode?: unknown;
    messages?: unknown;
    topic?: unknown;
  }>(req);
  if (!bodyResult.ok) return bodyResult.response;

  try {
    if (!getGeminiApiKey()) {
      return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
    }
    const { mode, messages, topic } = bodyResult.data;

    if (mode !== "notes" && mode !== "summary") {
      return NextResponse.json({ error: "mode must be 'notes' or 'summary'" }, { status: 400 });
    }
    if (!Array.isArray(messages)) {
      return NextResponse.json({ error: "messages must be an array" }, { status: 400 });
    }

    const lines = messages
      .slice(-MAX_MESSAGES)
      .filter(
        (m): m is { role?: unknown; text: string } =>
          Boolean(m) &&
          typeof m === "object" &&
          typeof (m as { text?: unknown }).text === "string" &&
          (m as { text: string }).text.trim().length > 0
      )
      .map((m) => {
        const speaker = m.role === "user" ? "Student" : m.role === "ai" ? "Tutor" : "Speaker";
        return `${speaker}: ${m.text.trim().slice(0, 4000)}`;
      });

    // Keep the MOST RECENT 30k chars on long sessions (not the oldest prefix).
    const fullTranscript = lines.join("\n");
    const transcript =
      fullTranscript.length > MAX_TRANSCRIPT_CHARS
        ? fullTranscript.slice(-MAX_TRANSCRIPT_CHARS)
        : fullTranscript;

    if (!transcript.trim()) {
      return NextResponse.json({
        markdown: "_No conversation yet — start chatting with the AI tutor first._",
      });
    }

    const cleanTopic =
      typeof topic === "string" && topic.trim() ? topic.trim().slice(0, 160) : "General Learning";
    const userPrompt = `Topic: ${cleanTopic}\n\nConversation transcript:\n\n${transcript}`;

    const raw = await geminiGenerateText({
      prompt: userPrompt,
      systemInstruction: mode === "notes" ? NOTES_PROMPT : SUMMARY_PROMPT,
      model: GEMINI_MODEL,
      thinkingLevel: ThinkingLevel.LOW,
      temperature: 0.3,
      maxTokens: 1500,
      timeoutMs: 22_000,
    });

    const markdown = stripCodeFences(raw, "markdown");
    return NextResponse.json({ markdown });
  } catch (e) {
    console.error("/api/notes error:", e);
    return NextResponse.json(
      { error: publicErrorMessage(e, "Failed to generate notes") },
      { status: 500 }
    );
  }
}
