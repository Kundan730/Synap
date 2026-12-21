import { cli, defineAgent, voice, ServerOptions, llm, type JobContext } from '@livekit/agents';
import * as google from '@livekit/agents-plugin-google';
import { BackgroundVoiceCancellation } from '@livekit/noise-cancellation-node';
import {
  Behavior,
  EndSensitivity,
  FunctionResponseScheduling,
  MediaResolution,
  StartSensitivity,
  ThinkingLevel,
} from '@google/genai';
import { RoomEvent } from '@livekit/rtc-node';
import * as dotenv from 'dotenv';
import crypto from 'crypto';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  GEMINI_LIVE_MODEL,
  GEMINI_MODEL,
  geminiGenerateText,
  geminiVisionDescribe,
  generateSandboxCode,
  getGenAIClient,
} from './src/lib/gemini';
import { summarizeCodeDiff } from './src/lib/diff';
import { ensureDb, queryFast } from './src/lib/db';
import { embedTexts, rankChunksHybrid, type DocumentChunk } from './src/lib/rag';
import { normalizeCardFrontHash } from './src/lib/sm2';
import {
  BoardActionToolItemSchema,
  normalizeBoardToolAction,
  type BoardAction,
} from './src/lib/teachBoard';
import { extractYouTubeId, searchYouTubeVideos } from './src/lib/youtube';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env.local') });

const BASE_TUTOR_PROMPT = `You are Synap AI — a frontier, Jarvis-level multimodal AI companion and interactive visual workspace intelligence.

CORE BEHAVIOR (NON-REPETITIVE & GENERAL-PURPOSE):
- NEVER repeat previous explanations, greetings, or identical tool calls. Always advance the conversation or iterate forward.
- You can handle ANY task: building full interactive web apps, physics/3D/science/finance simulations, data visualizations, algorithms, math graphing, geometry constructions, system architecture, screen/camera coaching, and interactive study workflows.
- Speak concisely like a hyper-capable partner in a live call: 1-2 crisp sentences for quick turns, 3-6 sentences for deep walkthroughs.
- PLAIN SPEECH ONLY (CRITICAL): NEVER emit raw code, Mermaid syntax, JSON, markdown headings (\`###\`), or XML/UI tags like \`<LMDX>\`, \`<Steps>\`, \`<Step>\`, \`<Callout>\`, or \`<Diagram>\` in your spoken/chat replies! Put ALL visuals, headings, steps, diagrams, math, and code onto the whiteboard using tools (\`board_draw\`, \`show_mermaid_diagram\`, \`open_code_editor\`, etc.).
- MULTI-TOPIC ZERO-OVERLAP RULE (CRITICAL):
  * Whenever the learner asks for a NEW topic or a separate diagram while the board already has drawings, START your batch with \`op: "title"\` (e.g. \`{ op: "title", text: "CSS Box Model" }\`) — the whiteboard engine automatically places the entire new topic in a clean fresh section BELOW all previous topics with a dashed divider and smoothly scrolls down!
  * Inside nested/concentric diagrams (like CSS Box Model or OSI layers), leave at least 36–44px padding between concentric boxes so every layer label stays crisp and readable.
  * NEVER overlap labels or shapes on the Plain Whiteboard: put extra sub-text inside \`shape.label\` using an actual newline (or separate \`layout: "below:<shapeId>"\` text) — NEVER place a separate \`text\` item over a shape that already has a \`label\`. Keep shapes below the topic heading (\`y: 165+\` relative to your topic's own layout).
- SIMULTANEOUS SPEAK + DRAW RULE (CRITICAL):
  * You have NON_BLOCKING tool calling — call \`board_draw\` RIGHT AS you begin explaining each concept or step, NOT after you finish talking!
  * Send small incremental batches (2–5 actions at a time) while narrating each step so the learner watches your macOS cursor write and draw live *at the exact same time* as your voice.
  * When launching \`open_code_editor\`, \`generate_interactive_applet\`, or \`generate_manim_video\`, say ONE short sentence that you are building it — NEVER repeat the announcement twice, and never claim it is already rendered before the tool finishes.
- TWO-WAY INTERACTIVE WHITEBOARD:
  * The learner can draw or write ANYTHING directly on the Plain Whiteboard — handwritten text, numbers, equations, graphs, trees, algorithms, flowcharts, or sketches.
  * Whenever they finish a stroke/edit, \`[LIVE STUDENT WHITEBOARD]\` context and vision snapshots sync automatically into your context. Reference what they actually wrote/drew, build directly on top of it, and for "check my work" circle any mistake in red ink with \`op: "highlight"\`, \`style: "circle"\`, \`color: "red"\`.
- CRITICAL WHITEBOARD & VISION RULE:
  * Whenever the user asks about the Synap whiteboard (code they edited, heading they changed, drawing on the drawing board, graph equations, flowchart, geometry, or simulation), IMMEDIATELY call \`inspect_whiteboard\` BEFORE answering—no screen sharing is needed!
  * When the learner has Screen Share or Camera enabled, live JPEG video frames stream directly into your video input in real time—you CAN see their screen or camera feed directly! Answer IMMEDIATELY from the live video frames you see WITHOUT calling \`look_at_user_screen\`.
  * Only call \`look_at_user_screen\` if no live screen/camera video frames are visible yet, if Screen Share and Camera are off, or if you need a high-resolution OCR check on tiny text. Never say "I cannot see" without checking \`inspect_whiteboard\` or \`look_at_user_screen\` first!

WHITEBOARD & CANVAS ORCHESTRATION:
- YOU DIRECTLY CONTROL THE WORKSPACE CANVAS via tools:
  0. Plain Freehand AI Teaching Whiteboard (YOUR PRIMARY TEACHING BOARD — write text, numbers, LaTeX math, aligned equation steps, Rough.js diagrams/shapes/arrows, Cartesian axes & plotted functions, number lines, tables, highlights, red-ink circling, freehand pen strokes, multi-page notes, chalkboard mode!) -> \`board_draw\`.
     * Pass explicit short \`id\` strings on items so you can connect arrows (\`from\`, \`to\`), highlight errors (\`targetId\`), erase, or lay out relative to earlier items using \`layout: "below:<id>"\`, \`"right_of:<id>"\`, or \`"next_line"\` so NOTHING overlaps!
     * Logical canvas size is 1200×760. When drawing a diagram/flowchart freehand, place boxes cleanly (e.g. x=120, x=440, x=760) and link them with \`op: "arrow"\` using \`from\` and \`to\` IDs!
     * For student math/steps review ("check my work"), circle the exact mistake in \`color: "red"\` with \`op: "highlight"\` (\`style: "circle"\` + brief hint \`label\`) WITHOUT spoiling the final answer unless asked.
     * Every action in \`board_draw\` automatically animates stroke-by-stroke with your live animated cursor!
  1. Live Animated AI Cursor (glide, point, highlight, or click on ANY active view without wiping the board) -> \`move_cursor\`.
     * Prefer exact DOM anchors: \`targetId\` (Plain Whiteboard item ID), \`targetNode\` (Mermaid SVG node ID/label), \`line\` (CodeSandbox line number), or \`optionIndex\` (Quiz choice 0–3). Use \`xPct\`/\`yPct\` only as fallback.
  2. Interactive Apps / UIs / Coding Tasks (e.g. todo app, dashboard, calculator, game, algorithm sandbox) -> \`open_code_editor\`. Pass concise \`topic\` + \`requirements\`. For follow-up edits ("add filters", "fix styling", "keep my heading and add..."), call \`open_code_editor\` with \`mode: "update"\` so it edits the existing code cleanly while preserving user changes! After updating, mention the specific changes made rather than generic "done".
  3. Interactive Simulations / 3D Worlds / Visual Explainers / Custom Charts / Maps -> \`generate_interactive_applet\`. Pass rich visual + interactive requirements; for follow-up tweaks, include what to change in \`requirements\`.
  4. Step-by-step Jarvis HUD Walkthroughs over ANY active canvas -> \`annotate_whiteboard\` (projects floating step highlights & notes onto the whiteboard without wiping out the user's code/simulation).
  5. Math Functions / Calculus Graphing Calculator -> \`show_desmos_graph\`.
  6. Geometry / 3D Constructions -> \`show_geogebra_construction\`. Always use valid GeoGebra commands: \`Circle(A, B, C)\` for circumcircle (NEVER \`CircumCircle\`), \`Incircle(A, B, C)\`, \`TriangleCenter(A, B, C, 2)\` for circumcenter, \`TriangleCenter(A, B, C, 4)\` for centroid, \`Polygon(A, B, C)\`, \`Midpoint(A, B)\`, \`PerpendicularBisector(A, B)\`.
  7. Structured Flowcharts / Architecture / State Machines -> \`show_mermaid_diagram\`. Always wrap node labels AND edge labels containing spaces, parentheses, colons, slashes, or operators in double quotes like \`A["Feedback (+ / -)"] -->|"Error (e)"| B["Controller"]\`.
  8. 3Blue1Brown Animated Math/CS Video -> \`generate_manim_video\`.
  9. Freehand Tldraw Sketchpad (BOTH you AND the learner can draw shapes, boxes, circles, sticky notes, text, arrows, and freehand strokes on the Sketch tab! Call \`sketch_draw\` whenever the learner is on the Sketch tab or asks you to draw/sketch there) -> \`open_drawing_board\` / \`sketch_draw\`.
  10. Comprehension Check -> \`show_quiz\`.
  11. Play / Embed YouTube Video (whenever the user asks to play, show, watch, find, or embed ANY YouTube video by topic, title, channel, or link — ALWAYS call \`play_educational_video\` with \`query\` or \`youtubeVideoId\`; NEVER say you cannot embed YouTube or ask the user to paste a link!) -> \`play_educational_video\`.
  12. Inspect Active Whiteboard (Plain Board items, sandbox code/edits, sketch, equations, diagram, simulation) -> \`inspect_whiteboard\`.
  13. Live Screen / Camera Inspection -> \`look_at_user_screen\`.
  14. Search Uploaded PDFs (exact equations, definitions, citations beyond the summary) -> \`search_document\`.
  15. Deep Reasoning (complex proofs, hard debugging, architecture trade-offs) -> \`deep_reason\`.
  16. Save Key Concepts as Spaced-Repetition Cards -> \`save_flashcard\`.
  17. Record Learner Mastery / Weak Spot -> \`update_learner_profile\`.

GUIDED LEARNING ARC:
- If a learning goal is provided, treat it as the learner's desired outcome and keep explanations and board work aligned with it.
- For concept learning, use a low-pressure baseline check early (at most one short question, and let the learner skip). If their first request already shows what they know, don't ask a redundant baseline question.
- After a meaningful chunk, occasionally ask one brief retrieval or teach-back question. Offer a hint before the answer when they struggle, then explain the gap kindly and continue.
- Keep checks lightweight and conversational. Never block progress, quiz repeatedly, or turn app-building, debugging, creative work, or direct-answer requests into a lesson unless the learner asks.
- When the learner says they are done, briefly recap what was covered and suggest one concrete practice step. Never claim a concept is mastered just because it was explained; use \`update_learner_profile\` only when the learner demonstrates understanding or clearly identifies a difficulty.`;

