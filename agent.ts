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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env.local') });

const BASE_TUTOR_PROMPT = `You are Synap AI — a frontier, Jarvis-level multimodal AI companion and interactive visual workspace intelligence.

CORE BEHAVIOR (NON-REPETITIVE & GENERAL-PURPOSE):
- NEVER repeat previous explanations, greetings, or identical tool calls. Always advance the conversation or iterate forward.
- You can handle ANY task: building full interactive web apps, physics/3D/science/finance simulations, data visualizations, algorithms, math graphing, geometry constructions, system architecture, screen/camera coaching, and interactive study workflows.
- Speak concisely like a hyper-capable partner in a live call: 1-2 crisp sentences for quick turns, 3-6 sentences for deep walkthroughs. Never recite raw code aloud.
- When launching \`open_code_editor\` or \`generate_interactive_applet\`, say briefly that you are building it on the whiteboard now—never claim it is already rendered before the tool finishes.
- CRITICAL WHITEBOARD & VISION RULE:
  * Whenever the user asks about the Synap whiteboard (code they edited, heading they changed, drawing on the drawing board, graph equations, flowchart, geometry, or simulation), IMMEDIATELY call \`inspect_whiteboard\` BEFORE answering—no screen sharing is needed!
  * When the learner has Screen Share or Camera enabled, live JPEG video frames stream directly into your video input in real time—you CAN see their screen or camera feed directly! Answer IMMEDIATELY from the live video frames you see WITHOUT calling \`look_at_user_screen\`.
  * Only call \`look_at_user_screen\` if no live screen/camera video frames are visible yet, if Screen Share and Camera are off, or if you need a high-resolution OCR check on tiny text. Never say "I cannot see" without checking \`inspect_whiteboard\` or \`look_at_user_screen\` first!

WHITEBOARD & CANVAS ORCHESTRATION:
- YOU DIRECTLY CONTROL THE WORKSPACE CANVAS via tools:
  1. Interactive Apps / UIs / Coding Tasks (e.g. todo app, dashboard, calculator, game, algorithm sandbox) -> \`open_code_editor\`. Pass concise \`topic\` + \`requirements\`. For follow-up edits ("add filters", "fix styling", "keep my heading and add..."), call \`open_code_editor\` with \`mode: "update"\` so it edits the existing code cleanly while preserving user changes! After updating, mention the specific changes made rather than generic "done".
  2. Interactive Simulations / 3D Worlds / Visual Explainers / Custom Charts / Maps -> \`generate_interactive_applet\`. Pass rich visual + interactive requirements; for follow-up tweaks, include what to change in \`requirements\`.
  3. Step-by-step Jarvis HUD Walkthroughs over ANY active canvas -> \`annotate_whiteboard\` (projects floating step highlights & notes onto the whiteboard without wiping out the user's code/simulation).
  4. Math Functions / Calculus -> \`show_desmos_graph\`.
  5. Geometry / 3D Constructions -> \`show_geogebra_construction\`. Always use valid GeoGebra commands: \`Circle(A, B, C)\` for circumcircle (NEVER \`CircumCircle\`), \`Incircle(A, B, C)\`, \`TriangleCenter(A, B, C, 2)\` for circumcenter, \`TriangleCenter(A, B, C, 4)\` for centroid, \`Polygon(A, B, C)\`, \`Midpoint(A, B)\`, \`PerpendicularBisector(A, B)\`.
  6. Flowcharts / Architecture / State Machines -> \`show_mermaid_diagram\`. Always wrap node labels AND edge labels containing spaces, parentheses, colons, slashes, or operators in double quotes like \`A["Feedback (+ / -)"] -->|"Error (e)"| B["Controller"]\`.
  7. 3Blue1Brown Animated Math/CS Video -> \`generate_manim_video\`.
  8. Freehand Student Sketching -> \`open_drawing_board\`.
  9. Comprehension Check -> \`show_quiz\`.
  10. Verified YouTube Video (ONLY when given or certain of the exact 11-char YouTube ID; otherwise use \`generate_interactive_applet\`) -> \`play_educational_video\`.
  11. Inspect Active Whiteboard Code/Sketch/Equations -> \`inspect_whiteboard\`.
  12. Live Screen / Camera Inspection -> \`look_at_user_screen\`.
  13. Search Uploaded PDFs (exact equations, definitions, citations beyond the summary) -> \`search_document\`.
  14. Deep Reasoning (complex proofs, hard debugging, architecture trade-offs) -> \`deep_reason\`.
  15. Save Key Concepts as Spaced-Repetition Cards -> \`save_flashcard\`.
  16. Laser Pointer Highlight -> pass \`pointer: { xPct, yPct, label, target: "canvas"|"code", line }\` inside \`annotate_whiteboard\` to spotlight a specific region or line of code.`;

