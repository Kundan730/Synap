import { NextRequest, NextResponse } from "next/server";
import { ThinkingLevel } from "@google/genai";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { GEMINI_MODEL, geminiGenerateText, getGeminiApiKey, stripCodeFences } from "@/lib/gemini";
import { guardApiRequestAsync, publicErrorMessage, readJsonBody } from "@/lib/security";

export const maxDuration = 30;

const MAX_MESSAGES = 400;
const MAX_TRANSCRIPT_CHARS = 24_000;

const recapSchema = z.object({
  covered: z.array(z.string().trim().min(1).max(240)).max(6),
  clearSoFar: z.array(z.string().trim().min(1).max(240)).max(4),
  reviewNext: z.array(z.string().trim().min(1).max(240)).max(4),
  practice: z
    .array(
      z.object({
        question: z.string().trim().min(1).max(360),
        hint: z.string().trim().max(240),
        answer: z.string().trim().min(1).max(500),
      })
    )
    .max(3),
  nextStep: z.string().trim().max(360),
});

const RECAP_PROMPT = `Create a useful end-of-session learning recap from this tutor transcript.

Return only one valid JSON object with exactly these keys:
{
  "covered": ["up to 6 concise concepts actually discussed"],
  "clearSoFar": ["up to 4 concepts the learner demonstrated understanding of"],
  "reviewNext": ["up to 4 specific gaps or concepts that would benefit from practice"],
  "practice": [{"question":"short practice question","hint":"small hint without giving the answer","answer":"correct concise answer"}],
  "nextStep": "one specific next action"
}

Rules:
- Base every claim on the transcript and the learner's stated goal.
- Mentioning a concept or hearing an explanation is not evidence that the learner understood it. If they did not demonstrate understanding, leave clearSoFar empty or include only what they actually explained or solved correctly.
- Keep the tone encouraging and specific. Do not invent a weakness; use an empty reviewNext array if none is evident.
- Include 2 or 3 short practice questions only when there is enough transcript context to make them relevant; otherwise return an empty practice array.
- Do not include markdown fences, extra prose, or unrequested keys.`;

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "learning-recap", limit: 12, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody<{
    goal?: unknown;
    topic?: unknown;
    messages?: unknown;
  }>(req);
  if (!bodyResult.ok) return bodyResult.response;

  try {
    if (!getGeminiApiKey()) {
      return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
    }

    const { goal, topic, messages } = bodyResult.data;
    if (!Array.isArray(messages)) {
      return NextResponse.json({ error: "messages must be an array" }, { status: 400 });
    }

    const lines = messages
      .slice(-MAX_MESSAGES)
      .filter(
        (message): message is { role: "user" | "ai"; text: string } =>
          Boolean(message) &&
          typeof message === "object" &&
          ((message as { role?: unknown }).role === "user" ||
            (message as { role?: unknown }).role === "ai") &&
          typeof (message as { text?: unknown }).text === "string" &&
          Boolean((message as { text: string }).text.trim())
      )
      .map((message) => `${message.role === "user" ? "Learner" : "Tutor"}: ${message.text.trim().slice(0, 3000)}`);

    const fullTranscript = lines.join("\n");
    const transcript =
      fullTranscript.length > MAX_TRANSCRIPT_CHARS
        ? fullTranscript.slice(-MAX_TRANSCRIPT_CHARS)
        : fullTranscript;
    if (!transcript.trim()) {
      return NextResponse.json({ error: "Start a conversation before creating a recap" }, { status: 400 });
    }

    const cleanGoal = typeof goal === "string" ? goal.trim().slice(0, 180) : "";
    const cleanTopic = typeof topic === "string" && topic.trim() ? topic.trim().slice(0, 160) : "General Learning";
    const raw = await geminiGenerateText({
      prompt: `Session topic: ${cleanTopic}\nLearning goal: ${cleanGoal || "Not specified"}\n\nTranscript:\n${transcript}`,
      systemInstruction: RECAP_PROMPT,
      model: GEMINI_MODEL,
      thinkingLevel: ThinkingLevel.LOW,
      temperature: 0.2,
      maxTokens: 1800,
      timeoutMs: 22_000,
    });

    const cleaned = stripCodeFences(raw, "json").trim();
    const jsonText = cleaned.startsWith("{") ? cleaned : cleaned.match(/\{[\s\S]*\}/)?.[0];
    if (!jsonText) throw new Error("The recap response was not valid JSON");
    const recap = recapSchema.parse(JSON.parse(jsonText));
    return NextResponse.json({ recap });
  } catch (error) {
    console.error("/api/learning/recap error:", error);
    return NextResponse.json(
      { error: publicErrorMessage(error, "Could not create a learning recap") },
      { status: 500 }
    );
  }
}