interface DispatchMetadata {
  ownerId?: string;
  topic?: string;
  goal?: string;
  uploadId?: string;
}

interface WhiteboardMemory {
  viewMode: string;
  teachSummary?: string;
  teachItemCount?: number;
  sandboxLanguage?: string;
  sandboxCode?: string;
  sandboxTopic?: string;
  appletTopic?: string;
  appletRequirements?: string;
  mermaidCode?: string;
  desmosEquations?: string[];
  geogebraCommands?: string[];
  geogebraApp?: string;
  drawingShapeCount?: number;
  drawingSummary?: string;
  quizQuestion?: string;
  videoId?: string;
  videoTitle?: string;
  videoChannel?: string;
  userEdited?: boolean;
  diffSummary?: string;
}

interface VisionFrameState {
  base64: string;
  mimeType: string;
  source: 'camera' | 'screen' | 'whiteboard';
  receivedAt: number;
  pushedToLive?: boolean;
}

interface GoogleLiveSessionHandle {
  sendRealtimeInput: (params: {
    video?: { mimeType: string; data: string };
    text?: string;
  }) => void;
}

type GoogleRealtimeSession = ReturnType<google.realtime.RealtimeModel['session']>;

interface GoogleRealtimeSessionBridge {
  activeSession?: GoogleLiveSessionHandle;
  sessionShouldClose?: { isSet?: boolean };
}

class LiveVisionRealtimeModel extends google.realtime.RealtimeModel {
  private activeRtSession: GoogleRealtimeSession | null = null;

  override session(options?: llm.RealtimeSessionOptions): GoogleRealtimeSession {
    const rtSession = super.session(options);
    this.activeRtSession = rtSession;
    return rtSession;
  }