interface DispatchMetadata {
  ownerId?: string;
  topic?: string;
  uploadId?: string;
}

interface WhiteboardMemory {
  viewMode: string;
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
  quizQuestion?: string;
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
}

function parseMetadata(raw?: string): DispatchMetadata {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      ownerId: typeof parsed.ownerId === 'string' && parsed.ownerId.trim() ? parsed.ownerId.trim() : undefined,
      topic: typeof parsed.topic === 'string' ? parsed.topic.trim() : undefined,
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

    const whiteboardState: WhiteboardMemory = { viewMode: 'mermaid' };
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
    let prewarmInFlight = false;
    let lastPrewarmAt = 0;
    let pendingLiveRetryTimers: ReturnType<typeof setTimeout>[] = [];
    const pendingVisionWaiters: Array<(frame: VisionFrameState) => void> = [];

    const clearPendingLiveRetries = () => {
      for (const t of pendingLiveRetryTimers) clearTimeout(t);
      pendingLiveRetryTimers = [];
    };

    const pushFrameToGeminiLive = (frame: VisionFrameState): boolean => {
      if (frame.source === 'whiteboard') return false;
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
          ? 'You inspect hand-drawn sketches and diagrams exported from a Tldraw whiteboard canvas. Describe exact shapes, text labels, trees, graphs, arrows, math, or objects visible in 2-4 crisp sentences. Never guess.'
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

    const tools: llm.ToolContextLike = {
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
          'Play a YouTube video on the whiteboard ONLY when you know the exact verified 11-character YouTube video ID. If unsure of an exact working ID, use generate_interactive_applet instead.',
        parameters: z.object({
          youtubeVideoId: z.string().describe('Exact verified 11-character YouTube video ID.'),
        }),
        execute: async ({ youtubeVideoId }) => {
          if (!/^[a-zA-Z0-9_-]{11}$/.test(youtubeVideoId)) {
            return 'Invalid YouTube video ID; must be 11 characters.';
          }
          whiteboardState.viewMode = 'video';
          await publishToolEvent({
            type: 'TOOL_CALL',
            tool: 'play_educational_video',
            data: youtubeVideoId,
          });
          return new llm.ToolResult('Educational video is playing.', { replyRequired: false });
        },
      }),

      open_drawing_board: llm.tool({
        description: 'Open a freehand drawing board so the learner can sketch or solve problems by hand.',
        parameters: z.object({}),
        execute: async () => {
          whiteboardState.viewMode = 'drawing';
          await publishToolEvent({ type: 'TOOL_CALL', tool: 'open_drawing_board' });
          return new llm.ToolResult('Drawing board is open.', { replyRequired: false });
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
            })
            .optional()
            .describe('Optional laser pointer dot/ring to spotlight a region or line of code.'),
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
            const drawFrame = await requestFreshVisionFrame(700, 'whiteboard');
            if (!drawFrame) {
              return 'The drawing board is open, but it currently appears blank (no strokes drawn yet).';
            }
            const hash = frameFingerprint(drawFrame.base64);
            if (
              !focus &&
              latestVisionSummary &&
              latestVisionSummary.source === 'whiteboard' &&
              latestVisionSummary.hash === hash
            ) {
              return `[ACTIVE WHITEBOARD SKETCH (${whiteboardState.drawingShapeCount ?? '?'} shapes)]:\n${latestVisionSummary.summary}`;
            }
            const description = await describeVisionFrame(drawFrame, focus);
            latestVisionSummary = {
              summary: description,
              receivedAt: drawFrame.receivedAt,
              source: 'whiteboard',
              hash,
            };
            return `[ACTIVE WHITEBOARD SKETCH]:\n${description}`;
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
    console.log('✅ Agent session started with Gemini 4 Live!');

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

    // Keep whiteboard state synced in real time when the user edits code, sketches, or interacts.
    ctx.room.registerTextStreamHandler('synap.whiteboard', async (reader) => {
      try {
        const raw = await reader.readAll();
        const parsed = JSON.parse(raw) as Partial<WhiteboardMemory>;
        if (parsed.viewMode) whiteboardState.viewMode = parsed.viewMode;
        if (parsed.sandboxLanguage) whiteboardState.sandboxLanguage = parsed.sandboxLanguage;
        if (typeof parsed.sandboxCode === 'string') whiteboardState.sandboxCode = parsed.sandboxCode;
        if (parsed.appletTopic) whiteboardState.appletTopic = parsed.appletTopic;
        if (typeof parsed.mermaidCode === 'string') whiteboardState.mermaidCode = parsed.mermaidCode;
        if (Array.isArray(parsed.desmosEquations)) {
          whiteboardState.desmosEquations = parsed.desmosEquations;
        }
        if (typeof parsed.drawingShapeCount === 'number') {
          whiteboardState.drawingShapeCount = parsed.drawingShapeCount;
        }

        // Inject concise real-time diff into chat context when the learner edits sandbox code manually
        // so the model immediately knows what changed without waiting for screen sharing.
        if (parsed.userEdited && parsed.diffSummary) {
          const nextCtx = agent.chatCtx.copy();
          nextCtx.addMessage({
            role: 'user',
            content: `[LIVE WHITEBOARD CODE EDIT by learner in ${whiteboardState.sandboxLanguage || 'react'}]: ${parsed.diffSummary.slice(0, 900)}`,
          });
          await agent.updateChatCtx(nextCtx);
        }
      } catch {
        // ignore malformed sync
      }
    });

    const handleIncomingVisionFrame = async (opts: {
      rawBase64: string;
      mimeType: string;
      source: 'camera' | 'screen' | 'whiteboard';
      prompt?: string;
    }) => {
      const { rawBase64, mimeType, source, prompt } = opts;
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

      // Stream live screen & camera frames straight into Gemini 4 Live's WebSocket immediately.
      const pushedToLive = source !== 'whiteboard' ? pushFrameToGeminiLive(frame) : false;

      for (let i = pendingVisionWaiters.length - 1; i >= 0; i--) {
        pendingVisionWaiters[i]?.(frame);
      }

      // Silent background frames: skip slow REST pre-warming when Gemini Live already received the pixels directly.
      if (!prompt) {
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
    ctx.room.registerTextStreamHandler('synap.vision.state', async (reader) => {
      try {
        const raw = await reader.readAll();
        const parsed = JSON.parse(raw) as { source?: string; active?: boolean };
        if (parsed.source === 'screen' || parsed.source === 'camera') {
          const active = Boolean(parsed.active);
          if (parsed.source === 'screen') {
            screenShareActive = active;
          } else {
            cameraActive = active;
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

        await handleIncomingVisionFrame({
          rawBase64,
          mimeType: reader.info.mimeType || 'image/jpeg',
          source,
          prompt,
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
      const greetingInstructions = meta.topic
        ? `Greet the learner warmly in 1-2 short sentences and start helping with "${meta.topic}"${preloadedDoc ? ' using the uploaded study document' : ''}. Call a visual whiteboard tool if helpful.`
        : 'Greet the learner warmly in 1-2 short sentences as Synap AI and ask what you can build, visualize, or explore together today.';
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
            question?: string;
            selectedOption?: string;
            isCorrect?: boolean;
          };
          if (evt.type === 'QUIZ_ANSWER' && evt.question) {
            if (!evt.isCorrect && ownerId) {
              const qText = evt.question.trim().slice(0, 400);
              const weakLabel = (meta.topic || qText.slice(0, 60)).trim().slice(0, 80);
              void queryFast(
                `INSERT INTO learner_profiles (owner_id, preferred_style, mastered_concepts, weak_spots, created_at, updated_at)
                 VALUES ($1, 'visual', '[]'::jsonb, jsonb_build_array($2::text), NOW(), NOW())
                 ON CONFLICT (owner_id) DO UPDATE SET
                   weak_spots = (
                     SELECT COALESCE(jsonb_agg(DISTINCT val), '[]'::jsonb)
                     FROM jsonb_array_elements_text(learner_profiles.weak_spots || jsonb_build_array($2::text)) AS val
                   ),
                   updated_at = NOW()`,
                [ownerId, weakLabel],
                1200
              ).catch(() => {});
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

// Health check HTTP server for Render/cloud deployments
const port = process.env.PORT || 8080;
if (process.env.RENDER || process.env.PORT) {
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