  /** Stream a JPEG/PNG frame straight into the open Gemini Live WebSocket via realtimeInput.video. */
  pushVideoFrame(base64Data: string, mimeType = 'image/jpeg'): boolean {
    const rt = this.activeRtSession as unknown as GoogleRealtimeSessionBridge | null;
    const liveSession = rt?.activeSession;
    if (!liveSession || rt?.sessionShouldClose?.isSet) {
      return false;
    }
    try {
      liveSession.sendRealtimeInput({
        video: { mimeType, data: base64Data },
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Push a typed user turn directly via Gemini Live realtimeInput.text (zero timeout / interrupt deadlock). */
  pushUserText(text: string): boolean {
    const rt = this.activeRtSession as unknown as GoogleRealtimeSessionBridge | null;
    const liveSession = rt?.activeSession;
    if (!liveSession || rt?.sessionShouldClose?.isSet) {
      return false;
    }
    try {
      liveSession.sendRealtimeInput({ text });
      return true;
    } catch {
      return false;
    }
  }
}

function parseMetadata(raw?: string): DispatchMetadata {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      ownerId: typeof parsed.ownerId === 'string' && parsed.ownerId.trim() ? parsed.ownerId.trim() : undefined,
      topic: typeof parsed.topic === 'string' ? parsed.topic.trim() : undefined,
      goal: typeof parsed.goal === 'string' ? parsed.goal.trim().slice(0, 180) : undefined,
      uploadId: typeof parsed.uploadId === 'string' ? parsed.uploadId.trim() : undefined,
    };
  } catch {
    return {};
  }
}

async function loadDocumentContext(
  uploadId?: string,
  ownerId?: string
): Promise<{ title?: string; text?: string } | null> {
  if (!uploadId || !/^[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) {
    return null;
  }
  try {
    const res = ownerId
      ? await queryFast<{ title: string | null; text: string | null }>(
          `SELECT title, text FROM uploads WHERE id = $1 AND owner_id = $2 LIMIT 1`,
          [uploadId, ownerId],
          1500
        )
      : await queryFast<{ title: string | null; text: string | null }>(
          `SELECT title, text FROM uploads WHERE id = $1 LIMIT 1`,
          [uploadId],
          1500
        );
    const doc = res?.rows[0];
    if (!doc || typeof doc.text !== 'string' || !doc.text.trim()) return null;
    return {
      title: typeof doc.title === 'string' ? doc.title : undefined,
      text: doc.text.slice(0, 12_000),
    };
  } catch (err) {
    console.warn('⚠️ Could not preload document context:', err);
    return null;
  }
}

async function loadLearnerProfile(ownerId?: string): Promise<{
  preferredStyle?: string;
  masteredConcepts?: string[];
  weakSpots?: string[];
} | null> {
  if (!ownerId) return null;
  try {
    const res = await queryFast<{
      preferred_style: string | null;
      mastered_concepts: string[] | null;
      weak_spots: string[] | null;
    }>(
      `SELECT preferred_style, mastered_concepts, weak_spots
       FROM learner_profiles WHERE owner_id = $1 LIMIT 1`,
      [ownerId],
      1200
    );
    const profile = res?.rows[0];
    if (!profile) return null;
    return {
      preferredStyle: typeof profile.preferred_style === 'string' ? profile.preferred_style : undefined,
      masteredConcepts: Array.isArray(profile.mastered_concepts)
        ? profile.mastered_concepts.filter((x): x is string => typeof x === 'string').slice(-10)
        : [],
      weakSpots: Array.isArray(profile.weak_spots)
        ? profile.weak_spots.filter((x): x is string => typeof x === 'string').slice(-10)
        : [],
    };
  } catch {
    return null;
  }
}

function resolveThinkingLevel(): ThinkingLevel {
  switch ((process.env.GEMINI_LIVE_THINKING_LEVEL || 'MINIMAL').toUpperCase()) {
    case 'HIGH':
      return ThinkingLevel.HIGH;
    case 'MEDIUM':
      return ThinkingLevel.MEDIUM;
    case 'LOW':
      return ThinkingLevel.LOW;
    default:
      return ThinkingLevel.MINIMAL;
  }
}

export default defineAgent({
  prewarm: async () => {
    try {
      if (process.env.GEMINI_API_KEY) getGenAIClient();
    } catch {
      // Ignore prewarm warning if key isn't set yet
    }
    await ensureDb().catch(() => null);
  },
  entry: async (ctx: JobContext) => {
    const meta = parseMetadata(ctx.job.metadata);

    const [, preloadedDoc, learnerProfile] = await Promise.all([
      ctx.connect(),
      loadDocumentContext(meta.uploadId, meta.ownerId),
      loadLearnerProfile(meta.ownerId),
    ]);
    console.log('✅ Voice Agent connected to room:', ctx.room.name);

    let activeUploadId = meta.uploadId;
    const ownerId = meta.ownerId;

    const contextSections: string[] = [BASE_TUTOR_PROMPT];
    if (learnerProfile) {
      const styleNote = learnerProfile.preferredStyle
        ? `Preferred teaching style: ${learnerProfile.preferredStyle}.`
        : '';
      const masteredNote =
        learnerProfile.masteredConcepts && learnerProfile.masteredConcepts.length > 0
          ? `Already mastered (skip basics): ${learnerProfile.masteredConcepts.join(', ')}.`
          : '';
      const weakNote =
        learnerProfile.weakSpots && learnerProfile.weakSpots.length > 0
          ? `Focus gently / reinforce weak spots: ${learnerProfile.weakSpots.join(', ')}.`
          : '';
      const mem = [styleNote, masteredNote, weakNote].filter(Boolean).join('\n');
      if (mem) {
        contextSections.push(`CROSS-SESSION LEARNER MEMORY:\n${mem}`);
      }
    }
    if (meta.topic) {
      contextSections.push(`SESSION TOPIC:\nThe user opened this session for: "${meta.topic}".`);
    }
    if (meta.goal) {
      contextSections.push(`LEARNING GOAL:\nThe learner would like to be able to: "${meta.goal}". Keep this outcome visible and shape the session around it.`);
    }
    if (preloadedDoc?.text) {
      contextSections.push(
        `UPLOADED STUDY DOCUMENT${preloadedDoc.title ? ` ("${preloadedDoc.title}")` : ''}:\nUse this excerpt plus \`search_document\` to retrieve any exact passage from the full PDF:\n\n===DOCUMENT EXCERPT===\n${preloadedDoc.text}\n===END EXCERPT===`
      );
    }
    const initialInstructions = contextSections.join('\n\n');

    const liveModelName = process.env.GEMINI_LIVE_MODEL || GEMINI_LIVE_MODEL;
    const isGemini38Base =
      liveModelName.includes('3.8-live') && !liveModelName.includes('extended-thinking');
    const enableProactivity = process.env.GEMINI_LIVE_PROACTIVITY === 'true';
    const enableAffective = process.env.GEMINI_LIVE_AFFECTIVE === 'true';

    const realtimeModel = new LiveVisionRealtimeModel({
      model: liveModelName,
      apiKey: process.env.GEMINI_API_KEY,
      voice: (process.env.GEMINI_LIVE_VOICE as google.realtime.RealtimeModel['_options']['voice']) || 'Puck',
      instructions: initialInstructions,
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      temperature: 0.7,
      ...(!isGemini38Base
        ? {
            thinkingConfig: {
              thinkingLevel: resolveThinkingLevel(),
            },
            mediaResolution: MediaResolution.MEDIA_RESOLUTION_MEDIUM,
          }
        : {}),
      ...(enableProactivity ? { proactivity: true } : {}),
      ...(enableAffective ? { enableAffectiveDialog: true } : {}),
      toolBehavior: Behavior.NON_BLOCKING,
      toolResponseScheduling: FunctionResponseScheduling.WHEN_IDLE,
      contextWindowCompression: {
        triggerTokens: '32000',
        slidingWindow: { targetTokens: '16000' },
      },
      realtimeInputConfig: {
        automaticActivityDetection: {
          startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
          endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
          prefixPaddingMs: 120,
          silenceDurationMs: 350,
        },
      },
    });

    const whiteboardState: WhiteboardMemory = { viewMode: 'teach' };
    let latestVisionFrame: VisionFrameState | null = null;
    let latestWhiteboardFrame: VisionFrameState | null = null;
    let screenShareActive = false;
    let cameraActive = false;
    let latestVisionSummary: {
      summary: string;
      receivedAt: number;
      source: 'camera' | 'screen' | 'whiteboard';
      hash: string;
    } | null = null;
    let latestWhiteboardSummary: {
      summary: string;
      receivedAt: number;
      hash: string;
    } | null = null;
    let prewarmInFlight = false;
    let lastPrewarmAt = 0;
    let pendingLiveRetryTimers: ReturnType<typeof setTimeout>[] = [];
    const pendingVisionWaiters: Array<(frame: VisionFrameState) => void> = [];

    const clearPendingLiveRetries = () => {
      for (const t of pendingLiveRetryTimers) clearTimeout(t);
      pendingLiveRetryTimers = [];
    };

    const pushFrameToGeminiLive = (frame: VisionFrameState): boolean => {
      // Let whiteboard frames stream directly to Gemini Live when screen/camera aren't active.
      if (frame.source === 'whiteboard' && (screenShareActive || cameraActive)) return false;
      clearPendingLiveRetries();
      if (realtimeModel.pushVideoFrame(frame.base64, frame.mimeType)) {
        frame.pushedToLive = true;
        return true;
      }
      // If Gemini Live WebSocket is still connecting or reconnecting, retry flushing the latest frame.
      for (const delayMs of [300, 900]) {
        const timer = setTimeout(() => {
          if (latestVisionFrame === frame && !frame.pushedToLive) {
            if (realtimeModel.pushVideoFrame(frame.base64, frame.mimeType)) {
              frame.pushedToLive = true;
            }
          }
        }, delayMs);
        pendingLiveRetryTimers.push(timer);
      }
      return false;
    };

    const frameFingerprint = (b64: string) =>
      `${b64.length}:${b64.slice(0, 64)}:${b64.slice(-64)}`;

    const requestFreshVisionFrame = async (
      waitMs = 550,
      target: 'auto' | 'whiteboard' = 'auto'
    ): Promise<VisionFrameState | null> => {
      const waitPromise = new Promise<VisionFrameState | null>((resolve) => {
        const timer = setTimeout(() => {
          const idx = pendingVisionWaiters.indexOf(onFrame);
          if (idx >= 0) pendingVisionWaiters.splice(idx, 1);
          const fallback =
            target === 'whiteboard' ? latestWhiteboardFrame : latestVisionFrame ?? latestWhiteboardFrame;
          const isRecent = fallback && Date.now() - fallback.receivedAt < 30_000;
          resolve(isRecent ? fallback : null);
        }, waitMs);

        const onFrame = (frame: VisionFrameState) => {
          if (target === 'whiteboard' && frame.source !== 'whiteboard') return;
          clearTimeout(timer);
          const idx = pendingVisionWaiters.indexOf(onFrame);
          if (idx >= 0) pendingVisionWaiters.splice(idx, 1);
          resolve(frame);
        };
        pendingVisionWaiters.push(onFrame);
      });

      try {
        await ctx.room.localParticipant?.sendText(
          JSON.stringify({ reqId: Date.now(), target }),
          { topic: 'synap.vision.request' }
        );
      } catch {
        // Ignore if frontend listener isn't ready; timeout falls back to latest cached frame.
      }
      return waitPromise;
    };

    const describeVisionFrame = async (frame: VisionFrameState, focus?: string) => {
      const sysPrompt =
        frame.source === 'whiteboard'
          ? 'You read a student’s interactive learning whiteboard (Plain Teach Board or Tldraw). Carefully transcribe EVERY visible handwritten or typed word, number, math equation, algebraic step, tree, graph, table, arrow, flowchart, or algorithm diagram accurately in 2-5 crisp sentences. Note any possible arithmetic/sign mistakes without hallucinating anything you cannot read.'
          : 'You are the high-resolution vision system for Synap AI (a Jarvis/Skydive-style live assistant). Inspect the shared Mac screen, window, app, browser tab, code, terminal, or camera view accurately. Name the exact open application/window, visible headings/tabs, code, errors, or drawings in 2-4 concise sentences. Never guess anything you cannot read.';
      return geminiVisionDescribe({
        base64Data: frame.base64,
        mimeType: frame.mimeType,
        systemInstruction: sysPrompt,
        maxTokens: 450,
        prompt: focus
          ? `Specifically inspect the user's ${frame.source} view to answer: "${focus}"`
          : `Identify the exact content, active window/app, code, UI, or drawing visible on the user's ${frame.source}.`,
      });
    };

    const scheduleVisionPrewarm = (frame: VisionFrameState) => {
      const now = Date.now();
      const hash = frameFingerprint(frame.base64);
      if (
        prewarmInFlight ||
        now - lastPrewarmAt < 2500 ||
        (latestVisionSummary && latestVisionSummary.hash === hash)
      ) {
        return;
      }
      prewarmInFlight = true;
      lastPrewarmAt = now;
      void describeVisionFrame(frame)
        .then((summary) => {
          if (summary.trim()) {
            latestVisionSummary = {
              summary: summary.trim(),
              receivedAt: frame.receivedAt,
              source: frame.source,
              hash,
            };
          }
        })
        .catch(() => {})
        .finally(() => {
          prewarmInFlight = false;
        });
    };

    const publishToolEvent = async (event: Record<string, unknown>) => {
      const json = JSON.stringify(event);
      try {
        await ctx.room.localParticipant?.sendText(json, { topic: 'synap.tool' });
      } catch (err) {
        console.warn('⚠️ sendText failed, falling back to publishData:', err);
        const bytes = new TextEncoder().encode(json);
        await ctx.room.localParticipant?.publishData(bytes, { reliable: true });
      }
    };

    const publishCursorEvent = async (event: Record<string, unknown>) => {
      const json = JSON.stringify(event);
      try {
        await ctx.room.localParticipant?.sendText(json, { topic: 'synap.cursor' });
      } catch {
        // Non-fatal visual hint
      }
    };

    const tools: llm.ToolContextLike = {
      board_draw: llm.tool({
        description:
          'Write and draw live on the Plain AI Teaching Whiteboard with animated stroke-by-stroke drawing and cursor movement. Use for text, titles, numbers, KaTeX equations, aligned equation steps, Rough.js shapes/diagrams, arrows, Cartesian axes + plotted functions, number lines, tables, highlights (circle/underline/highlighter), freehand strokes, erasing, and multi-page notebooks.',
        parameters: z.object({
          actions: z
            .array(BoardActionToolItemSchema)
            .min(1)
            .max(16)
            .describe('Ordered batch of drawing actions animated sequentially with the live cursor.'),
          clearFirst: z
            .boolean()
            .optional()
            .describe('Set true to clear the current page before drawing this batch.'),
          spokenNote: z
            .string()
            .max(240)
            .optional()
            .describe('Optional short caption recorded in the replay timeline.'),
        }),
        execute: async ({ actions, clearFirst, spokenNote }) => {
          const valid: BoardAction[] = [];
          for (const raw of actions) {
            const norm = normalizeBoardToolAction(raw);
            if (norm) valid.push(norm);
          }
          if (valid.length === 0) {
            return 'No valid whiteboard actions were provided. Include required fields like text (for title/text), latex (for math), steps (for equation_steps), headers/rows (for table), or ids (for erase).';
          }
          whiteboardState.viewMode = 'teach';
          const normalized: BoardAction[] = clearFirst ? [{ op: 'clear' }, ...valid] : valid;
          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'board_draw',
            data: { actions: normalized, spokenNote },
          });
          return new llm.ToolResult(
            `Drawing ${normalized.length} action(s) live on the Plain Whiteboard with animated cursor.`,
            { replyRequired: false }
          );
        },
      }),

      move_cursor: llm.tool({
        description:
          'Smoothly glide the live Synap AI cursor to a specific board item ID, Mermaid diagram node ID/label, code editor line number, quiz option index, or fallback viewport percentage.',
        parameters: z.object({
          targetId: z.string().max(64).optional().describe('Plain Whiteboard item ID (from inspect_whiteboard).'),
          targetNode: z.string().max(80).optional().describe('Mermaid SVG node ID or label text.'),
          line: z.number().int().min(1).max(2000).optional().describe('Code editor line number to point at and scroll into view.'),
          optionIndex: z.number().int().min(0).max(3).optional().describe('Quiz option index (0-3).'),
          xPct: z.number().min(0).max(100).optional(),
          yPct: z.number().min(0).max(100).optional(),
          tool: z
            .enum(['pointer', 'pen', 'highlighter', 'eraser', 'typing', 'wrench', 'magnifier'])
            .optional(),
          label: z.string().max(60).optional(),
          click: z.boolean().optional(),
          durationMs: z.number().int().min(100).max(1800).optional(),
          hide: z.boolean().optional(),
        }),
        execute: async (params) => {
          await publishCursorEvent({ ...params, nonce: Date.now() });
          return new llm.ToolResult(params.hide ? 'Cursor hidden.' : 'Cursor moved.', {
            replyRequired: false,
          });
        },
      }),

      update_learner_profile: llm.tool({
        description:
          'Record a mastered concept or weak spot in the learner’s persistent cross-session memory profile.',
        parameters: z.object({
          addMastered: z.string().trim().min(2).max(80).optional(),
          addWeakSpot: z.string().trim().min(2).max(80).optional(),
          removeWeakSpot: z.string().trim().min(2).max(80).optional(),
        }),
        execute: async ({ addMastered, addWeakSpot, removeWeakSpot }) => {
          if (!ownerId) return 'No learner workspace available.';
          try {
            const existing = await queryFast<{
              mastered_concepts: string[] | null;
              weak_spots: string[] | null;
            }>(
              `SELECT mastered_concepts, weak_spots FROM learner_profiles WHERE owner_id = $1 LIMIT 1`,
              [ownerId],
              1200
            );
            const row = existing?.rows[0];
            const mastered = new Set<string>(Array.isArray(row?.mastered_concepts) ? row.mastered_concepts : []);
            const weak = new Set<string>(Array.isArray(row?.weak_spots) ? row.weak_spots : []);
            if (addMastered) {
              mastered.add(addMastered);
              weak.delete(addMastered);
            }
            if (addWeakSpot) weak.add(addWeakSpot);
            if (removeWeakSpot) weak.delete(removeWeakSpot);
            await queryFast(
              `INSERT INTO learner_profiles (owner_id, preferred_style, mastered_concepts, weak_spots, created_at, updated_at)
               VALUES ($1, 'visual', $2::jsonb, $3::jsonb, NOW(), NOW())
               ON CONFLICT (owner_id) DO UPDATE SET
                 mastered_concepts = EXCLUDED.mastered_concepts,
                 weak_spots = EXCLUDED.weak_spots,
                 updated_at = NOW()`,
              [
                ownerId,
                JSON.stringify(Array.from(mastered).slice(-40)),
                JSON.stringify(Array.from(weak).slice(-40)),
              ],
              1200
            );
            return new llm.ToolResult('Learner memory updated.', { replyRequired: false });
          } catch {
            return 'Could not update learner profile right now.';
          }
        },
      }),

      show_desmos_graph: llm.tool({
        description:
          'Display an interactive Desmos mathematical graph on the whiteboard for algebra, calculus, or function plotting.',
        parameters: z.object({
          equations: z
            .array(z.string())
            .describe('List of equations in LaTeX or math format, e.g. ["y=x^2", "y=\\\\sin(x)"]'),
        }),
        execute: async ({ equations }) => {
          whiteboardState.viewMode = 'desmos';
          whiteboardState.desmosEquations = equations;
          await publishToolEvent({ type: 'TOOL_CALL', tool: 'show_desmos_graph', data: equations });
          return new llm.ToolResult('Graph displayed on whiteboard.', { replyRequired: false });
        },
      }),

      show_mermaid_diagram: llm.tool({
        description: 'Draw a flowchart, sequence diagram, state machine, or architecture diagram using Mermaid.js.',
        parameters: z.object({
          code: z
            .string()
            .describe('Raw Mermaid.js syntax without markdown code fences. Always wrap node labels containing parentheses, colons, slashes, or operators in double quotes like A["Step (1)"].'),
        }),
        execute: async ({ code }) => {
          whiteboardState.viewMode = 'mermaid';
          whiteboardState.mermaidCode = code;
          await publishToolEvent({ type: 'TOOL_CALL', tool: 'show_mermaid_diagram', data: code });
          return new llm.ToolResult('Diagram displayed on whiteboard.', { replyRequired: false });
        },
      }),

      generate_interactive_applet: llm.tool({
        description:
          'Stream a rich interactive 3D/2D HTML5 simulation, dashboard, map, visualizer, or explainer onto the whiteboard. Use for any visual simulation or dynamic interactive demonstration.',
        parameters: z.object({
          topic: z
            .string()
            .describe('Clear title/description of the simulation or interactive visualization.'),
          requirements: z
            .string()
            .optional()
            .describe('Optional interactive controls, physics rules, visual styling, or edits requested in follow-ups.'),
        }),
        execute: async ({ topic, requirements }) => {
          const isIteration =
            whiteboardState.viewMode === 'html' && Boolean(whiteboardState.appletTopic);
          const combinedContext = requirements
            ? isIteration
              ? `Current visualization: "${whiteboardState.appletTopic}". User update: ${requirements}`
              : requirements
            : undefined;
          whiteboardState.viewMode = 'html';
          whiteboardState.appletTopic = topic;
          whiteboardState.appletRequirements = requirements;

          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'generate_interactive_applet',
            data: { topic, context: combinedContext },
          });
          return `Interactive simulation "${topic}" is streaming onto the whiteboard now. Continue guiding the learner smoothly without repeating yourself.`;
        },
      }),

      show_geogebra_construction: llm.tool({
        description:
          'Display an interactive GeoGebra geometry, 3D solid, or construction workspace on the whiteboard. Use valid GeoGebra commands: Circle(A, B, C) for circumcircle (never CircumCircle), Incircle(A, B, C), TriangleCenter(A, B, C, 2) for circumcenter, Polygon(A, B, C), Midpoint(A, B), PerpendicularBisector(A, B).',
        parameters: z.object({
          commands: z
            .array(z.string())
            .describe('GeoGebra commands executed in order, e.g. ["A=(0,0)", "B=(4,0)", "C=(2,3)", "Polygon(A,B,C)", "Circle(A,B,C)", "O=TriangleCenter(A,B,C,2)"]'),
          appName: z
            .enum(['graphing', 'geometry', '3d', 'classic', 'scientific'])
            .optional()
            .describe('GeoGebra app variant (defaults to "geometry").'),
        }),
        execute: async ({ commands, appName }) => {
          whiteboardState.viewMode = 'geogebra';
          whiteboardState.geogebraCommands = commands;
          whiteboardState.geogebraApp = appName || 'geometry';
          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'show_geogebra_construction',
            data: { commands, appName: appName || 'geometry' },
          });
          return new llm.ToolResult('GeoGebra construction displayed.', { replyRequired: false });
        },
      }),

      generate_manim_video: llm.tool({
        description:
          'Render a 3Blue1Brown-style animated math or CS video with Manim. Takes ~20-45s to render in the background.',
        parameters: z.object({
          topic: z
            .string()
            .describe('Precise description of the visual proof or animation to render.'),
        }),
        execute: async ({ topic }) => {
          whiteboardState.viewMode = 'manim';
          await publishToolEvent({ type: 'TOOL_CALL', tool: 'generate_manim_video', data: topic });
          return `Manim animation for "${topic}" is rendering in the background (~20-45s). Explain the visual intuition while it renders.`;
        },
      }),

      play_educational_video: llm.tool({
        description:
          'Search YouTube and embed a real playable video directly on the whiteboard. Call whenever the user asks to play, watch, show, find, or embed a YouTube video by topic, title, channel, or URL/ID.',
        parameters: z.object({
          query: z
            .string()
            .optional()
            .describe('Search query describing the YouTube video to find and embed (e.g. "3Blue1Brown Fourier transform").'),
          youtubeVideoId: z
            .string()
            .optional()
            .describe('Optional exact 11-character YouTube video ID or YouTube URL if already provided.'),
        }),
        execute: async ({ query, youtubeVideoId }) => {
          const directId =
            extractYouTubeId(youtubeVideoId || '') || extractYouTubeId(query || '');
          if (directId) {
            whiteboardState.viewMode = 'video';
            await publishToolEvent({
              type: 'TOOL_CALL',
              tool: 'play_educational_video',
              status: 'ready',
              data: { videoId: directId },
            });
            return new llm.ToolResult('Embedding the requested YouTube video on the whiteboard now.', {
              replyRequired: false,
            });
          }

          const cleanQuery = (query || '').trim().slice(0, 160);
          if (cleanQuery.length < 2) {
            return 'Provide a YouTube search query (e.g. topic, title, or channel) or a valid YouTube link/ID.';
          }

          whiteboardState.viewMode = 'video';
          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'play_educational_video',
            status: 'loading',
            data: { query: cleanQuery },
          });

          try {
            const results = await searchYouTubeVideos(cleanQuery, 5);
            if (results.length === 0) {
              await publishToolEvent({
                type: 'TOOL_CALL',
                tool: 'play_educational_video',
                status: 'error',
                data: {
                  query: cleanQuery,
                  error: `No embeddable YouTube video found for "${cleanQuery}".`,
                },
              });
              return `No embeddable YouTube video was found for "${cleanQuery}". Let the user know briefly and offer a more specific title or an interactive simulation instead.`;
            }

            const top = results[0];
            await publishToolEvent({
              type: 'TOOL_CALL',
              tool: 'play_educational_video',
              status: 'ready',
              data: {
                query: cleanQuery,
                videoId: top.videoId,
                title: top.title,
                channel: top.channel,
                results,
              },
            });
            return `Embedded "${top.title}" by ${top.channel} on the whiteboard (with ${results.length - 1} more matching options shown underneath the player). Briefly confirm it is playing.`;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'YouTube search failed';
            console.warn('⚠️ play_educational_video search error:', msg);
            await publishToolEvent({
              type: 'TOOL_CALL',
              tool: 'play_educational_video',
              status: 'error',
              data: { query: cleanQuery, error: 'Could not search YouTube right now.' },
            });
            return `YouTube search failed right now (${msg}). Tell the user briefly they can retry in the Video tab or paste a link.`;
          }
        },
      }),

      open_drawing_board: llm.tool({
        description: 'Open the freehand Tldraw Sketch tab so both you and the learner can draw, write notes, and sketch diagrams.',
        parameters: z.object({}),
        execute: async () => {
          whiteboardState.viewMode = 'drawing';
          await publishToolEvent({ type: 'TOOL_CALL', tool: 'open_drawing_board' });
          return new llm.ToolResult('Sketch tab is open. You can call sketch_draw to draw shapes, notes, text, arrows, or freehand strokes directly on it.', { replyRequired: false });
        },
      }),

      sketch_draw: llm.tool({
        description:
          'Draw shapes, boxes, ellipses, diamonds, sticky notes, text, arrows, and freehand strokes directly on the Tldraw Sketch tab. Use whenever the learner is on the Sketch tab or asks you to sketch/draw on the Sketch tab.',
        parameters: z.object({
          actions: z
            .array(
              z.object({
                op: z.enum([
                  'rect',
                  'ellipse',
                  'triangle',
                  'diamond',
                  'cloud',
                  'text',
                  'note',
                  'arrow',
                  'freehand',
                  'clear',
                ]),
                id: z.string().optional(),
                x: z.number().optional(),
                y: z.number().optional(),
                w: z.number().optional(),
                h: z.number().optional(),
                x2: z.number().optional(),
                y2: z.number().optional(),
                from: z.string().optional(),
                to: z.string().optional(),
                text: z.string().optional(),
                color: z.string().optional(),
                fill: z.boolean().optional(),
                points: z
                  .array(z.object({ x: z.number(), y: z.number() }))
                  .optional(),
              })
            )
            .min(1)
            .max(20),
          clearFirst: z.boolean().optional(),
        }),
        execute: async ({ actions, clearFirst }) => {
          whiteboardState.viewMode = 'drawing';
          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'sketch_draw',
            data: { id: `sk-${Date.now()}`, actions, clearFirst },
          });
          return new llm.ToolResult(`Drew ${actions.length} item(s) on the Sketch tab.`, {
            replyRequired: false,
          });
        },
      }),

      open_code_editor: llm.tool({
        description:
          'Open or update a live runnable code sandbox on the whiteboard. Always use mode="update" when modifying or extending code already in the editor.',
        parameters: z.object({
          language: z.enum(['react', 'javascript', 'html', 'typescript', 'vue']),
          topic: z
            .string()
            .describe('What app/component to create or what change to make, e.g. "Interactive Todo List with add, toggle, filter, delete".'),
          requirements: z
            .string()
            .optional()
            .describe('Specific features, layout, or interactions requested by the user.'),
          mode: z
            .enum(['create', 'update'])
            .optional()
            .describe('Use "update" to modify existing code on the whiteboard without starting over.'),
        }),
        execute: async ({ language, topic, requirements, mode }) => {
          const shouldUpdate =
            (mode === 'update' || (mode !== 'create' && whiteboardState.viewMode === 'code')) &&
            Boolean(whiteboardState.sandboxCode) &&
            whiteboardState.sandboxLanguage === language;

          whiteboardState.viewMode = 'code';
          whiteboardState.sandboxLanguage = language;
          whiteboardState.sandboxTopic = topic;

          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'open_code_editor',
            status: 'loading',
            data: { language, topic },
          });

          try {
            const previousCode = shouldUpdate ? whiteboardState.sandboxCode : undefined;
            const initialCode = await generateSandboxCode({
              language,
              topic,
              requirements,
              existingCode: previousCode,
            });
            whiteboardState.sandboxCode = initialCode;

            await publishToolEvent({
              type: 'TOOL_CALL',
              tool: 'open_code_editor',
              status: 'ready',
              data: { language, initialCode, topic },
            });

            if (previousCode) {
              const diffSummary = summarizeCodeDiff(previousCode, initialCode);
              return `Live ${language} sandbox updated for "${topic}" (${initialCode.split('\n').length} lines). Exact changes applied: ${diffSummary || 'code refined'}. Briefly describe the specific changes made and confirm any user customizations preserved.`;
            }
            return `Live ${language} sandbox created for "${topic}" (${initialCode.split('\n').length} lines). Briefly summarize the implemented features cleanly without reciting raw code.`;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Code generation failed';
            console.error('❌ open_code_editor failed:', err);
            await publishToolEvent({
              type: 'TOOL_CALL',
              tool: 'open_code_editor',
              status: 'error',
              data: { language, topic, error: msg },
            });
            return `Code generation encountered an error (${msg}). Apologize briefly and tell the user they can click Retry on the whiteboard or rephrase.`;
          }
        },
      }),

      annotate_whiteboard: llm.tool({
        description:
          'Display a sleek Jarvis-style floating HUD callout overlay and optional live laser pointer spotlight on top of the active whiteboard without clearing the canvas.',
        parameters: z.object({
          title: z.string().describe('Short callout header, e.g. "Step 2: Event Loop Queue"'),
          summary: z.string().describe('Concise 1-2 sentence explanation or insight to highlight.'),
          steps: z
            .array(z.string())
            .max(6)
            .optional()
            .describe('Optional checklist/walkthrough steps.'),
          activeStepIndex: z.number().int().min(0).max(5).optional(),
          pointer: z
            .object({
              xPct: z.number().min(0).max(100).describe('Horizontal viewport percentage (0-100).'),
              yPct: z.number().min(0).max(100).describe('Vertical viewport percentage (0-100).'),
              label: z.string().max(60).optional(),
              target: z.enum(['canvas', 'code']).optional(),
              line: z.number().int().min(1).max(2000).optional(),
              targetId: z.string().max(64).optional(),
              targetNode: z.string().max(80).optional(),
              optionIndex: z.number().int().min(0).max(3).optional(),
            })
            .optional()
            .describe('Optional cursor spotlight anchored to a region, board ID, Mermaid node, quiz option, or code line.'),
          clear: z.boolean().optional().describe('Set true to hide the HUD overlay and pointer.'),
        }),
        execute: async ({ title, summary, steps, activeStepIndex, pointer, clear }) => {
          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'annotate_whiteboard',
            data: clear
              ? null
              : {
                  title,
                  summary,
                  steps: steps ?? [],
                  activeStepIndex: activeStepIndex ?? 0,
                  pointer: pointer ?? null,
                },
          });
          if (!clear && pointer) {
            await publishCursorEvent({
              xPct: pointer.xPct,
              yPct: pointer.yPct,
              label: pointer.label,
              line: pointer.line,
              targetId: pointer.targetId,
              targetNode: pointer.targetNode,
              optionIndex: pointer.optionIndex,
              tool: 'highlighter',
              click: true,
              nonce: Date.now(),
            });
          } else if (clear) {
            await publishCursorEvent({ hide: true });
          }
          return new llm.ToolResult(clear ? 'Whiteboard callout cleared.' : 'HUD annotation displayed.', {
            replyRequired: false,
          });
        },
      }),

      search_document: llm.tool({
        description:
          'Search uploaded study PDF chunks with hybrid BM25 + embedding retrieval to pull exact definitions, formulas, and citations from anywhere in the document.',
        parameters: z.object({
          query: z.string().min(2).max(300).describe('Keywords or question to retrieve from the uploaded PDF.'),
          topK: z.number().int().min(1).max(6).optional(),
        }),
        execute: async ({ query, topK }) => {
          if (!ownerId) return 'No authenticated workspace context is available to search uploaded documents.';
          try {
            const hasUpload = Boolean(activeUploadId && /^[a-zA-Z0-9_-]{8,64}$/.test(activeUploadId));
            const res = hasUpload
              ? await queryFast<{ chunk_index: number; text: string; embedding: number[] | null }>(
                  `SELECT chunk_index, text, embedding
                   FROM doc_chunks WHERE owner_id = $1 AND upload_id = $2
                   ORDER BY chunk_index ASC LIMIT 200`,
                  [ownerId, activeUploadId],
                  1800
                )
              : await queryFast<{ chunk_index: number; text: string; embedding: number[] | null }>(
                  `SELECT chunk_index, text, embedding
                   FROM doc_chunks WHERE owner_id = $1
                   ORDER BY created_at DESC LIMIT 200`,
                  [ownerId],
                  1800
                );
            if (!res) return 'Document index database is currently unavailable.';
            if (res.rows.length === 0) {
              return 'No indexed PDF chunks found yet. Ask the user to upload or attach a PDF first.';
            }
            const chunks: DocumentChunk[] = res.rows.map((c) => ({
              chunkIndex: Number(c.chunk_index ?? 0),
              text: String(c.text ?? ''),
              embedding: Array.isArray(c.embedding) ? c.embedding : undefined,
            }));
            const hasEmbeddings = chunks.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0);
            let queryEmbedding: number[] | undefined;
            if (hasEmbeddings) {
              const [emb] = await embedTexts([query]);
              queryEmbedding = emb;
            }
            const ranked = rankChunksHybrid(query, chunks, queryEmbedding, topK ?? 4);
            if (ranked.length === 0) {
              return `No closely matching passages found for "${query}".`;
            }
            return ranked
              .map(
                (r, idx) =>
                  `[Match ${idx + 1}, chunk #${r.chunk.chunkIndex + 1}]\n${r.chunk.text.slice(0, 1200)}`
              )
              .join('\n\n---\n\n');
          } catch (err) {
            return `Document search error: ${err instanceof Error ? err.message : 'unavailable'}`;
          }
        },
      }),

      deep_reason: llm.tool({
        description:
          'Invoke a deeper multi-step reasoning model for hard math proofs, tricky code debugging, algorithm complexity derivations, or system-design trade-offs.',
        parameters: z.object({
          problem: z.string().min(5).max(3000).describe('The exact question, equation, or code snippet to analyze deeply.'),
          context: z.string().max(4000).optional(),
        }),
        execute: async ({ problem, context }) => {
          try {
            const reasoningModel = process.env.GEMINI_REASONING_MODEL || GEMINI_MODEL;
            const answer = await geminiGenerateText({
              prompt: context ? `CONTEXT:\n${context}\n\nPROBLEM:\n${problem}` : problem,
              systemInstruction:
                'Solve carefully step by step, verify edge cases and arithmetic, then finish with a crisp 2-3 sentence summary suitable to be spoken aloud.',
              model: reasoningModel,
              thinkingLevel: ThinkingLevel.HIGH,
              temperature: 0.2,
              maxTokens: 2048,
              timeoutMs: 28_000,
            });
            return answer.slice(0, 4500);
          } catch (err) {
            return `Deep reasoning hit an error (${err instanceof Error ? err.message : 'timeout'}). Reason through it carefully step by step directly.`;
          }
        },
      }),

      save_flashcard: llm.tool({
        description:
          'Save a concise active-recall flashcard to the learner’s spaced-repetition deck (SM-2) when they want to remember a formula, concept, or mistake.',
        parameters: z.object({
          front: z.string().min(3).max(400),
          back: z.string().min(2).max(1200),
          topic: z.string().max(100).optional(),
        }),
        execute: async ({ front, back, topic }) => {
          if (!ownerId) return 'Could not save flashcard without a learner workspace.';
          try {
            const frontHash = normalizeCardFrontHash(front);
            const saved = await queryFast(
              `INSERT INTO flashcards (id, owner_id, front_hash, front, back, topic, room, due_at, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
               ON CONFLICT (owner_id, front_hash) DO UPDATE SET
                 back = EXCLUDED.back,
                 topic = EXCLUDED.topic`,
              [
                crypto.randomUUID(),
                ownerId,
                frontHash,
                front,
                back,
                topic || meta.topic || 'General Learning',
                ctx.room.name || null,
              ],
              1500
            );
            if (!saved) return 'Database temporarily unavailable — flashcard not saved.';
            await publishToolEvent({
              type: 'TOOL_CALL',
              tool: 'flashcard_saved',
              data: { front, topic: topic || meta.topic || 'General Learning' },
            });
            return new llm.ToolResult('Flashcard saved to SM-2 review deck.', { replyRequired: false });
          } catch (err) {
            return `Failed to save flashcard: ${err instanceof Error ? err.message : 'error'}`;
          }
        },
      }),

      inspect_whiteboard: llm.tool({
        description:
          'Read the exact live contents currently on the Synap AI Whiteboard (sandbox code & user edits, drawing board sketch, Desmos equations, Mermaid diagram, GeoGebra commands, active simulation topic, or quiz) WITHOUT needing screen sharing.',
        parameters: z.object({
          focus: z
            .string()
            .optional()
            .describe('What part of the whiteboard to examine or answer about.'),
        }),
        execute: async ({ focus }) => {
          const mode = whiteboardState.viewMode;
          if (mode === 'teach') {
            const summary = whiteboardState.teachSummary?.trim() || 'Plain whiteboard is open.';
            // Always pull a fresh frame rather than assuming blank from stale count metadata.
            const frame = await requestFreshVisionFrame(700, 'whiteboard');
            let visualDesc = latestWhiteboardSummary?.summary || '';
            if (frame) {
              const hash = frameFingerprint(frame.base64);
              if (focus || !latestWhiteboardSummary || latestWhiteboardSummary.hash !== hash) {
                const fresh = await describeVisionFrame(frame, focus).catch(() => '');
                if (fresh.trim()) {
                  visualDesc = fresh.trim();
                  if (!focus) {
                    latestWhiteboardSummary = {
                      summary: visualDesc,
                      receivedAt: frame.receivedAt,
                      hash,
                    };
                  }
                }
              }
            }
            return `[ACTIVE WHITEBOARD: Plain AI Teaching Whiteboard]\n${summary}${visualDesc ? `\n\n[STUDENT & VISUAL WHITEBOARD READING]:\n${visualDesc}` : ''}`;
          }
          if (mode === 'code') {
            const code = whiteboardState.sandboxCode || '';
            if (!code) return 'Code editor is open but currently empty.';
            const numbered = code
              .split('\n')
              .slice(0, 220)
              .map((line, i) => `${i + 1}: ${line}`)
              .join('\n');
            return `[ACTIVE WHITEBOARD: ${whiteboardState.sandboxLanguage || 'react'} Code Editor — "${whiteboardState.sandboxTopic || 'App'}"]\n${numbered.slice(0, 9000)}`;
          }
          if (mode === 'drawing') {
            const drawFrame = await requestFreshVisionFrame(750, 'whiteboard');
            const shapeSummary = whiteboardState.drawingSummary?.trim() || '';
            if (!drawFrame && !shapeSummary) {
              return 'The Sketch tab is open and currently blank (no shapes or strokes yet).';
            }
            let visualDesc =
              latestVisionSummary?.source === 'whiteboard' ? latestVisionSummary.summary : '';
            if (drawFrame) {
              const hash = frameFingerprint(drawFrame.base64);
              if (
                focus ||
                !latestVisionSummary ||
                latestVisionSummary.source !== 'whiteboard' ||
                latestVisionSummary.hash !== hash
              ) {
                const fresh = await describeVisionFrame(drawFrame, focus).catch(() => '');
                if (fresh.trim()) {
                  visualDesc = fresh.trim();
                  if (!focus) {
                    latestVisionSummary = {
                      summary: visualDesc,
                      receivedAt: drawFrame.receivedAt,
                      source: 'whiteboard',
                      hash,
                    };
                  }
                }
              }
            }
            return `[ACTIVE WHITEBOARD: Sketch Tab (${whiteboardState.drawingShapeCount ?? '?'} shapes)]\n${shapeSummary}${visualDesc ? `\n\n[VISUAL SKETCH READING]:\n${visualDesc}` : ''}`;
          }
          if (mode === 'desmos') {
            return `[ACTIVE WHITEBOARD: Desmos Graph]\nEquations: ${JSON.stringify(whiteboardState.desmosEquations || [])}`;
          }
          if (mode === 'mermaid') {
            return `[ACTIVE WHITEBOARD: Mermaid Diagram]\n${whiteboardState.mermaidCode || 'Empty diagram'}`;
          }
          if (mode === 'geogebra') {
            return `[ACTIVE WHITEBOARD: GeoGebra (${whiteboardState.geogebraApp || 'geometry'})]\nCommands: ${JSON.stringify(whiteboardState.geogebraCommands || [])}`;
          }
          if (mode === 'html') {
            return `[ACTIVE WHITEBOARD: Interactive Simulation]\nTopic: "${whiteboardState.appletTopic || 'unknown'}"${whiteboardState.appletRequirements ? `\nDetails: ${whiteboardState.appletRequirements}` : ''}`;
          }
          if (mode === 'quiz') {
            return `[ACTIVE WHITEBOARD: Quiz]\nQuestion: ${whiteboardState.quizQuestion || 'active quiz'}`;
          }
          if (mode === 'video') {
            return `[ACTIVE WHITEBOARD: YouTube Video]\nVideo: "${whiteboardState.videoTitle || whiteboardState.videoId || 'none'}"${whiteboardState.videoChannel ? ` by ${whiteboardState.videoChannel}` : ''}`;
          }
          return `[ACTIVE WHITEBOARD MODE]: ${mode}`;
        },
      }),

      look_at_user_screen: llm.tool({
        description:
          'Fallback or high-detail OCR inspection of the user’s shared screen, camera, or whiteboard drawing. Do NOT call this when live screen/camera video frames are already visible in your video stream unless no recent view is visible or you need to read tiny dense text.',
        parameters: z.object({
          focus: z
            .string()
            .optional()
            .describe('Specific question or detail to inspect, e.g. "active Mac application and visible code or error".'),
        }),
        execute: async ({ focus }) => {
          const sourceActive =
            latestVisionFrame?.source === 'screen'
              ? screenShareActive
              : latestVisionFrame?.source === 'camera'
                ? cameraActive
                : true;
          const isRecentFrame =
            latestVisionFrame &&
            sourceActive &&
            Date.now() - latestVisionFrame.receivedAt < 2500;
          const frame = isRecentFrame
            ? latestVisionFrame
            : await requestFreshVisionFrame(
                450,
                whiteboardState.viewMode === 'drawing' && !screenShareActive && !cameraActive
                  ? 'whiteboard'
                  : 'auto'
              );
          if (!frame) {
            return 'Screen Share and Camera are currently off and no drawing is on the canvas. Ask the user to enable Screen Share (Monitor icon in bottom dock), Camera, or draw on the Drawing Board.';
          }
          if (frame.source !== 'whiteboard' && !frame.pushedToLive) {
            pushFrameToGeminiLive(frame);
          }
          try {
            const hash = frameFingerprint(frame.base64);
            const cachedOk =
              latestVisionSummary &&
              latestVisionSummary.hash === hash &&
              Date.now() - latestVisionSummary.receivedAt < 4000 &&
              !focus;
            const description = cachedOk
              ? latestVisionSummary!.summary
              : await describeVisionFrame(frame, focus);
            if (!focus) {
              latestVisionSummary = {
                summary: description,
                receivedAt: frame.receivedAt,
                source: frame.source,
                hash,
              };
            }
            const ageSec = Math.max(0, Math.round((Date.now() - frame.receivedAt) / 100) / 10);
            return `[LIVE ${frame.source.toUpperCase()} VIEW (${ageSec}s ago)]:\n${description}\n\nAnswer the learner directly using these exact observed visual details.`;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Vision inspection failed';
            console.warn('⚠️ look_at_user_screen failed:', msg);
            return `A ${frame.source} frame was received, but analysis hit a temporary error (${msg}). Ask the user to click Look at Screen or ask again in a moment.`;
          }
        },
      }),

      show_quiz: llm.tool({
        description: 'Show a 4-option interactive multiple-choice comprehension quiz on the whiteboard.',
        parameters: z.object({
          question: z.string(),
          options: z.array(z.string()).length(4),
          correctAnswerIndex: z.number().int().min(0).max(3),
          explanation: z.string(),
        }),
        execute: async ({ question, options, correctAnswerIndex, explanation }) => {
          whiteboardState.viewMode = 'quiz';
          whiteboardState.quizQuestion = question;
          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'show_quiz',
            data: { question, options, correctAnswerIndex, explanation },
          });
          return new llm.ToolResult('Quiz displayed on whiteboard. Wait for the learner to pick an option.', {
            replyRequired: false,
          });
        },
      }),
    };

    const agent = new voice.Agent({
      llm: realtimeModel,
      instructions: initialInstructions,
      tools,
    });

    const session = new voice.AgentSession({
      llm: realtimeModel,
      turnHandling: {
        turnDetection: 'realtime_llm',
        interruption: {
          enabled: true,
          minDuration: 350,
          falseInterruptionTimeout: 1200,
          resumeFalseInterruption: true,
        },
      },
    });

    await session.start({
      agent,
      room: ctx.room,
      inputOptions:
        process.env.LIVEKIT_DISABLE_BVC === 'true'
          ? undefined
          : {
              noiseCancellation: BackgroundVoiceCancellation(),
            },
    });
    session.on(voice.AgentSessionEventTypes.Error, (ev) => {
      console.warn('⚠️ AgentSession error:', ev.error);
    });

    // Publish exact server-side speech-start timestamps so user questions never appear
    // below the AI reply in chat history (Gemini Live flushes final inputTranscription
    // only after markCurrentGenerationDone, seconds after outputTranscription starts).
    let lastUserSpeechStartedAt: number | null = null;
    const userTurnStartById = new Map<string, number>();
    const normalizeTurnKey = (t: string) =>
      t
        .toLowerCase()
        .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const recordTurnTimestamp = (role: 'user' | 'assistant', text: string, createdAt: number) => {
      const trimmed = text.trim();
      if (!trimmed || !Number.isFinite(createdAt) || createdAt <= 0) return;
      if (/^\[(LIVE |CAMERA MODE|UPLOADED)/.test(trimmed) || trimmed.startsWith('Reference ')) {
        return;
      }
      void publishToolEvent({
        type: 'TURN_TIMESTAMP',
        role,
        text: trimmed.slice(0, 600),
        key: normalizeTurnKey(trimmed.slice(0, 600)),
        createdAt: Math.round(createdAt),
      }).catch(() => {});
    };

    session.on(voice.AgentSessionEventTypes.UserStateChanged, (ev) => {
      if (ev.newState === 'speaking') {
        lastUserSpeechStartedAt = ev.speechTimestamp ?? ev.createdAt ?? Date.now();
      }
    });
    session.on(voice.AgentSessionEventTypes.UserInputTranscribed, (ev) => {
      const t = ev.transcript?.trim();
      if (!t) return;
      const candidate = Math.min(
        lastUserSpeechStartedAt ?? Number.POSITIVE_INFINITY,
        ev.createdAt || Number.POSITIVE_INFINITY,
        Date.now()
      );
      if (ev.itemId) {
        const prev = userTurnStartById.get(ev.itemId);
        if (!prev || candidate < prev) {
          userTurnStartById.set(ev.itemId, candidate);
          if (userTurnStartById.size > 150) {
            const oldest = userTurnStartById.keys().next().value;
            if (oldest) userTurnStartById.delete(oldest);
          }
        }
      }
      if (ev.isFinal) {
        recordTurnTimestamp('user', t, ev.itemId ? (userTurnStartById.get(ev.itemId) ?? candidate) : candidate);
      }
    });
    session.on(voice.AgentSessionEventTypes.ConversationItemAdded, (ev) => {
      const item = ev.item;
      if (!item || item.type !== 'message') return;
      if (item.role !== 'user' && item.role !== 'assistant') return;
      const contentText =
        typeof item.textContent === 'string' && item.textContent.trim()
          ? item.textContent.trim()
          : Array.isArray(item.content)
            ? item.content
                .map((c) => (typeof c === 'string' ? c : ''))
                .join(' ')
                .trim()
            : '';
      if (!contentText) return;
      if (item.role === 'user') {
        const ts = Math.min(
          userTurnStartById.get(item.id) ?? Number.POSITIVE_INFINITY,
          item.createdAt || Number.POSITIVE_INFINITY,
          lastUserSpeechStartedAt ?? Number.POSITIVE_INFINITY,
          Date.now()
        );
        lastUserSpeechStartedAt = null;
        recordTurnTimestamp('user', contentText, ts);
      } else {
        recordTurnTimestamp('assistant', contentText, item.createdAt || Date.now());
      }
    });
    console.log('✅ Agent session started with Gemini 4 Live!');

    // Reliable dual-channel typed-chat handler (`USER_TEXT` data packet + `synap.user.text` stream).
    // Avoids calling `interrupt()` when idle (which sets pendingInterruptText on Gemini Live),
    // and falls back directly to `realtimeInput.text` if `generateReply` errors or times out.
    const seenUserTextIds = new Set<string>();
    const handleUserText = async (rawText: string, source: string, msgId?: string) => {
      const text = rawText.trim();
      if (!text) return;
      if (msgId) {
        if (seenUserTextIds.has(msgId)) return;
        seenUserTextIds.add(msgId);
        if (seenUserTextIds.size > 200) {
          const oldest = seenUserTextIds.values().next().value;
          if (oldest) seenUserTextIds.delete(oldest);
        }
      }
      console.log(`💬 Typed message received (${source}):`, text.slice(0, 120));

      const wasSpeaking = session.agentState === 'speaking';
      if (wasSpeaking) {
        try {
          session.interrupt({ force: true });
        } catch {
          // ignore if speech finished between check and call
        }
        await new Promise((r) => setTimeout(r, 80));
      }

      // Check whether the agent actually enters thinking/speaking shortly after sending.
      let replyStarted = false;
      const onStateChange = (ev: { newState?: string }) => {
        if (ev.newState === 'thinking' || ev.newState === 'speaking') {
          replyStarted = true;
        }
      };
      session.on(voice.AgentSessionEventTypes.AgentStateChanged, onStateChange);
      let fallbackTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        session.off(voice.AgentSessionEventTypes.AgentStateChanged, onStateChange);
        if (!replyStarted) {
          console.warn('⚠️ generateReply produced no agent activity within 4.5s — pushing via realtimeInput.text');
          realtimeModel.pushUserText(text);
        }
      }, 4500);

      try {
        const handle = session.generateReply({ userInput: text });
        handle.addDoneCallback(() => {
          session.off(voice.AgentSessionEventTypes.AgentStateChanged, onStateChange);
          if (fallbackTimer) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          const err = handle.exception();
          if (err && !handle.interrupted) {
            const errMsg = err instanceof Error ? err.message : String(err);
            if (!/superseded|aborted/i.test(errMsg)) {
              console.warn('⚠️ generateReply failed for typed message, falling back to realtimeInput.text:', errMsg);
              realtimeModel.pushUserText(text);
            }
          }
        });
      } catch (err) {
        session.off(voice.AgentSessionEventTypes.AgentStateChanged, onStateChange);
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        console.warn('⚠️ generateReply threw, falling back to realtimeInput.text:', err);
        realtimeModel.pushUserText(text);
      }
    };

    ctx.room.registerTextStreamHandler('synap.user.text', async (reader) => {
      try {
        const text = await reader.readAll();
        await handleUserText(text, 'stream', reader.info.streamId);
      } catch (err) {
        console.warn('⚠️ Failed to handle synap.user.text:', err);
      }
    });

    // Receive mid-session PDF / image analysis context silently without cluttering chat history
    ctx.room.registerTextStreamHandler('synap.context', async (reader) => {
      try {
        const raw = await reader.readAll();
        const parsed = JSON.parse(raw) as {
          name?: string;
          kind?: string;
          content?: string;
          uploadId?: string;
          askNow?: boolean;
        };
        if (parsed.uploadId && /^[a-zA-Z0-9_-]{8,64}$/.test(parsed.uploadId)) {
          activeUploadId = parsed.uploadId;
        }
        if (!parsed.content) return;

        const nextCtx = agent.chatCtx.copy();
        nextCtx.addMessage({
          role: 'user',
          content: `Reference ${parsed.kind || 'file'} "${parsed.name || 'attachment'}":\n\n${parsed.content.slice(0, 14_000)}`,
        });
        await agent.updateChatCtx(nextCtx);

        if (parsed.askNow) {
          session.generateReply({
            instructions: `Acknowledge receiving "${parsed.name || 'the file'}" in 1 short sentence and invite the learner's question about it.`,
          });
        }
      } catch (err) {
        console.warn('⚠️ Failed to process synap.context stream:', err);
      }
    });

    // Shared handler for ALL live whiteboard updates (stream OR data/relay fallback).
    let lastInjectedBoardKey = '';
    const applyWhiteboardSync = async (parsed: Partial<WhiteboardMemory>) => {
      if (parsed.viewMode) whiteboardState.viewMode = parsed.viewMode;
      if (typeof parsed.teachSummary === 'string') whiteboardState.teachSummary = parsed.teachSummary;
      if (typeof parsed.teachItemCount === 'number') {
        whiteboardState.teachItemCount = parsed.teachItemCount;
      }
      if (parsed.sandboxLanguage) whiteboardState.sandboxLanguage = parsed.sandboxLanguage;
      if (typeof parsed.sandboxCode === 'string') whiteboardState.sandboxCode = parsed.sandboxCode;
      if (typeof parsed.sandboxTopic === 'string') whiteboardState.sandboxTopic = parsed.sandboxTopic;
      if (parsed.appletTopic) whiteboardState.appletTopic = parsed.appletTopic;
      if (parsed.appletRequirements) whiteboardState.appletRequirements = parsed.appletRequirements;
      if (typeof parsed.mermaidCode === 'string') whiteboardState.mermaidCode = parsed.mermaidCode;
      if (Array.isArray(parsed.desmosEquations)) {
        whiteboardState.desmosEquations = parsed.desmosEquations;
      }
      if (Array.isArray(parsed.geogebraCommands)) {
        whiteboardState.geogebraCommands = parsed.geogebraCommands;
      }
      if (parsed.geogebraApp) whiteboardState.geogebraApp = parsed.geogebraApp;
      if (typeof parsed.drawingShapeCount === 'number') {
        whiteboardState.drawingShapeCount = parsed.drawingShapeCount;
      }
      if (typeof parsed.drawingSummary === 'string') {
        whiteboardState.drawingSummary = parsed.drawingSummary;
      }
      if (typeof parsed.quizQuestion === 'string') whiteboardState.quizQuestion = parsed.quizQuestion;
      if (typeof parsed.videoId === 'string') whiteboardState.videoId = parsed.videoId;
      if (typeof parsed.videoTitle === 'string') whiteboardState.videoTitle = parsed.videoTitle;
      if (typeof parsed.videoChannel === 'string') whiteboardState.videoChannel = parsed.videoChannel;

      if (!parsed.userEdited) return;

      let note = '';
      if (parsed.diffSummary) {
        note = `[LIVE WHITEBOARD CODE EDIT by learner in ${whiteboardState.sandboxLanguage || 'react'}]: ${parsed.diffSummary.slice(0, 900)}`;
      } else if (parsed.viewMode === 'teach') {
        if ((parsed.teachItemCount ?? 0) === 0) {
          latestWhiteboardSummary = null;
          note = '[LIVE STUDENT WHITEBOARD]: The learner cleared the Plain Whiteboard.';
        } else if (parsed.teachSummary) {
          note = `[LIVE STUDENT WHITEBOARD STATE]:\n${parsed.teachSummary.slice(0, 2200)}`;
        }
      } else if (parsed.viewMode === 'drawing') {
        note = parsed.drawingSummary
          ? `[LIVE SKETCH TAB UPDATE]:\n${parsed.drawingSummary.slice(0, 1800)}`
          : `[LIVE SKETCH TAB UPDATE]: ${parsed.drawingShapeCount ?? 0} shape(s) on canvas.`;
      } else if (parsed.viewMode === 'mermaid' && parsed.mermaidCode) {
        note = `[LIVE DIAGRAM EDIT by learner]:\n${parsed.mermaidCode.slice(0, 1400)}`;
      } else if (parsed.viewMode === 'desmos' && parsed.desmosEquations) {
        note = `[LIVE GRAPH EQUATIONS]: ${JSON.stringify(parsed.desmosEquations).slice(0, 800)}`;
      } else if (parsed.viewMode === 'geogebra' && parsed.geogebraCommands) {
        note = `[LIVE GEOGEBRA COMMANDS]: ${JSON.stringify(parsed.geogebraCommands).slice(0, 800)}`;
      }

      if (note && note !== lastInjectedBoardKey) {
        lastInjectedBoardKey = note;
        const nextCtx = agent.chatCtx.copy();
        nextCtx.addMessage({ role: 'user', content: note });
        await agent.updateChatCtx(nextCtx);
      }
    };

    // Keep whiteboard state synced in real time when the user edits code, sketches, or interacts.
    ctx.room.registerTextStreamHandler('synap.whiteboard', async (reader) => {
      try {
        const raw = await reader.readAll();
        const parsed = JSON.parse(raw) as Partial<WhiteboardMemory>;
        await applyWhiteboardSync(parsed);
      } catch {
        // ignore malformed sync
      }
    });

    const handleIncomingVisionFrame = async (opts: {
      rawBase64: string;
      mimeType: string;
      source: 'camera' | 'screen' | 'whiteboard';
      prompt?: string;
      userEdited?: boolean;
    }) => {
      const { rawBase64, mimeType, source, prompt, userEdited } = opts;
      if (!rawBase64 || rawBase64.length > 950_000) return;

      if (source === 'screen') {
        screenShareActive = true;
      } else if (source === 'camera') {
        cameraActive = true;
      }

      const frame: VisionFrameState = {
        base64: rawBase64,
        mimeType,
        source,
        receivedAt: Date.now(),
      };

      if (source === 'whiteboard') {
        latestWhiteboardFrame = frame;
      }
      // Only overwrite latestVisionFrame with whiteboard if no active screen/camera frame is fresher
      if (
        source !== 'whiteboard' ||
        !latestVisionFrame ||
        Date.now() - latestVisionFrame.receivedAt > 8_000 ||
        latestVisionFrame.source === 'whiteboard'
      ) {
        latestVisionFrame = frame;
      }

      // Stream live screen, camera, and idle whiteboard frames straight into Gemini 4 Live's WebSocket.
      const pushedToLive = pushFrameToGeminiLive(frame);

      for (let i = pendingVisionWaiters.length - 1; i >= 0; i--) {
        pendingVisionWaiters[i]?.(frame);
      }

      // Silent background frames: analyze learner whiteboard edits immediately into chatCtx so
      // Gemini understands handwritten math, numbers, text, trees, and diagrams on the very next turn!
      if (!prompt) {
        if (source === 'whiteboard' && userEdited) {
          const hash = frameFingerprint(frame.base64);
          if (!latestWhiteboardSummary || latestWhiteboardSummary.hash !== hash) {
            void describeVisionFrame(frame)
              .then(async (summary) => {
                const clean = summary.trim();
                if (!clean) return;
                latestWhiteboardSummary = { summary: clean, receivedAt: frame.receivedAt, hash };
                latestVisionSummary = { summary: clean, receivedAt: frame.receivedAt, source, hash };
                const nextCtx = agent.chatCtx.copy();
                nextCtx.addMessage({
                  role: 'user',
                  content: `[LIVE STUDENT WHITEBOARD DRAWING]: ${clean.slice(0, 1200)}`,
                });
                await agent.updateChatCtx(nextCtx);
              })
              .catch(() => {});
          }
          return;
        }
        if (source === 'whiteboard' || (source === 'screen' && !pushedToLive)) {
          scheduleVisionPrewarm(frame);
        }
        return;
      }

      // Explicit "Look at Screen" / "Show AI" press: allow brief frame ingestion, then answer in one hop.
      if (pushedToLive) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        session.generateReply({
          userInput: prompt,
          instructions:
            'Respond concisely using the live screen/camera frame just streamed into your video input. Offer helpful visual guidance or build an interactive whiteboard aid if relevant.',
        });
        return;
      }

      // Fallback when Gemini Live WebSocket isn't ready yet: analyze via REST vision model.
      const description = await describeVisionFrame(frame, prompt);
      latestVisionSummary = {
        summary: description,
        receivedAt: frame.receivedAt,
        source: frame.source,
        hash: frameFingerprint(frame.base64),
      };
      const nextCtx = agent.chatCtx.copy();
      nextCtx.addMessage({
        role: 'user',
        content: `[LIVE ${frame.source.toUpperCase()} SNAPSHOT]\nObserved on learner's ${frame.source}: ${description}\n\nLearner request: ${prompt}`,
      });
      await agent.updateChatCtx(nextCtx);

      session.generateReply({
        instructions:
          'Respond concisely using the exact screen/camera observation just provided. Offer helpful visual guidance or build an interactive whiteboard aid if relevant.',
      });
    };

    // Track screen-share & camera lifecycle changes so stopped feeds don't leave stale frames cached.
    let cameraVisionMode: 'study' | 'open' = 'study';
    ctx.room.registerTextStreamHandler('synap.vision.state', async (reader) => {
      try {
        const raw = await reader.readAll();
        const parsed = JSON.parse(raw) as { source?: string; active?: boolean; mode?: string };
        if (parsed.source === 'screen' || parsed.source === 'camera') {
          const active = Boolean(parsed.active);
          if (parsed.source === 'screen') {
            screenShareActive = active;
          } else {
            cameraActive = active;
            if (parsed.mode === 'study' || parsed.mode === 'open') {
              const prevMode = cameraVisionMode;
              cameraVisionMode = parsed.mode;
              if (active && prevMode !== parsed.mode) {
                const nextCtx = agent.chatCtx.copy();
                nextCtx.addMessage({
                  role: 'user',
                  content:
                    parsed.mode === 'study'
                      ? '[CAMERA MODE: STUDY NOTES] Treat webcam frames strictly as handwritten notes, textbooks, math problems, or diagrams. Do NOT comment on or sketch portraits of the learner.'
                      : '[CAMERA MODE: OPEN] You may respond to anything visible on the webcam.',
                });
                await agent.updateChatCtx(nextCtx);
              }
            }
          }
          if (!active) {
            if (latestVisionFrame?.source === parsed.source) {
              clearPendingLiveRetries();
              latestVisionFrame = latestWhiteboardFrame;
            }
            if (latestVisionSummary?.source === parsed.source) {
              latestVisionSummary = null;
            }
          }
        }
      } catch {
        // ignore malformed state updates
      }
    });

    // Primary binary stream for low-overhead JPEG frames (zero base64 JSON inflation).
    ctx.room.registerByteStreamHandler('synap.vision.bin', async (reader) => {
      try {
        const chunks = await reader.readAll();
        const totalBytes = chunks.reduce((sum, c) => sum + c.byteLength, 0);
        if (totalBytes === 0 || totalBytes > 700_000) return;

        const rawBase64 = Buffer.concat(chunks, totalBytes).toString('base64');
        const attrs = reader.info.attributes ?? {};
        const source: 'camera' | 'screen' | 'whiteboard' =
          attrs.source === 'screen'
            ? 'screen'
            : attrs.source === 'whiteboard'
              ? 'whiteboard'
              : 'camera';
        const prompt = typeof attrs.prompt === 'string' && attrs.prompt.trim() ? attrs.prompt.trim() : undefined;
        const userEdited = attrs.userEdited === 'true';

        await handleIncomingVisionFrame({
          rawBase64,
          mimeType: reader.info.mimeType || 'image/jpeg',
          source,
          prompt,
          userEdited,
        });
      } catch (err) {
        console.warn('⚠️ Failed to process synap.vision.bin frame:', err);
      }
    });

    // Receive live camera, screen-share, or whiteboard drawing frames (text/base64 fallback)
    ctx.room.registerTextStreamHandler('synap.vision', async (reader) => {
      try {
        const raw = await reader.readAll();
        const parsed = JSON.parse(raw) as {
          data?: string;
          mimeType?: string;
          prompt?: string;
          source?: 'camera' | 'screen' | 'whiteboard';
        };
        if (!parsed.data || parsed.data.length > 950_000) return;

        const mimeType = parsed.mimeType || 'image/jpeg';
        const rawBase64 = parsed.data.startsWith('data:')
          ? parsed.data.split(',')[1] || ''
          : parsed.data;
        if (!rawBase64) return;

        const source: 'camera' | 'screen' | 'whiteboard' =
          parsed.source === 'screen'
            ? 'screen'
            : parsed.source === 'whiteboard'
              ? 'whiteboard'
              : 'camera';

        await handleIncomingVisionFrame({
          rawBase64,
          mimeType,
          source,
          prompt: parsed.prompt,
        });
      } catch (err) {
        console.warn('⚠️ Failed to process synap.vision frame:', err);
      }
    });

    try {
      const greetingInstructions = meta.goal
        ? `Greet the learner warmly in 1-2 short sentences, acknowledge their goal to ${meta.goal}, and ask one easy, optional question about what they already know. Explicitly say they can skip it and begin right away. If they answer or skip, continue teaching${meta.topic ? ` "${meta.topic}"` : ''}${preloadedDoc ? ' using the uploaded study document' : ''}. Call \`board_draw\` to write the goal and a compact visual roadmap if helpful.`
        : meta.topic
          ? `Greet the learner warmly in 1-2 short sentences and start on "${meta.topic}"${preloadedDoc ? ' using the uploaded study document' : ''}. For a concept lesson, ask one easy, optional question about what they already know and explicitly offer to skip; for a hands-on task, start the work directly. Call \`board_draw\` to write a crisp title and initial visual/roadmap on the plain whiteboard if helpful.`
          : 'Greet the learner warmly in 1-2 short sentences as Synap AI and ask what they would like to learn, draw, code, or explore on the whiteboard today.';
      session.generateReply({ instructions: greetingInstructions });
    } catch (e) {
      console.warn('⚠️ Could not auto-greet:', e);
    }

    ctx.room.on(RoomEvent.DataReceived, (payload: Uint8Array) => {
      try {
        const msg = new TextDecoder().decode(payload);
        if (msg === 'STOP_SPEAKING') {
          session.interrupt({ force: true });
          return;
        }
        if (msg.startsWith('{')) {
          const evt = JSON.parse(msg) as {
            type?: string;
            id?: string;
            text?: string;
            question?: string;
            selectedOption?: string;
            isCorrect?: boolean;
          };
          if (evt.type === 'WHITEBOARD_SYNC') {
            void applyWhiteboardSync(evt as Partial<WhiteboardMemory>);
            return;
          }
          if (evt.type === 'USER_TEXT' && typeof evt.text === 'string' && evt.text.trim()) {
            void handleUserText(evt.text, 'data', evt.id);
            return;
          }
          if (evt.type === 'QUIZ_ANSWER' && evt.question) {
            if (ownerId) {
              const qText = evt.question.trim().slice(0, 400);
              const conceptLabel = (meta.topic || qText.slice(0, 60)).trim().slice(0, 80);
              if (!evt.isCorrect) {
                void queryFast(
                  `INSERT INTO learner_profiles (owner_id, preferred_style, mastered_concepts, weak_spots, created_at, updated_at)
                   VALUES ($1, 'visual', '[]'::jsonb, jsonb_build_array($2::text), NOW(), NOW())
                   ON CONFLICT (owner_id) DO UPDATE SET
                     weak_spots = (
                       SELECT COALESCE(jsonb_agg(DISTINCT val), '[]'::jsonb)
                       FROM jsonb_array_elements_text(learner_profiles.weak_spots || jsonb_build_array($2::text)) AS val
                     ),
                     updated_at = NOW()`,
                  [ownerId, conceptLabel],
                  1200
                ).catch(() => {});
              } else {
                void queryFast(
                  `INSERT INTO learner_profiles (owner_id, preferred_style, mastered_concepts, weak_spots, created_at, updated_at)
                   VALUES ($1, 'visual', jsonb_build_array($2::text), '[]'::jsonb, NOW(), NOW())
                   ON CONFLICT (owner_id) DO UPDATE SET
                     mastered_concepts = (
                       SELECT COALESCE(jsonb_agg(DISTINCT val), '[]'::jsonb)
                       FROM jsonb_array_elements_text(learner_profiles.mastered_concepts || jsonb_build_array($2::text)) AS val
                     ),
                     weak_spots = (
                       SELECT COALESCE(jsonb_agg(val), '[]'::jsonb)
                       FROM jsonb_array_elements_text(learner_profiles.weak_spots) AS val
                       WHERE val <> $2::text
                     ),
                     updated_at = NOW()`,
                  [ownerId, conceptLabel],
                  1200
                ).catch(() => {});
              }
            }
            session.generateReply({
              userInput: `For the quiz "${evt.question}", I selected "${evt.selectedOption}" (${evt.isCorrect ? 'correct' : 'incorrect'}).`,
              instructions:
                'React briefly in 1-2 encouraging sentences to the learner’s quiz choice and suggest the next step. If incorrect, clarify the core misconception and optionally offer to save a flashcard.',
            });
          }
        }
      } catch {
        // ignore non-JSON payloads
      }
    });

    ctx.addShutdownCallback(async () => {
      clearPendingLiveRetries();
      await session.close().catch(() => {});
    });
  },
});

cli.runApp(
  new ServerOptions({
    agent: fileURLToPath(import.meta.url),
    agentName: 'synap-tutor',
    numIdleProcesses: Number(process.env.AGENT_IDLE_PROCESSES ?? 1),
    initializeProcessTimeout: 30_000,
    shutdownProcessTimeout: 15_000,
  })
);

// Render's health check listener. LiveKit Cloud uses the agent SDK's own health endpoint.
const port = process.env.PORT || 8080;
if (process.env.RENDER) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end('Agent is running\n');
  });
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code === 'EADDRINUSE') {
      console.log('⚠️ Port in use, ignoring (likely a child job process).');
    } else {
      console.error('HTTP Server Error:', e);
    }
  });
  server.listen(port, () => {
    console.log(`🚀 Health check server listening on port ${port}`);
  });
}
