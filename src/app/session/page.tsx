"use client";

import { memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Circle,
  Compass,
  Download,
  Eye,
  FileText,
  Film,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  Minimize2,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  PenTool,
  PhoneOff,
  PlaySquare,
  Printer,
  RefreshCw,
  Send,
  Share2,
  Square,
  Upload as UploadIcon,
  Video,
  VideoOff,
  Volume2,
  X as XIcon,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import Logo from "@/components/Logo";
import MathMarkdown from "@/components/MathMarkdown";
import AgentCursorOverlay, {
  type AgentCursorOverlayHandle,
  type CursorTipState,
} from "@/components/AgentCursorOverlay";
import type { TeachBoardExport } from "@/components/TeachBoard";
import type { SketchBatch } from "@/components/DrawingBoard";
import type { QuizData } from "@/components/QuizRenderer";
import { authFetch, ensureAuthSession, type ClientAuthUser } from "@/lib/clientAuth";
import type { CursorCommand } from "@/lib/cursor";
import { summarizeCodeDiff } from "@/lib/diff";
import {
  buildStudyPackMarkdown,
  buildStudyPackPrintableHtml,
  printHtmlDocument,
  type ExportScope,
} from "@/lib/export";
import { renderStudyCardPngDataUrl } from "@/lib/studyCard";
import {
  DEFAULT_SESSION_TITLE,
  deriveSessionTitle,
  isLikelyAutoSessionTitle,
} from "@/lib/sessionTitle";
import {
  BoardActionSchema,
  type BoardAction,
  type BoardActionEnvelope,
} from "@/lib/teachBoard";
import { extractYouTubeId, type YouTubeSearchResult } from "@/lib/youtube";
import {
  coalesceChatMessages,
  dedupeTranscriptTurns,
  isEchoOrDuplicateUserTurn,
  normalizeTranscriptText,
  type TranscriptEntry,
} from "@/lib/transcript";

import {
  LiveKitRoom,
  RoomAudioRenderer,
  TrackToggle,
  DisconnectButton,
  useAudioPlayback,
  useChat,
  useConnectionState,
  useDataChannel,
  useLocalParticipant,
  useRoomContext,
  useTranscriptions,
  useVoiceAssistant,
} from "@livekit/components-react";
import { ConnectionState, Track } from "livekit-client";
import "@livekit/components-styles";

// Lazy-load every whiteboard renderer so initial /session bundle stays tiny and connects fast.
const RendererFallback = () => (
  <div className="flex flex-col items-center justify-center text-slate-400 gap-3 py-16">
    <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
    <p className="text-xs font-bold uppercase tracking-widest">Loading workspace…</p>
  </div>
);

const TeachBoard = dynamic(() => import("@/components/TeachBoard"), {
  ssr: false,
  loading: RendererFallback,
});
const MermaidRenderer = dynamic(() => import("@/components/MermaidRenderer"), {
  ssr: false,
  loading: RendererFallback,
});
const DesmosRenderer = dynamic(() => import("@/components/DesmosRenderer"), {
  ssr: false,
  loading: RendererFallback,
});
const HTMLAppletRenderer = dynamic(() => import("@/components/HTMLAppletRenderer"), {
  ssr: false,
  loading: RendererFallback,
});
const VideoRenderer = dynamic(() => import("@/components/VideoRenderer"), {
  ssr: false,
  loading: RendererFallback,
});
const ManimRenderer = dynamic(() => import("@/components/ManimRenderer"), {
  ssr: false,
  loading: RendererFallback,
});
const GeoGebraRenderer = dynamic(() => import("@/components/GeoGebraRenderer"), {
  ssr: false,
  loading: RendererFallback,
});
const DrawingBoard = dynamic(() => import("@/components/DrawingBoard"), {
  ssr: false,
  loading: RendererFallback,
});
const CodeSandbox = dynamic(() => import("@/components/CodeSandbox"), {
  ssr: false,
  loading: RendererFallback,
});
const QuizRenderer = dynamic(() => import("@/components/QuizRenderer"), {
  ssr: false,
  loading: RendererFallback,
});

type Tab = "chat" | "learning" | "notes" | "summary" | "upload";
type ViewMode =
  | "teach"
  | "mermaid"
  | "desmos"
  | "html"
  | "video"
  | "drawing"
  | "code"
  | "quiz"
  | "manim"
  | "geogebra";

const MODE_TABS: Array<{ id: ViewMode; label: string }> = [
  { id: "teach", label: "Board" },
  { id: "code", label: "Code" },
  { id: "mermaid", label: "Diagram" },
  { id: "desmos", label: "Graph" },
  { id: "geogebra", label: "Geo" },
  { id: "html", label: "Sim" },
  { id: "manim", label: "Manim" },
  { id: "quiz", label: "Quiz" },
  { id: "drawing", label: "Sketch" },
  { id: "video", label: "Video" },
];

function dataUrlToJpegBytes(dataUrl: string): Uint8Array | null {
  try {
    const comma = dataUrl.indexOf(",");
    if (comma === -1) return null;
    const raw = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

interface ChatMsg {
  id: string;
  role: "user" | "ai";
  text: string;
  time: string;
  createdAt?: number;
}

interface LearningRecap {
  covered: string[];
  clearSoFar: string[];
  reviewNext: string[];
  practice: Array<{ question: string; hint: string; answer: string }>;
  nextStep: string;
}

interface SessionUpload {
  id: string;
  name: string;
  size: number;
  kind: "image" | "pdf" | "other";
  dataUrl?: string;
  uploadId?: string;
  aiStatus: "idle" | "analyzing" | "ready" | "error";
  aiContent?: string;
  aiError?: string;
  attachedToAgent?: boolean;
}

interface ToolEventPayload {
  type?: string;
  tool?: string;
  status?: "loading" | "ready" | "error";
  data?: unknown;
  role?: "user" | "assistant";
  key?: string;
  createdAt?: number;
}

interface PointerTarget {
  xPct: number;
  yPct: number;
  label?: string;
  target?: "canvas" | "code";
  line?: number;
  targetId?: string;
  targetNode?: string;
  optionIndex?: number;
}

interface CalloutData {
  title: string;
  summary: string;
  steps: string[];
  activeStepIndex: number;
  pointer?: PointerTarget | null;
}

const formatTimeFromMs = (ms: number) =>
  ms > 0 ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

const VISION_SOURCE_CONFIG = {
  screen: {
    maxWidth: 1024,
    quality: 0.64,
    avgDiffMin: 1.0,
    maxCellDiffMin: 12,
    keepaliveMs: 35_000,
  },
  camera: {
    maxWidth: 640,
    quality: 0.6,
    avgDiffMin: 2.2,
    maxCellDiffMin: 16,
    keepaliveMs: 25_000,
  },
} as const;

const SessionTimer = memo(function SessionTimer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const formatted = `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
  return (
    <div className="hidden sm:flex items-center gap-2 bg-emerald-50/80 backdrop-blur-sm px-3.5 py-2 rounded-full border border-emerald-100 shadow-sm">
      <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
      <span className="text-xs font-bold text-emerald-600 tabular-nums">{formatted}</span>
    </div>
  );
});

function LearningRecapList({
  title,
  icon: Icon,
  items,
  emptyText,
}: {
  title: string;
  icon: typeof BookOpen;
  items: string[];
  emptyText?: string;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <h4 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
        <Icon className="h-3.5 w-3.5 text-indigo-500" /> {title}
      </h4>
      {items.length ? (
        <ul className="space-y-2">
          {items.map((item, index) => (
            <li key={`${index}-${item}`} className="flex gap-2 text-sm leading-5 text-slate-700">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs leading-5 text-slate-500">{emptyText || "Nothing to show yet."}</p>
      )}
    </section>
  );
}

const ChatBubble = memo(function ChatBubble({ message }: { message: ChatMsg }) {
  return (
    <div className={`flex flex-col ${message.role === "user" ? "items-end" : "items-start"}`}>
      <div
        className={`max-w-[85%] rounded-[24px] px-5 py-4 shadow-sm ${
          message.role === "user"
            ? "bg-slate-900 text-white rounded-tr-[6px]"
            : "bg-white border border-slate-200/80 text-slate-800 rounded-tl-[6px]"
        }`}
      >
        <div className="text-sm leading-relaxed whitespace-pre-wrap font-medium">
          {message.role === "ai" ? (
            <div className="prose prose-sm max-w-none prose-p:my-1 prose-headings:my-2 prose-ul:my-1 prose-li:my-0 text-slate-800">
              <MathMarkdown>{message.text}</MathMarkdown>
            </div>
          ) : (
            <p>{message.text}</p>
          )}
        </div>
        <p
          className={`text-[10px] mt-2 font-bold text-right ${
            message.role === "user" ? "text-zinc-300" : "text-slate-400"
          }`}
        >
          {message.time}
        </p>
      </div>
    </div>
  );
});

export default function SessionPage() {
  return (
    <Suspense
      fallback={
        <div className="h-screen flex items-center justify-center text-slate-500">Loading…</div>
      }
    >
      <SessionPageInner />
    </Suspense>
  );
}

const LIVEKIT_ROOM_OPTIONS = {
  adaptiveStream: true,
  dynacast: true,
  // Dual-PC mode avoids livekit-client v2.26's singlePeerConnection teardown race
  // (`NegotiationError: cannot negotiate on closed engine`) during React StrictMode remounts.
  singlePeerConnection: false,
  disconnectOnPageLeave: true,
  audioCaptureDefaults: {
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: true,
  },
  publishDefaults: {
    dtx: true,
    red: true,
  },
};

/**
 * Enables the local microphone only after LiveKit reaches Connected state,
 * preventing React 19 StrictMode double-mount `NegotiationError: cannot negotiate on closed engine`.
 */
function SafeAutoMic() {
  const connectionState = useConnectionState();
  const { localParticipant } = useLocalParticipant();
  const enabledOnceRef = useRef(false);

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected || enabledOnceRef.current) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled || enabledOnceRef.current) return;
      enabledOnceRef.current = true;
      void localParticipant.setMicrophoneEnabled(true).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (/closed engine|disconnected|abort/i.test(msg)) return;
        console.warn("Could not auto-enable microphone:", msg);
      });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [connectionState, localParticipant]);

  return null;
}

function slugifyUserForRoom(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 22);
  return cleaned || "synap-lab";
}

function SessionPageInner() {
  const searchParams = useSearchParams();
  const initialTopic = searchParams.get("topic") || "";
  const initialLearningGoal = searchParams.get("goal") || "";
  const initialUploadId = searchParams.get("uploadId") || "";
  const paramRoom = searchParams.get("room") || "";
  const isRejoin = searchParams.get("rejoin") === "true";

  const roomHashRef = useRef("");
  const [authUser, setAuthUser] = useState<ClientAuthUser | null>(null);
  const [token, setToken] = useState("");
  const [resolvedUploadId, setResolvedUploadId] = useState(initialUploadId);
  const [roomName, setRoomName] = useState(paramRoom);
  const [username, setUsername] = useState("");
  const [learningGoal, setLearningGoal] = useState(initialLearningGoal);
  const [joining, setJoining] = useState(false);
  const userEditedNameRef = useRef(false);
  const userEditedRoomRef = useRef(false);

  const livekitUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;

  // Populate participant name & personalized room slug after mount (avoids SSR hydration mismatch).
  useEffect(() => {
    let active = true;
    const ensureHash = () => {
      if (!roomHashRef.current) {
        roomHashRef.current = Math.random().toString(36).slice(2, 8);
      }
      return roomHashRef.current;
    };
    void ensureAuthSession()
      .then((u) => {
        if (!active) return;
        const hash = ensureHash();
        if (u) setAuthUser(u);
        const acctName = u?.name?.trim();
        if (!userEditedNameRef.current) {
          if (acctName && u && !u.guest) {
            setUsername(acctName);
          } else {
            setUsername((curr) => curr || acctName || "Student");
          }
        }
        if (!paramRoom && !userEditedRoomRef.current) {
          const slug = acctName && u && !u.guest ? slugifyUserForRoom(acctName) : "synap-lab";
          setRoomName(`${slug}-${hash}`);
        }
      })
      .catch(() => {
        if (!active) return;
        const hash = ensureHash();
        if (!paramRoom && !userEditedRoomRef.current) {
          setRoomName((curr) => curr || `synap-lab-${hash}`);
        }
      });
    return () => {
      active = false;
    };
  }, [paramRoom]);

  const connectToRoom = async () => {
    if (!livekitUrl) {
      alert("NEXT_PUBLIC_LIVEKIT_URL is not set in your .env.local!");
      return;
    }
    let cleanRoom = roomName.trim();
    const cleanUser = username.trim() || (authUser && !authUser.guest ? authUser.name : "Student");
    if (!cleanRoom) {
      if (!roomHashRef.current) {
        roomHashRef.current = Math.random().toString(36).slice(2, 8);
      }
      const slug = authUser && !authUser.guest ? slugifyUserForRoom(authUser.name) : "synap-lab";
      cleanRoom = `${slug}-${roomHashRef.current}`;
      setRoomName(cleanRoom);
    }

    setJoining(true);
    try {
      const qs = new URLSearchParams({
        room: cleanRoom,
        username: cleanUser,
      });
      if (initialTopic) qs.set("topic", initialTopic);
      if (learningGoal.trim()) qs.set("goal", learningGoal.trim().slice(0, 180));
      if (initialUploadId) qs.set("uploadId", initialUploadId);
      if (isRejoin) qs.set("rejoin", "true");
      if (!isRejoin && !paramRoom) qs.set("checkExisting", "true");

      const res = await authFetch(`/api/livekit?${qs.toString()}`);
      const data = await res.json();
      if (res.ok && data.token) {
        if (typeof data.uploadId === "string" && data.uploadId) {
          setResolvedUploadId(data.uploadId);
        }
        // Keep the browser URL cleanly reflecting the active room slug (e.g. /session?room=kundan-a1b2c3).
        const urlQs = new URLSearchParams({ room: cleanRoom });
        if (initialTopic) urlQs.set("topic", initialTopic);
        if (learningGoal.trim()) urlQs.set("goal", learningGoal.trim().slice(0, 180));
        const uid = (typeof data.uploadId === "string" && data.uploadId) || initialUploadId;
        if (uid) urlQs.set("uploadId", uid);
        window.history.replaceState(null, "", `/session?${urlQs.toString()}`);
        setToken(data.token);
      } else {
        alert(data.error || "Failed to get token");
      }
    } catch (e) {
      console.error(e);
      alert("Error connecting to LiveKit room");
    } finally {
      setJoining(false);
    }
  };

  if (token === "") {
    return (
      <div className="h-screen flex items-center justify-center bg-[#fafafa] relative px-4">
        <Link
          href="/"
          className="absolute top-7 left-7 flex items-center gap-2 text-sm text-slate-500 hover:text-slate-950 transition-colors font-medium no-underline"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </Link>
        <div className="max-w-[400px] w-full rounded-2xl border border-slate-200/90 bg-white p-8 shadow-[0_20px_50px_-20px_rgba(15,23,42,0.12)]">
          <div className="flex flex-col items-center text-center mb-7">
            <Logo iconOnly size="md" className="mb-4" />
            <h1 className="text-2xl font-bold tracking-[-0.025em] text-slate-950">Synap Lab</h1>
            <p className="text-sm text-slate-500 mt-1">
              {authUser && !authUser.guest
                ? `Signed in as ${authUser.name}`
                : "Connect to the real-time AI whiteboard."}
            </p>
          </div>

          {initialTopic && (
            <div className="mb-5 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700">
              <span>Topic:</span>
              <span className="font-semibold text-slate-950 truncate">{initialTopic}</span>
            </div>
          )}

          <div className="space-y-4 mb-6 text-left">
            <div>
              <label className="block text-xs font-medium mb-1.5 text-slate-700">Your Name</label>
              <input
                value={username}
                placeholder={authUser && !authUser.guest ? authUser.name : "Student"}
                onChange={(e) => {
                  userEditedNameRef.current = true;
                  setUsername(e.target.value);
                }}
                onKeyDown={(e) => e.key === "Enter" && !joining && connectToRoom()}
                className="w-full h-10 px-3.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-950 placeholder:text-slate-400 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5 text-slate-700">Room Name</label>
              <input
                value={roomName}
                placeholder="your-name-xxxxxx"
                onChange={(e) => {
                  userEditedRoomRef.current = true;
                  setRoomName(e.target.value);
                }}
                onKeyDown={(e) => e.key === "Enter" && !joining && connectToRoom()}
                className="w-full h-10 px-3.5 rounded-lg border border-slate-200 bg-white text-sm font-mono text-slate-950 placeholder:text-slate-400 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
              />
              <p className="mt-1.5 text-[11px] font-mono text-slate-400 truncate">
                /session?room={roomName.trim() || "…"}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5 text-slate-700">
                Learning goal <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                value={learningGoal}
                maxLength={180}
                placeholder="What do you want to learn?"
                onChange={(e) => setLearningGoal(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !joining && connectToRoom()}
                className="w-full h-10 px-3.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-950 placeholder:text-slate-400 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
              />
              <p className="mt-1.5 text-[11px] text-slate-400">
                Synap can shape the lesson around your goal and check in as you go.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void connectToRoom()}
            disabled={joining}
            className="w-full h-10 rounded-lg bg-slate-950 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            style={{ backgroundImage: "var(--gradient-primary)" }}
          >
            {joining ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Connecting…
              </>
            ) : isRejoin ? (
              "Resume Session"
            ) : (
              "Join Session"
            )}
          </button>

          {!livekitUrl && (
            <div className="mt-4 p-3 rounded-lg bg-rose-50 text-rose-700 text-xs text-left border border-rose-200">
              Missing NEXT_PUBLIC_LIVEKIT_URL in .env.local
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <LiveKitRoom
      video={false}
      audio={false}
      token={token}
      serverUrl={livekitUrl}
      options={LIVEKIT_ROOM_OPTIONS}
      data-lk-theme="default"
      style={{ height: "100dvh", display: "flex", flexDirection: "column" }}
      onError={(err) => {
        if (/cannot negotiate on closed engine/i.test(err?.message || "")) return;
        console.error("LiveKit room error:", err);
      }}
      onDisconnected={() => setToken("")}
    >
      <SafeAutoMic />
      <ActiveSessionUI initialUploadId={resolvedUploadId} initialLearningGoal={learningGoal.trim()} />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}

function ActiveSessionUI({
  initialUploadId = "",
  initialLearningGoal = "",
}: {
  initialUploadId?: string;
  initialLearningGoal?: string;
}) {
  const [sideOpen, setSideOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("chat");
  const [mobileWorkspace, setMobileWorkspace] = useState<"board" | "chat">("board");
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [learningGoal, setLearningGoal] = useState(initialLearningGoal);
  const [learningRecap, setLearningRecap] = useState<LearningRecap | null>(null);
  const [learningRecapLoading, setLearningRecapLoading] = useState(false);
  const [learningRecapError, setLearningRecapError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  const [mermaidCode, setMermaidCode] = useState<string>(
    `flowchart LR
    U["You (Voice, Text, Camera, Screen)"] -->|WebRTC| LK["LiveKit Edge Room"]
    LK <-->|Native Audio| GL["Gemini 4 Live Tutor"]
    U -.->|Live Edits| WB["Live Whiteboard Sync"]
    WB -->|Zero-Lag Context| GL
    GL -->|Tool Calls| OUT["Interactive Whiteboard"]
    OUT --> C1["Code Sandbox (React/JS/TS/Vue)"]
    OUT --> C2["3D Simulations and Manim Video"]
    OUT --> C3["Mermaid, Desmos and GeoGebra"]
    OUT --> C4["Drawing Board, Quiz and Jarvis HUD"]`
  );
  const [appletLoading, setAppletLoading] = useState(false);
  const [manimLoading, setManimLoading] = useState(false);
  const [manimElapsedSec, setManimElapsedSec] = useState(0);
  const [videoLoading, setVideoLoading] = useState(false);

  const sp = useSearchParams();
  const seedTopic = sp.get("topic") || "";
  const [baseTopic, setTopic] = useState(seedTopic || DEFAULT_SESSION_TITLE);
  const [topicAuto, setTopicAuto] = useState(!seedTopic);
  const [topicAiGenerated, setTopicAiGenerated] = useState(false);
  const [topicAiGeneratedAtMessageCount, setTopicAiGeneratedAtMessageCount] = useState(0);

  const [viewMode, setViewMode] = useState<ViewMode>("teach");
  const [teachActions, setTeachActions] = useState<BoardActionEnvelope[]>([]);
  const [teachHydratedCount, setTeachHydratedCount] = useState(0);
  const [teachRedoStack, setTeachRedoStack] = useState<BoardActionEnvelope[]>([]);
  const [sketchBatch, setSketchBatch] = useState<SketchBatch | null>(null);
  const [sketchSyncStatus, setSketchSyncStatus] = useState<"idle" | "syncing" | "synced">("idle");
  const sketchSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [cursorCmd, setCursorCmd] = useState<CursorCommand | null>(null);
  const [manimReadyBadge, setManimReadyBadge] = useState(false);
  const [simReadyBadge, setSimReadyBadge] = useState(false);
  const [videoReadyBadge, setVideoReadyBadge] = useState(false);
  const [desmosEquations, setDesmosEquations] = useState<string[]>([]);
  const [htmlAppletCode, setHtmlAppletCode] = useState<string>("");
  const [videoId, setVideoId] = useState<string>("");
  const [videoTitle, setVideoTitle] = useState<string>("");
  const [videoChannel, setVideoChannel] = useState<string>("");
  const [videoQuery, setVideoQuery] = useState<string>("");
  const [videoResults, setVideoResults] = useState<YouTubeSearchResult[]>([]);
  const [videoError, setVideoError] = useState<string>("");
  const [manimVideoUrl, setManimVideoUrl] = useState<string>("");
  const [manimError, setManimError] = useState<string>("");
  const [lastManimTopic, setLastManimTopic] = useState<string>("");
  const [geogebraCommands, setGeogebraCommands] = useState<string[]>([]);
  const [geogebraApp, setGeogebraApp] = useState<
    "graphing" | "geometry" | "3d" | "classic" | "scientific"
  >("geometry");

  const [sandboxCode, setSandboxCode] = useState<string>("");
  const [sandboxLang, setSandboxLang] = useState<string>("react");
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const vizLoading = appletLoading || manimLoading || sandboxLoading || videoLoading;
  const [sandboxError, setSandboxError] = useState<string>("");
  const [sandboxTopic, setSandboxTopic] = useState<string>("");
  const [sandboxVersion, setSandboxVersion] = useState<number>(0);

  const [appletError, setAppletError] = useState<string>("");
  const [appletProgressLines, setAppletProgressLines] = useState<number>(0);
  const [lastAppletArgs, setLastAppletArgs] = useState<{ topic: string; context?: string } | null>(
    null
  );
  const [callout, setCallout] = useState<CalloutData | null>(null);
  const [dbOffline, setDbOffline] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [autoFixingLabel, setAutoFixingLabel] = useState<string | null>(null);
  const [cardExportBusy, setCardExportBusy] = useState(false);
  const [pdfExportBusy, setPdfExportBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [pttEnabled, setPttEnabled] = useState(false);
  const [pttHolding, setPttHolding] = useState(false);
  const [cameraMode, setCameraMode] = useState<"study" | "open">("study");
  const [userTurnTimestamps, setUserTurnTimestamps] = useState<Record<string, number>>({});

  const [quizData, setQuizData] = useState<QuizData | null>(null);

  const [notesMd, setNotesMd] = useState<string>("");
  const [summaryMd, setSummaryMd] = useState<string>("");
  const [notesLoading, setNotesLoading] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [sessionUploads, setSessionUploads] = useState<SessionUpload[]>([]);
  const [cameraAutoPaused, setCameraAutoPaused] = useState(false);
  const [screenAutoPaused, setScreenAutoPaused] = useState(false);
  const [sendingVision, setSendingVision] = useState(false);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenStarting, setScreenStarting] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraStarting, setCameraStarting] = useState(false);

  const sessionUploadInputRef = useRef<HTMLInputElement>(null);
  const pipContainerRef = useRef<HTMLDivElement>(null);
  const screenContainerRef = useRef<HTMLDivElement>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const encodeCanvasRef = useRef<{
    screen: HTMLCanvasElement | null;
    camera: HTMLCanvasElement | null;
  }>({ screen: null, camera: null });
  const visionInFlightRef = useRef<{ screen: boolean; camera: boolean }>({
    screen: false,
    camera: false,
  });
  const lastFrameSigRef = useRef<{
    screen: { sig: Uint8Array; sentAt: number } | null;
    camera: { sig: Uint8Array; sentAt: number } | null;
  }>({ screen: null, camera: null });
  const whiteboardStageRef = useRef<HTMLDivElement>(null);
  const cursorOverlayRef = useRef<AgentCursorOverlayHandle>(null);
  const teachExporterRef = useRef<(() => Promise<TeachBoardExport | null>) | null>(null);
  const teachSummaryRef = useRef<string>("Plain whiteboard is open and blank.");
  const teachItemCountRef = useRef<number>(0);
  const sketchSummaryRef = useRef<string>("Sketch board is open and blank.");
  const sketchCountRef = useRef<number>(0);
  const drawingExporterRef = useRef<
    (() => Promise<{ dataUrl: string; shapeCount: number; summary?: string } | null>) | null
  >(null);
  const lastSentRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const viewModeRef = useRef<ViewMode>("teach");
  const sandboxTopicRef = useRef("");
  const chatEnd = useRef<HTMLDivElement>(null);
  const sessionVersionRef = useRef<number>(0);
  const usedModesRef = useRef<Set<ViewMode>>(new Set(["teach"]));
  const uploadIdRef = useRef<string>(initialUploadId);
  const appletFixCountRef = useRef<Map<string, number>>(new Map());
  const codeFixCountRef = useRef<Map<string, number>>(new Map());
  const lastCodeErrRef = useRef<{ msg: string; at: number }>({ msg: "", at: 0 });
  const autoFixTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mermaidFixCountRef = useRef<Map<string, number>>(new Map());
  const geogebraFixCountRef = useRef<Map<string, number>>(new Map());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const manimPollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 3200);
  }, []);

  useEffect(() => {
    viewModeRef.current = viewMode;
    usedModesRef.current.add(viewMode);
  }, [viewMode]);

  useEffect(() => {
    if (!manimLoading) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setManimElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [manimLoading]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (manimPollRef.current) clearTimeout(manimPollRef.current);
      if (sketchSyncTimerRef.current) clearTimeout(sketchSyncTimerRef.current);
      if (autoFixTimerRef.current) clearTimeout(autoFixTimerRef.current);
    };
  }, []);

  // Suppress benign LiveKit teardown DataStreamError when disconnecting mid-stream (StrictMode / room leave).
  useEffect(() => {
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg = reason instanceof Error ? reason.message : String(reason ?? "");
      if (
        /Room disconnected in the middle of receiving data/i.test(msg) ||
        /cannot negotiate on closed engine/i.test(msg)
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => window.removeEventListener("unhandledrejection", onUnhandledRejection);
  }, []);

  const room = useRoomContext();
  const connectionState = useConnectionState();
  const { localParticipant } = useLocalParticipant();
  const { canPlayAudio, startAudio } = useAudioPlayback(room);
  const isCameraOn = Boolean(cameraStream);
  const isScreenSharing = Boolean(screenStream);
  const isMicMuted = !localParticipant.isMicrophoneEnabled;
  const { send: sendChat } = useChat();

  const voiceAssistant = useVoiceAssistant();
  const agentTranscriptions = voiceAssistant.agentTranscriptions;
  const lkTranscriptions = useTranscriptions({ room });

  // Use LiveKit's modern `lk.transcription` text streams as the primary source for both
  // speaker roles so `ParalellTextOutput`'s dual legacy/stream SG_ IDs never stutter or duplicate.
  const orderedAgentTurns = useMemo(() => {
    const streamTurns: TranscriptEntry[] = [];
    for (const stream of lkTranscriptions) {
      if (stream.participantInfo.identity === localParticipant.identity) continue;
      const text = stream.text.trim();
      if (!text) continue;
      streamTurns.push({
        id: stream.streamInfo.attributes?.["lk.segment_id"] || stream.streamInfo.id,
        text,
        final: stream.streamInfo.attributes?.["lk.transcription_final"] === "true",
        createdAt: stream.streamInfo.timestamp || 0,
      });
    }

    const legacyTurns: TranscriptEntry[] = [];
    for (const seg of agentTranscriptions) {
      const text = seg.text.trim();
      if (!text) continue;
      legacyTurns.push({
        id: seg.id,
        text,
        final: Boolean(seg.final),
        createdAt: seg.firstReceivedTime || seg.receivedAt || 0,
      });
    }

    return dedupeTranscriptTurns(streamTurns, legacyTurns);
  }, [agentTranscriptions, lkTranscriptions, localParticipant.identity]);

  const orderedUserTurns = useMemo(() => {
    const streamTurns: TranscriptEntry[] = [];
    for (const stream of lkTranscriptions) {
      if (stream.participantInfo.identity !== localParticipant.identity) continue;
      const text = stream.text.trim();
      if (!text) continue;
      const streamTs = stream.streamInfo.timestamp || 0;
      const serverTs = userTurnTimestamps[normalizeTranscriptText(text)];
      const effectiveTs =
        serverTs && serverTs > 0
          ? streamTs > 0
            ? Math.min(streamTs, serverTs)
            : serverTs
          : streamTs;
      streamTurns.push({
        id: stream.streamInfo.attributes?.["lk.segment_id"] || stream.streamInfo.id,
        text,
        final: stream.streamInfo.attributes?.["lk.transcription_final"] === "true",
        createdAt: effectiveTs,
      });
    }
    return dedupeTranscriptTurns(streamTurns, []);
  }, [lkTranscriptions, localParticipant.identity, userTurnTimestamps]);

  const liveAgentText = useMemo(() => {
    if (orderedAgentTurns.length === 0) return "";
    const last = orderedAgentTurns[orderedAgentTurns.length - 1];
    if (!last.final && voiceAssistant.state === "speaking") {
      return last.text;
    }
    return "";
  }, [orderedAgentTurns, voiceAssistant.state]);

  const allMessages = useMemo(() => {
    const merged = new Map<string, ChatMsg>();
    for (const m of messages) {
      merged.set(m.id, m);
    }
    for (const turn of orderedUserTurns) {
      if (!turn.final) continue;
      if (isEchoOrDuplicateUserTurn(turn, orderedAgentTurns, messages)) continue;
      const id = `u-${turn.id}`;
      if (!merged.has(id)) {
        merged.set(id, {
          id,
          role: "user",
          text: turn.text,
          time: formatTimeFromMs(turn.createdAt),
          createdAt: turn.createdAt,
        });
      }
    }
    const lastIdx = orderedAgentTurns.length - 1;
    for (let idx = 0; idx < orderedAgentTurns.length; idx++) {
      const turn = orderedAgentTurns[idx];
      const isCurrentlyStreaming =
        idx === lastIdx && !turn.final && voiceAssistant.state === "speaking";
      if (isCurrentlyStreaming) continue;

      const id = `a-${turn.id}`;
      if (!merged.has(id)) {
        merged.set(id, {
          id,
          role: "ai",
          text: turn.text,
          time: formatTimeFromMs(turn.createdAt),
          createdAt: turn.createdAt,
        });
      }
    }
    const sorted = Array.from(merged.values()).sort((a, b) => {
      const diff = (a.createdAt ?? 0) - (b.createdAt ?? 0);
      if (diff !== 0) return diff;
      if (a.role === b.role) return 0;
      return a.role === "user" ? -1 : 1;
    });
    return coalesceChatMessages(sorted);
  }, [messages, orderedUserTurns, orderedAgentTurns, voiceAssistant.state]);

  const topic = useMemo(
    () =>
      topicAuto
        ? topicAiGenerated && allMessages.length < topicAiGeneratedAtMessageCount + 8
          ? baseTopic
          : deriveSessionTitle(
            baseTopic,
            {
              messages: allMessages,
              notesMd,
              summaryMd,
              quizData,
            },
            undefined,
            true
          )
        : baseTopic,
    [
      baseTopic,
      topicAuto,
      topicAiGenerated,
      topicAiGeneratedAtMessageCount,
      allMessages,
      notesMd,
      summaryMd,
      quizData,
    ]
  );

  // Postgres session hydration + debounced save (finalized state only)
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (!room?.name) return;
    authFetch(`/api/session?room=${encodeURIComponent(room.name)}`)
      .then(async (res) => {
        if (!res.ok) {
          setDbOffline(true);
          return null;
        }
        setDbOffline(false);
        return res.json();
      })
      .then((data) => {
        if (typeof data?.version === "number") {
          sessionVersionRef.current = data.version;
        }
        if (typeof data?.uploadId === "string" && data.uploadId && !uploadIdRef.current) {
          uploadIdRef.current = data.uploadId;
        }
        if (typeof data?.shareToken === "string" && data.shareToken) {
          setShareToken(data.shareToken);
        }
        if (!seedTopic && typeof data?.topic === "string" && data.topic) {
          setTopic(data.topic);
        }
        if (data?.state) {
          const s = data.state;
          if (!seedTopic) {
            setTopicAuto(
              typeof data.topicAuto === "boolean"
                ? data.topicAuto
                : typeof s.topicAuto === "boolean"
                  ? s.topicAuto
                  : isLikelyAutoSessionTitle(data.topic || s.topic, s)
            );
          }
          if (typeof s.topic === "string" && s.topic && !seedTopic) setTopic(s.topic);
          setTopicAiGenerated(s.topicAiGenerated === true);
          setTopicAiGeneratedAtMessageCount(
            typeof s.topicAiGeneratedAtMessageCount === "number"
              ? s.topicAiGeneratedAtMessageCount
              : 0
          );
          if (Array.isArray(s.usedModes)) {
            for (const m of s.usedModes) usedModesRef.current.add(m as ViewMode);
          }
          if (Array.isArray(s.messages)) setMessages(s.messages);
          if (typeof s.mermaidCode === "string") setMermaidCode(s.mermaidCode);
          if (s.viewMode) setViewMode(s.viewMode);
          if (Array.isArray(s.desmosEquations)) setDesmosEquations(s.desmosEquations);
          if (typeof s.htmlAppletCode === "string") setHtmlAppletCode(s.htmlAppletCode);
          if (typeof s.videoId === "string") setVideoId(s.videoId);
          if (Array.isArray(s.geogebraCommands)) setGeogebraCommands(s.geogebraCommands);
          if (s.geogebraApp) setGeogebraApp(s.geogebraApp);
          if (typeof s.sandboxCode === "string") setSandboxCode(s.sandboxCode);
          if (typeof s.sandboxLang === "string") setSandboxLang(s.sandboxLang);
          if (s.quizData) setQuizData(s.quizData);
          if (Array.isArray(s.teachActions)) {
            const loaded = s.teachActions as BoardActionEnvelope[];
            setTeachActions(loaded);
            setTeachHydratedCount(loaded.length);
          }
          if (typeof s.notesMd === "string") setNotesMd(s.notesMd);
          if (typeof s.summaryMd === "string") setSummaryMd(s.summaryMd);
          if (!initialLearningGoal && typeof s.learningGoal === "string") {
            setLearningGoal(s.learningGoal);
          }
          if (s.learningRecap && typeof s.learningRecap === "object") {
            setLearningRecap(s.learningRecap as LearningRecap);
          }
          if (typeof s.manimVideoUrl === "string") setManimVideoUrl(s.manimVideoUrl);
        }
      })
      .catch(() => setDbOffline(true))
      .finally(() => setHydrated(true));
  }, [initialLearningGoal, room?.name, seedTopic]);

  const buildSessionPayload = useCallback(() => {
    const usedModes = Array.from(usedModesRef.current);
    return {
      room: room.name,
      expectedVersion: sessionVersionRef.current > 0 ? sessionVersionRef.current : undefined,
      state: {
        topic,
        learningGoal: learningGoal || undefined,
        learningRecap: learningRecap || undefined,
        topicAuto,
        topicAiGenerated,
        topicAiGeneratedAtMessageCount,
        ...(uploadIdRef.current ? { uploadId: uploadIdRef.current } : {}),
        messages: allMessages,
        mermaidCode,
        viewMode,
        usedModes,
        desmosEquations,
        htmlAppletCode,
        videoId,
        sandboxCode,
        sandboxLang,
        quizData,
        geogebraCommands,
        geogebraApp,
        teachActions: teachActions.slice(-300),
        notesMd: notesMd || undefined,
        summaryMd: summaryMd || undefined,
        manimVideoUrl:
          manimVideoUrl && !manimVideoUrl.startsWith("data:") ? manimVideoUrl : undefined,
      },
    };
  }, [
    room.name,
    topic,
    learningGoal,
    learningRecap,
    topicAuto,
    topicAiGenerated,
    topicAiGeneratedAtMessageCount,
    allMessages,
    mermaidCode,
    viewMode,
    desmosEquations,
    htmlAppletCode,
    videoId,
    sandboxCode,
    sandboxLang,
    quizData,
    geogebraCommands,
    geogebraApp,
    teachActions,
    notesMd,
    summaryMd,
    manimVideoUrl,
  ]);

  useEffect(() => {
    if (!room?.name || !hydrated || dbOffline) return;
    const timeout = setTimeout(() => {
      void (async () => {
        const boardSnap =
          teachActions.length > 0 && teachExporterRef.current
            ? await teachExporterRef.current().catch(() => null)
            : null;
        const payload = {
          ...buildSessionPayload(),
          ...(boardSnap?.thumbnailDataUrl ? { thumbnail: boardSnap.thumbnailDataUrl } : {}),
        };
        try {
          const res = await authFetch("/api/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (res.status === 409) {
            const conflict = (await res.json().catch(() => ({}))) as { version?: number };
            if (typeof conflict.version === "number") sessionVersionRef.current = conflict.version;
            return;
          }
          if (!res.ok) {
            setDbOffline(true);
            return;
          }
          const ok = (await res.json().catch(() => ({}))) as { version?: number };
          if (typeof ok.version === "number") sessionVersionRef.current = ok.version;
        } catch {
          setDbOffline(true);
        }
      })();
    }, 2000);
    return () => clearTimeout(timeout);
  }, [hydrated, dbOffline, room?.name, teachActions.length, buildSessionPayload]);

  const retrySessionSync = useCallback(async () => {
    if (!room.name) return;
    try {
      const boardSnap =
        teachActions.length > 0 && teachExporterRef.current
          ? await teachExporterRef.current().catch(() => null)
          : null;
      const res = await authFetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...buildSessionPayload(),
          ...(boardSnap?.thumbnailDataUrl ? { thumbnail: boardSnap.thumbnailDataUrl } : {}),
        }),
      });
      if (res.ok) {
        const ok = (await res.json().catch(() => ({}))) as { version?: number };
        if (typeof ok.version === "number") sessionVersionRef.current = ok.version;
        setDbOffline(false);
      } else {
        setDbOffline(true);
      }
    } catch {
      setDbOffline(true);
    }
  }, [room.name, teachActions.length, buildSessionPayload]);

  const stopAgentSpeaking = useCallback(async () => {
    try {
      const data = new TextEncoder().encode("STOP_SPEAKING");
      await room.localParticipant.publishData(data, { reliable: true });
    } catch (e) {
      console.error("Failed to send stop command:", e);
    }
  }, [room]);

  const generateApplet = useCallback(async (args: { topic: string; context?: string }) => {
    setLastAppletArgs(args);
    setSimReadyBadge(false);
    setAppletLoading(true);
    setViewMode("html");
    setAppletError("");
    setAppletProgressLines(0);
    if (!args.context) {
      setHtmlAppletCode("");
    }
    showToast(`Building simulation: ${args.topic.slice(0, 42)}${args.topic.length > 42 ? "…" : ""}`);
    try {
      const res = await authFetch("/api/visualize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: args.topic,
          context: args.context,
          type: "applet",
          stream: true,
        }),
      });

      if (!res.ok) {
        let errMsg = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson?.error) errMsg = String(errJson.error);
        } catch {
          // ignore non-JSON body
        }
        throw new Error(errMsg);
      }

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let receivedDone = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            for (const line of frame.split("\n")) {
              if (!line.startsWith("data: ")) continue;
              const evt = JSON.parse(line.slice(6)) as {
                progress?: number;
                done?: boolean;
                htmlCode?: string;
                error?: string;
              };
              if (typeof evt.progress === "number") {
                setAppletProgressLines(evt.progress);
              }
              if (evt.error) {
                throw new Error(evt.error);
              }
              if (evt.done && evt.htmlCode) {
                setHtmlAppletCode(evt.htmlCode);
                setAppletError("");
                setAutoFixingLabel(null);
                receivedDone = true;
                if (viewModeRef.current !== "html") {
                  setSimReadyBadge(true);
                  showToast("Simulation ready — open Sim tab");
                }
              }
            }
          }
        }
        if (!receivedDone) {
          throw new Error("Simulation stream closed before completion");
        }
      } else {
        const data = await res.json();
        if (data.htmlCode) {
          setHtmlAppletCode(data.htmlCode);
          if (viewModeRef.current !== "html") {
            setSimReadyBadge(true);
            showToast("Simulation ready — open Sim tab");
          }
        } else {
          throw new Error(data.error || "Simulation returned empty HTML");
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to generate simulation";
      console.warn("Applet gen error:", msg);
      setAppletError(msg);
    } finally {
      setAppletLoading(false);
      cursorOverlayRef.current?.hide();
    }
  }, [showToast]);

  const generateManim = useCallback(async (manimTopic: string) => {
    if (manimPollRef.current) {
      clearTimeout(manimPollRef.current);
      manimPollRef.current = null;
    }
    setLastManimTopic(manimTopic);
    setManimReadyBadge(false);
    setManimElapsedSec(0);
    setManimLoading(true);
    setViewMode("manim");
    setManimVideoUrl("");
    setManimError("");
    showToast(`Rendering Manim: ${manimTopic.slice(0, 40)}${manimTopic.length > 40 ? "…" : ""}`);
    try {
      const res = await authFetch("/api/manim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: manimTopic, async: true }),
      });
      const data = (await res.json()) as {
        videoUrl?: string;
        videoDataUrl?: string;
        jobId?: string;
        status?: string;
        error?: string;
      };
      if (!res.ok && res.status !== 202) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      const directUrl = data.videoUrl || data.videoDataUrl;
      if (directUrl) {
        setManimVideoUrl(directUrl);
        setManimLoading(false);
        cursorOverlayRef.current?.hide();
        if (viewModeRef.current !== "manim") {
          setManimReadyBadge(true);
          showToast("Manim animation finished rendering");
        }
        return;
      }
      if (res.status === 202 && data.jobId) {
        const jobId = data.jobId;
        let attempts = 0;
        const poll = async () => {
          attempts += 1;
          try {
            const pRes = await authFetch(`/api/manim?jobId=${encodeURIComponent(jobId)}`);
            const pData = (await pRes.json()) as {
              status?: string;
              videoUrl?: string;
              videoDataUrl?: string;
              error?: string;
            };
            const url = pData.videoUrl || pData.videoDataUrl;
            if (pData.status === "ready" && url) {
              setManimVideoUrl(url);
              setManimLoading(false);
              cursorOverlayRef.current?.hide();
              if (viewModeRef.current !== "manim") {
                setManimReadyBadge(true);
                showToast("Manim animation finished rendering");
              }
              return;
            }
            if (pData.status === "error") {
              setManimError(pData.error || "Manim render failed");
              setManimLoading(false);
              return;
            }
            if (attempts >= 45) {
              setManimError("Manim render timed out. Try a simpler animation.");
              setManimLoading(false);
              return;
            }
            manimPollRef.current = setTimeout(() => void poll(), 2500);
          } catch {
            if (attempts >= 45) {
              setManimError("Lost connection while waiting for Manim render.");
              setManimLoading(false);
              return;
            }
            manimPollRef.current = setTimeout(() => void poll(), 3000);
          }
        };
        manimPollRef.current = setTimeout(() => void poll(), 2000);
        return;
      }
      throw new Error(data?.error || "Manim returned no video output");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Manim animation failed";
      console.warn("Manim gen error:", msg);
      setManimError(msg);
      setManimLoading(false);
    }
  }, [showToast]);

  const handleSelectVideo = useCallback(
    (rawInput: string, meta?: { title?: string; channel?: string }) => {
      const trimmed = rawInput.trim();
      setVideoError("");
      setVideoLoading(false);
      if (!trimmed) {
        setVideoId("");
        setVideoTitle("");
        setVideoChannel("");
        return;
      }
      const extracted = extractYouTubeId(trimmed);
      setVideoId(extracted || trimmed);
      setVideoTitle(meta?.title || "");
      setVideoChannel(meta?.channel || "");
      setVideoReadyBadge(false);
    },
    []
  );

  const searchYouTube = useCallback(
    async (query: string) => {
      const clean = query.trim();
      if (!clean) return;
      const directId = extractYouTubeId(clean);
      if (directId) {
        handleSelectVideo(directId);
        return;
      }
      if (clean.length < 2) return;
      setVideoQuery(clean);
      setVideoError("");
      setVideoLoading(true);
      setVideoReadyBadge(false);
      setViewMode("video");
      showToast(`Searching YouTube: ${clean.slice(0, 40)}${clean.length > 40 ? "…" : ""}`);
      try {
        const res = await authFetch(`/api/youtube?q=${encodeURIComponent(clean)}`);
        const json = (await res.json()) as {
          results?: YouTubeSearchResult[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        const results = Array.isArray(json.results) ? json.results : [];
        setVideoResults(results);
        if (results.length === 0) {
          setVideoError(`No embeddable YouTube video found for "${clean}".`);
          return;
        }
        const top = results[0];
        setVideoId(top.videoId);
        setVideoTitle(top.title);
        setVideoChannel(top.channel);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not search YouTube";
        setVideoError(msg);
      } finally {
        setVideoLoading(false);
      }
    },
    [handleSelectVideo, showToast]
  );

  const sendWhiteboardSync = useCallback(
    async (payload: Record<string, unknown>) => {
      if (!room?.name) return;
      const fullPayload = { ...payload };
      const json = JSON.stringify(fullPayload);
      // 1) Primary: LiveKit text stream (`synap.whiteboard`)
      if (room.state === ConnectionState.Connected) {
        try {
          await room.localParticipant.sendText(json, { topic: "synap.whiteboard" });
          return;
        } catch (err) {
          console.warn("synap.whiteboard sendText failed, falling back to publishData:", err);
        }
        // 2) Secondary: reliable data packet (`WHITEBOARD_SYNC`)
        const dataBytes = new TextEncoder().encode(
          JSON.stringify({ type: "WHITEBOARD_SYNC", ...fullPayload })
        );
        if (dataBytes.byteLength <= 14_000) {
          try {
            await room.localParticipant.publishData(dataBytes, { reliable: true });
            return;
          } catch (err) {
            console.warn("WHITEBOARD_SYNC publishData failed, falling back to relay:", err);
          }
        }
      }
      // 3) Guaranteed server-side LiveKit REST relay (works even if WebRTC publisher DC is wedged)
      if (json.length <= 28_000) {
        try {
          await authFetch("/api/livekit/send", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              room: room.name,
              type: "WHITEBOARD_SYNC",
              payload: fullPayload,
            }),
          });
        } catch (err) {
          console.warn("WHITEBOARD_SYNC relay failed:", err);
        }
      }
    },
    [room]
  );

  // Sync active mode and current board snapshot whenever the LiveKit room connects/reconnects.
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) return;
    void sendWhiteboardSync({
      viewMode: viewModeRef.current,
      teachSummary: teachSummaryRef.current.slice(0, 4500),
      teachItemCount: teachItemCountRef.current,
      drawingSummary: sketchSummaryRef.current.slice(0, 2000),
      drawingShapeCount: sketchCountRef.current,
    });
  }, [connectionState, sendWhiteboardSync]);

  const triggerCursorChoreography = useCallback((cmd: CursorCommand) => {
    const stamped = { ...cmd, nonce: cmd.nonce ?? Date.now() };
    setCursorCmd(stamped);
    cursorOverlayRef.current?.moveTo(stamped);
  }, []);

  const applyToolEvent = useCallback(
    (payload: ToolEventPayload) => {
      if (
        payload.type === "TURN_TIMESTAMP" &&
        payload.role === "user" &&
        typeof payload.key === "string" &&
        payload.key &&
        typeof payload.createdAt === "number" &&
        payload.createdAt > 0
      ) {
        const key = payload.key;
        const ts = payload.createdAt;
        setUserTurnTimestamps((prev) => {
          const existing = prev[key];
          if (existing !== undefined && existing <= ts) return prev;
          return { ...prev, [key]: ts };
        });
        return;
      }
      if (payload.type !== "TOOL_CALL") return;

      if (payload.tool === "board_draw" && payload.data && typeof payload.data === "object") {
        const d = payload.data as { actions?: unknown; spokenNote?: string };
        if (Array.isArray(d.actions)) {
          const validEnvelopes: BoardActionEnvelope[] = [];
          const now = Date.now();
          for (let i = 0; i < d.actions.length; i++) {
            const parsed = BoardActionSchema.safeParse(d.actions[i]);
            if (parsed.success) {
              validEnvelopes.push({
                id: `ai-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
                action: parsed.data,
                author: "ai",
                createdAt: now + i,
                ...(i === 0 && d.spokenNote ? { spokenNote: d.spokenNote } : {}),
              });
            }
          }
          if (validEnvelopes.length > 0) {
            setTeachActions((curr) => [...curr, ...validEnvelopes].slice(-360));
            setTeachRedoStack([]);
            setViewMode("teach");
          }
        }
      } else if (payload.tool === "show_desmos_graph" && Array.isArray(payload.data)) {
        const eqs = payload.data as string[];
        setDesmosEquations(eqs);
        setViewMode("desmos");
        triggerCursorChoreography({
          xPct: 52,
          yPct: 48,
          tool: "pen",
          label: "Plotting",
          durationMs: 420,
        });
      } else if (payload.tool === "show_mermaid_diagram" && typeof payload.data === "string") {
        setMermaidCode(payload.data);
        setViewMode("mermaid");
        triggerCursorChoreography({
          xPct: 48,
          yPct: 42,
          tool: "pen",
          label: "Drawing diagram",
          durationMs: 450,
        });
      } else if (payload.tool === "generate_interactive_applet" && payload.data) {
        if (typeof payload.data === "string") {
          appletFixCountRef.current.delete(payload.data);
          void generateApplet({ topic: payload.data });
        } else {
          const d = payload.data as { topic?: string; context?: string };
          if (d.topic) {
            appletFixCountRef.current.delete(d.topic);
            void generateApplet({ topic: d.topic, context: d.context });
          }
        }
      } else if (payload.tool === "generate_manim_video" && typeof payload.data === "string") {
        void generateManim(payload.data);
      } else if (payload.tool === "show_geogebra_construction" && payload.data) {
        const d = payload.data as {
          commands?: string[];
          appName?: "graphing" | "geometry" | "3d" | "classic" | "scientific";
        };
        if (Array.isArray(d.commands)) setGeogebraCommands(d.commands);
        if (d.appName) setGeogebraApp(d.appName);
        setViewMode("geogebra");
        triggerCursorChoreography({
          xPct: 56,
          yPct: 48,
          tool: "pen",
          label: "Constructing",
          durationMs: 450,
        });
      } else if (payload.tool === "play_educational_video" && payload.data) {
        if (typeof payload.data === "string") {
          setVideoLoading(false);
          setVideoError("");
          setVideoId(payload.data);
          setVideoTitle("");
          setVideoChannel("");
          setVideoReadyBadge(false);
          setViewMode("video");
          cursorOverlayRef.current?.hide();
        } else if (typeof payload.data === "object") {
          const d = payload.data as {
            query?: string;
            videoId?: string;
            title?: string;
            channel?: string;
            results?: YouTubeSearchResult[];
            error?: string;
          };
          if (typeof d.query === "string") setVideoQuery(d.query);
          if (payload.status === "loading") {
            setVideoLoading(true);
            setVideoError("");
            setVideoReadyBadge(false);
            setViewMode("video");
            showToast(
              `Searching YouTube${d.query ? `: ${d.query.slice(0, 38)}${d.query.length > 38 ? "…" : ""}` : "…"}`
            );
          } else if (payload.status === "error") {
            setVideoLoading(false);
            setVideoError(d.error || "No embeddable YouTube video found.");
          } else {
            setVideoLoading(false);
            setVideoError("");
            if (Array.isArray(d.results)) setVideoResults(d.results);
            if (d.videoId) {
              setVideoId(d.videoId);
              setVideoTitle(d.title || "");
              setVideoChannel(d.channel || "");
            }
            if (viewModeRef.current !== "video") {
              setVideoReadyBadge(true);
              showToast(`Playing video${d.title ? `: ${d.title.slice(0, 36)}…` : ""}`);
            }
            setViewMode("video");
            cursorOverlayRef.current?.hide();
          }
        }
      } else if (payload.tool === "open_drawing_board") {
        setViewMode("drawing");
        cursorOverlayRef.current?.hide();
      } else if (payload.tool === "sketch_draw" && payload.data && typeof payload.data === "object") {
        const d = payload.data as SketchBatch;
        if (Array.isArray(d.actions) && d.actions.length > 0) {
          setSketchBatch({
            id: d.id || `sk-${Date.now()}`,
            actions: d.actions,
            clearFirst: d.clearFirst,
          });
          setViewMode("drawing");
          cursorOverlayRef.current?.hide();
        }
      } else if (payload.tool === "open_code_editor" && payload.data) {
        const d = payload.data as {
          language?: string;
          initialCode?: string;
          topic?: string;
          error?: string;
        };
        const lang = d.language || "react";
        setSandboxLang(lang);
        if (d.topic) {
          sandboxTopicRef.current = d.topic;
          setSandboxTopic(d.topic);
        }
        if (payload.status === "loading") {
          setSandboxLoading(true);
          setSandboxError("");
          showToast(`Writing ${lang} code${d.topic ? `: ${d.topic.slice(0, 32)}…` : "…"}`);
          triggerCursorChoreography({
            xPct: 26,
            yPct: 36,
            tool: "pointer",
            label: `Writing ${lang}`,
            durationMs: 420,
          });
        } else if (payload.status === "error") {
          setSandboxLoading(false);
          setSandboxError(d.error || "Code generation failed");
          cursorOverlayRef.current?.hide();
        } else {
          setSandboxLoading(false);
          setSandboxError("");
          setAutoFixingLabel(null);
          setSandboxCode(d.initialCode || "");
          setSandboxVersion((v) => v + 1);
          triggerCursorChoreography({
            xPct: 74,
            yPct: 46,
            tool: "pointer",
            label: "Ready",
            click: true,
            durationMs: 450,
          });
        }
        setViewMode("code");
      } else if (payload.tool === "annotate_whiteboard") {
        const nextCallout = payload.data ? (payload.data as CalloutData) : null;
        setCallout(nextCallout);
        if (nextCallout?.pointer) {
          const p = nextCallout.pointer;
          triggerCursorChoreography({
            xPct: p.xPct,
            yPct: p.yPct,
            label: p.label,
            line: p.line,
            targetId: p.targetId,
            targetNode: p.targetNode,
            optionIndex: p.optionIndex,
            tool: "pointer",
            click: true,
          });
        } else if (!nextCallout) {
          cursorOverlayRef.current?.hide();
        }
      } else if (payload.tool === "show_quiz" && payload.data) {
        setQuizData(payload.data as QuizData);
        setViewMode("quiz");
        triggerCursorChoreography({
          xPct: 50,
          yPct: 28,
          tool: "pointer",
          label: "",
          durationMs: 380,
        });
      } else if (payload.tool === "flashcard_saved") {
        showToast("Flashcard saved to SM-2 deck");
      }
    },
    [generateApplet, generateManim, showToast, triggerCursorChoreography]
  );

  // Live animated AI cursor stream (`synap.cursor`)
  useEffect(() => {
    if (!room) return;
    room.registerTextStreamHandler("synap.cursor", async (reader) => {
      try {
        const raw = await reader.readAll();
        const cmd = JSON.parse(raw) as CursorCommand;
        triggerCursorChoreography(cmd);
      } catch {
        // ignore malformed cursor packet
      }
    });
    return () => {
      try {
        room.unregisterTextStreamHandler("synap.cursor");
      } catch {
        // ignore if room already disposed
      }
    };
  }, [room, triggerCursorChoreography]);

  // Primary stream channel for arbitrary-size tool payloads (`synap.tool`)
  useEffect(() => {
    if (!room) return;
    room.registerTextStreamHandler("synap.tool", async (reader) => {
      try {
        const raw = await reader.readAll();
        const payload = JSON.parse(raw) as ToolEventPayload;
        applyToolEvent(payload);
      } catch {
        // ignore malformed stream
      }
    });
    return () => {
      try {
        room.unregisterTextStreamHandler("synap.tool");
      } catch {
        // ignore if room already disposed
      }
    };
  }, [room, applyToolEvent]);

  // Fallback data-packet channel for compatibility
  useDataChannel((msg) => {
    try {
      const decoded = new TextDecoder().decode(msg.payload);
      const payload = JSON.parse(decoded) as ToolEventPayload;
      applyToolEvent(payload);
    } catch {
      // ignore non-JSON data
    }
  });

  // Local-only screen & camera capture (zero WebRTC video encoding/SFU upload overhead)
  const stopVisionSource = useCallback(
    (source: "screen" | "camera") => {
      const streamRef = source === "screen" ? screenStreamRef : cameraStreamRef;
      const videoRef = source === "screen" ? screenVideoRef : cameraVideoRef;
      const active = streamRef.current;
      if (active) {
        for (const track of active.getTracks()) {
          track.onended = null;
          track.stop();
        }
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      lastFrameSigRef.current[source] = null;
      if (source === "screen") {
        setScreenStream(null);
        setScreenAutoPaused(false);
      } else {
        setCameraStream(null);
        setCameraAutoPaused(false);
      }
      room.localParticipant
        .sendText(JSON.stringify({ source, active: false }), {
          topic: "synap.vision.state",
        })
        .catch(() => {});
    },
    [room]
  );

  const toggleVisionSource = useCallback(
    async (source: "screen" | "camera") => {
      const streamRef = source === "screen" ? screenStreamRef : cameraStreamRef;
      if (streamRef.current) {
        stopVisionSource(source);
        return;
      }
      const isStarting = source === "screen" ? screenStarting : cameraStarting;
      if (isStarting) return;

      const mediaApi = navigator.mediaDevices;
      if (
        (source === "screen" && !mediaApi?.getDisplayMedia) ||
        (source === "camera" && !mediaApi?.getUserMedia)
      ) {
        alert(
          source === "screen"
            ? "Screen sharing is not supported in this browser."
            : "Camera access is not supported in this browser."
        );
        return;
      }

      if (source === "screen") setScreenStarting(true);
      else setCameraStarting(true);

      try {
        let stream: MediaStream;
        try {
          stream =
            source === "screen"
              ? await mediaApi.getDisplayMedia({
                  video: { frameRate: { ideal: 2, max: 5 } },
                  audio: false,
                })
              : await mediaApi.getUserMedia({
                  video: {
                    width: { ideal: 640 },
                    height: { ideal: 360 },
                    frameRate: { ideal: 15, max: 24 },
                    facingMode: "user",
                  },
                  audio: false,
                });
        } catch (err) {
          if (
            err instanceof DOMException &&
            (err.name === "NotAllowedError" || err.name === "AbortError")
          ) {
            return;
          }
          stream =
            source === "screen"
              ? await mediaApi.getDisplayMedia({ video: true, audio: false })
              : await mediaApi.getUserMedia({ video: true, audio: false });
        }

        const [videoTrack] = stream.getVideoTracks();
        if (!videoTrack) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        if (source === "screen") {
          try {
            videoTrack.contentHint = "detail";
          } catch {
            // Ignore on browsers where contentHint is read-only
          }
        }
        videoTrack.onended = () => {
          stopVisionSource(source);
        };

        streamRef.current = stream;
        lastFrameSigRef.current[source] = null;
        if (source === "screen") {
          setScreenAutoPaused(false);
          setScreenStream(stream);
        } else {
          setCameraAutoPaused(false);
          setCameraStream(stream);
        }
        room.localParticipant
          .sendText(
            JSON.stringify({
              source,
              active: true,
              ...(source === "camera" ? { mode: cameraMode } : {}),
            }),
            { topic: "synap.vision.state" }
          )
          .catch(() => {});
      } catch (err) {
        console.warn(`${source} capture cancelled or failed:`, err);
      } finally {
        if (source === "screen") setScreenStarting(false);
        else setCameraStarting(false);
      }
    },
    [room, screenStarting, cameraStarting, stopVisionSource, cameraMode]
  );

  const toggleCameraMode = useCallback(() => {
    const next = cameraMode === "study" ? "open" : "study";
    setCameraMode(next);
    if (cameraStreamRef.current) {
      room.localParticipant
        .sendText(JSON.stringify({ source: "camera", active: true, mode: next }), {
          topic: "synap.vision.state",
        })
        .catch(() => {});
    }
    showToast(
      next === "study"
        ? "Camera mode: Study notes & diagrams only"
        : "Camera mode: Open webcam"
    );
  }, [cameraMode, room, showToast]);

  // Push-to-Talk (Spacebar hold-to-talk): prevents laptop-speaker echo & Gemini self-transcription.
  const togglePttMode = useCallback(async () => {
    const next = !pttEnabled;
    setPttEnabled(next);
    setPttHolding(false);
    try {
      await localParticipant.setMicrophoneEnabled(!next);
    } catch {
      // ignore if disconnected
    }
    showToast(next ? "Push-to-Talk ON — hold Space to speak" : "Push-to-Talk OFF — mic always open");
  }, [pttEnabled, localParticipant, showToast]);

  useEffect(() => {
    if (!pttEnabled) return;
    const isEditable = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return Boolean(el && (/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditable(e.target)) return;
      e.preventDefault();
      setPttHolding(true);
      void localParticipant.setMicrophoneEnabled(true).catch(() => {});
    };
    const releaseMic = () => {
      setPttHolding(false);
      void localParticipant.setMicrophoneEnabled(false).catch(() => {});
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      if (isEditable(e.target)) return;
      e.preventDefault();
      releaseMic();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseMic);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseMic);
    };
  }, [pttEnabled, localParticipant]);

  useEffect(() => {
    const videoEl = screenVideoRef.current;
    if (!videoEl) return;
    videoEl.srcObject = screenStream;
    if (screenStream) {
      void videoEl.play().catch(() => {});
    }
  }, [screenStream]);

  useEffect(() => {
    const videoEl = cameraVideoRef.current;
    if (!videoEl) return;
    videoEl.srcObject = cameraStream;
    if (cameraStream) {
      void videoEl.play().catch(() => {});
    }
  }, [cameraStream]);

  useEffect(() => {
    return () => {
      for (const streamRef of [screenStreamRef, cameraStreamRef]) {
        const active = streamRef.current;
        if (active) {
          for (const track of active.getTracks()) {
            track.onended = null;
            track.stop();
          }
          streamRef.current = null;
        }
      }
    };
  }, []);

  // Live Camera & Screen-Share binary JPEG frame sender ("Look at Screen" / "Show AI" + 1 FPS live watching)
  const isScreenWatching = isScreenSharing && !screenAutoPaused;
  const isCameraWatching = isCameraOn && !cameraAutoPaused && !isScreenWatching;

  const captureAndSendVision = useCallback(
    async (source: "camera" | "screen", prompt?: string, force = false) => {
      if (visionInFlightRef.current[source] && !force) return;
      const streamRef = source === "screen" ? screenStreamRef : cameraStreamRef;
      const videoRef = source === "screen" ? screenVideoRef : cameraVideoRef;
      const video = videoRef.current;
      if (!streamRef.current || !video || video.videoWidth === 0 || video.videoHeight === 0) {
        return;
      }

      const cfg = VISION_SOURCE_CONFIG[source];
      const targetW = Math.min(cfg.maxWidth, video.videoWidth);
      const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW);

      // Fast 16x16 grayscale fingerprint avoids encoding & streaming unchanged frames.
      let pendingSig: Uint8Array | null = null;
      let tiny = diffCanvasRef.current;
      if (!tiny) {
        tiny = document.createElement("canvas");
        tiny.width = 16;
        tiny.height = 16;
        diffCanvasRef.current = tiny;
      }
      const tCtx = tiny.getContext("2d", { willReadFrequently: true });
      if (tCtx) {
        tCtx.drawImage(video, 0, 0, 16, 16);
        const pixels = tCtx.getImageData(0, 0, 16, 16).data;
        const sig = new Uint8Array(256);
        for (let i = 0; i < 256; i++) {
          const p = i * 4;
          sig[i] = (pixels[p] + pixels[p + 1] + pixels[p + 2]) / 3;
        }
        if (!force && !prompt) {
          const prev = lastFrameSigRef.current[source];
          if (prev && Date.now() - prev.sentAt < cfg.keepaliveMs) {
            let diffSum = 0;
            let maxDiff = 0;
            for (let i = 0; i < 256; i++) {
              const d = Math.abs(sig[i] - prev.sig[i]);
              diffSum += d;
              if (d > maxDiff) maxDiff = d;
            }
            if (diffSum / 256 < cfg.avgDiffMin && maxDiff < cfg.maxCellDiffMin) return;
          }
        }
        pendingSig = sig;
      }

      let canvas = encodeCanvasRef.current[source];
      if (!canvas) {
        canvas = document.createElement("canvas");
        encodeCanvasRef.current[source] = canvas;
      }
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) return;

      ctx2d.drawImage(video, 0, 0, targetW, targetH);

      visionInFlightRef.current[source] = true;
      if (prompt) setSendingVision(true);
      try {
        const toJpegBytes = async (q: number): Promise<Uint8Array | null> => {
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, "image/jpeg", q)
          );
          if (!blob) return null;
          return new Uint8Array(await blob.arrayBuffer());
        };

        let bytes = await toJpegBytes(cfg.quality);
        if (bytes && bytes.byteLength > 450_000) {
          bytes = await toJpegBytes(0.48);
        }
        if (!bytes || bytes.byteLength === 0) return;
        if (!streamRef.current) return;

        await room.localParticipant.sendBytes(bytes, {
          topic: "synap.vision.bin",
          mimeType: "image/jpeg",
          compress: false,
          attributes: {
            source,
            ...(prompt ? { prompt } : {}),
          },
        });
        if (pendingSig) {
          lastFrameSigRef.current[source] = { sig: pendingSig, sentAt: Date.now() };
        }
      } catch (err) {
        console.warn("Vision frame send failed:", err);
      } finally {
        visionInFlightRef.current[source] = false;
        if (prompt) setSendingVision(false);
      }
    },
    [room]
  );

  // Answer agent on-demand visual pulls (`synap.vision.request`), supporting Screen, Camera, OR Tldraw whiteboard.
  useEffect(() => {
    if (!room) return;
    room.registerTextStreamHandler("synap.vision.request", async (reader) => {
      try {
        const raw = await reader.readAll();
        let reqTarget: string | undefined;
        try {
          reqTarget = (JSON.parse(raw) as { target?: string }).target;
        } catch {
          // ignore
        }

        const preferWhiteboard =
          reqTarget === "whiteboard" ||
          ((viewModeRef.current === "drawing" || viewModeRef.current === "teach") &&
            !isScreenSharing &&
            !isCameraOn);

        if (preferWhiteboard) {
          const exported =
            viewModeRef.current === "teach" && teachExporterRef.current
              ? await teachExporterRef.current()
              : drawingExporterRef.current
                ? await drawingExporterRef.current()
                : null;
          if (exported?.dataUrl) {
            const bytes = dataUrlToJpegBytes(exported.dataUrl);
            if (bytes && bytes.byteLength > 0) {
              await room.localParticipant.sendBytes(bytes, {
                topic: "synap.vision.bin",
                mimeType: "image/jpeg",
                compress: false,
                attributes: { source: "whiteboard" },
              });
              return;
            }
          }
        }

        if (screenStreamRef.current) {
          await captureAndSendVision("screen", undefined, true);
        } else if (cameraStreamRef.current) {
          await captureAndSendVision("camera", undefined, true);
        }
      } catch {
        // ignore pull request failures
      }
    });
    return () => {
      try {
        room.unregisterTextStreamHandler("synap.vision.request");
      } catch {
        // ignore if room already disposed
      }
    };
  }, [room, isScreenSharing, isCameraOn, captureAndSendVision]);

  // Keep changed screen frames synced at Gemini Live's 1 FPS cap (frame 1 fires immediately on video loadeddata).
  useEffect(() => {
    if (!isScreenWatching) return;
    const kick = setTimeout(() => void captureAndSendVision("screen"), 0);
    const interval = setInterval(() => void captureAndSendVision("screen"), 1000);
    return () => {
      clearTimeout(kick);
      clearInterval(interval);
    };
  }, [isScreenWatching, captureAndSendVision]);

  // Keep changed camera frames synced at Gemini Live's 1 FPS cap when Camera is on (and Screen Share isn't driving).
  useEffect(() => {
    if (!isCameraWatching) return;
    const kick = setTimeout(() => void captureAndSendVision("camera"), 0);
    const interval = setInterval(() => void captureAndSendVision("camera"), 1000);
    return () => {
      clearTimeout(kick);
      clearInterval(interval);
    };
  }, [isCameraWatching, captureAndSendVision]);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [allMessages.length, liveAgentText]);

  const sendUserText = useCallback(
    async (text: string) => {
      const msgId = `ut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const errors: string[] = [];

      // Always flush latest live whiteboard snapshot so typed questions immediately know what is on screen.
      void sendWhiteboardSync({
        viewMode: viewModeRef.current,
        teachSummary: teachSummaryRef.current.slice(0, 4500),
        teachItemCount: teachItemCountRef.current,
        drawingSummary: sketchSummaryRef.current.slice(0, 2000),
        drawingShapeCount: sketchCountRef.current,
        ...(sandboxCode ? { sandboxCode: sandboxCode.slice(0, 8000), sandboxLanguage: sandboxLang } : {}),
        ...(mermaidCode ? { mermaidCode: mermaidCode.slice(0, 6000) } : {}),
        ...(videoId ? { videoId, videoTitle, videoChannel } : {}),
        ...(quizData?.question ? { quizQuestion: quizData.question } : {}),
      });

      const payload = JSON.stringify({ type: "USER_TEXT", id: msgId, text });
      const bytes = new TextEncoder().encode(payload);

      if (room.state === ConnectionState.Connected) {
        // 1) Primary: reliable single-packet data channel (`USER_TEXT` handled in agent.ts).
        if (bytes.byteLength <= 14_000) {
          try {
            await room.localParticipant.publishData(bytes, { reliable: true });
            return;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`publishData: ${msg}`);
            console.warn("USER_TEXT publishData failed:", err);
          }
        }

        // 2) Secondary: dedicated text stream (`synap.user.text`).
        try {
          await room.localParticipant.sendText(text, { topic: "synap.user.text" });
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`sendText: ${msg}`);
          console.warn("synap.user.text failed:", err);
        }

        // 3) Tertiary: standard LiveKit chat topic.
        try {
          await sendChat(text);
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`sendChat: ${msg}`);
          console.warn("sendChat failed:", err);
        }
      } else {
        errors.push(`room.state=${room.state}`);
      }

      // 4) Guaranteed server-side LiveKit REST relay (bypasses browser WebRTC publisher DataChannel).
      const relayRes = await authFetch("/api/livekit/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room: room.name, type: "USER_TEXT", id: msgId, text }),
      });
      if (relayRes.ok) {
        return;
      }
      const relayJson = (await relayRes.json().catch(() => ({}))) as { error?: string };
      errors.push(`relay(${relayRes.status}): ${relayJson.error || "failed"}`);
      throw new Error(errors.join(" | "));
    },
    [
      room,
      sendChat,
      sendWhiteboardSync,
      sandboxCode,
      sandboxLang,
      mermaidCode,
      videoId,
      videoTitle,
      videoChannel,
      quizData,
    ]
  );

  const sendMessage = useCallback(
    async (override?: string) => {
      const text = (override ?? chatInput).trim();
      if (!text || isSending) return;

      const now = Date.now();
      if (lastSentRef.current.text === text && now - lastSentRef.current.at < 1500) {
        return;
      }
      lastSentRef.current = { text, at: now };

      const userMsg: ChatMsg = {
        id: `u-${now}-${Math.random().toString(36).slice(2, 6)}`,
        role: "user",
        text,
        time: formatTimeFromMs(now),
        createdAt: now,
      };
      setMessages((m) => [...m, userMsg]);
      if (override === undefined) setChatInput("");

      setIsSending(true);
      try {
        await sendUserText(text);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.warn("Failed to send text to agent:", msg);
        showToast(`Could not send message (${msg.slice(0, 64)})`);
      } finally {
        setIsSending(false);
      }
    },
    [chatInput, isSending, sendUserText, showToast]
  );

  const startUnderstandingCheck = useCallback(() => {
    setActiveTab("chat");
    setMobileWorkspace("chat");
    void sendMessage(
      `Give me one short, low-pressure check of my understanding of ${learningGoal || topic}. Ask only the question first and wait for my answer. If I am stuck, give me a hint before explaining.`
    );
  }, [learningGoal, sendMessage, topic]);

  const handleSandboxCodeChange = useCallback(
    (updatedCode: string, prevCode: string) => {
      setSandboxCode(updatedCode);
      const diffSummary = summarizeCodeDiff(prevCode, updatedCode);
      void sendWhiteboardSync({
        viewMode: "code",
        sandboxLanguage: sandboxLang,
        sandboxCode: updatedCode,
        userEdited: Boolean(diffSummary),
        diffSummary,
      });
    },
    [sendWhiteboardSync, sandboxLang]
  );

  const handleDrawingChange = useCallback(
    (dataUrl: string, shapeCount: number, summary = "") => {
      sketchCountRef.current = shapeCount;
      if (summary) sketchSummaryRef.current = summary;
      const bytes = dataUrl ? dataUrlToJpegBytes(dataUrl) : null;
      if (bytes && bytes.byteLength > 0) {
        room.localParticipant
          .sendBytes(bytes, {
            topic: "synap.vision.bin",
            mimeType: "image/jpeg",
            compress: false,
            attributes: { source: "whiteboard", userEdited: "true" },
          })
          .catch(() => {});
      }
      void sendWhiteboardSync({
        viewMode: "drawing",
        drawingShapeCount: shapeCount,
        drawingSummary: summary.slice(0, 2000),
        userEdited: true,
      });
    },
    [room, sendWhiteboardSync]
  );

  const handleTeachUserAction = useCallback((action: BoardAction) => {
    const env: BoardActionEnvelope = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      action,
      author: "user",
      createdAt: Date.now(),
    };
    setTeachActions((curr) => [...curr, env].slice(-360));
    setTeachRedoStack([]);
  }, []);

  const handleTeachUndo = useCallback(() => {
    setTeachActions((curr) => {
      if (curr.length === 0) return curr;
      const last = curr[curr.length - 1];
      setTeachRedoStack((r) => [...r.slice(-39), last]);
      return curr.slice(0, -1);
    });
  }, []);

  const handleTeachRedo = useCallback(() => {
    setTeachRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setTeachActions((curr) => [...curr, next]);
      return r.slice(0, -1);
    });
  }, []);

  const handleTeachBoardChange = useCallback(
    (summary: string, itemCount: number) => {
      teachSummaryRef.current = summary;
      teachItemCountRef.current = itemCount;
      void sendWhiteboardSync({
        viewMode: viewModeRef.current,
        teachSummary: summary.slice(0, 4500),
        teachItemCount: itemCount,
      });
    },
    [sendWhiteboardSync]
  );

  // Two-way interactive whiteboard sync: whenever the student draws/writes/erases,
  // stream a crisp JPEG snapshot + structured summary to Gemini so it reads their work automatically.
  const handleUserBoardEdit = useCallback(
    (dataUrl: string, summary: string, itemCount: number) => {
      teachSummaryRef.current = summary;
      teachItemCountRef.current = itemCount;
      setSketchSyncStatus("syncing");
      const syncPromise = sendWhiteboardSync({
        viewMode: viewModeRef.current,
        teachSummary: summary.slice(0, 4500),
        teachItemCount: itemCount,
        userEdited: true,
      });

      const bytes = dataUrl ? dataUrlToJpegBytes(dataUrl) : null;
      if (bytes && bytes.byteLength > 0 && itemCount > 0) {
        room.localParticipant
          .sendBytes(bytes, {
            topic: "synap.vision.bin",
            mimeType: "image/jpeg",
            compress: false,
            attributes: { source: "whiteboard", userEdited: "true" },
          })
          .then(() => setSketchSyncStatus("synced"))
          .catch(() => {
            void syncPromise.then(() => setSketchSyncStatus("synced"));
          });
      } else {
        void syncPromise.then(() => setSketchSyncStatus("idle"));
      }

      if (sketchSyncTimerRef.current) clearTimeout(sketchSyncTimerRef.current);
      sketchSyncTimerRef.current = setTimeout(() => setSketchSyncStatus("idle"), 4000);
    },
    [room, sendWhiteboardSync]
  );

  const handleTeachCheckWork = useCallback(
    (summary: string, snapshotDataUrl?: string) => {
      if (snapshotDataUrl) {
        const bytes = dataUrlToJpegBytes(snapshotDataUrl);
        if (bytes && bytes.byteLength > 0) {
          room.localParticipant
            .sendBytes(bytes, {
              topic: "synap.vision.bin",
              mimeType: "image/jpeg",
              compress: false,
              attributes: {
                source: "whiteboard",
                prompt:
                  "Check my steps on the Plain Whiteboard carefully. If there is a mistake, use board_draw with op='highlight' style='circle' color='red' targeting that exact item ID with a concise Socratic hint (do NOT give away the final answer). If everything looks correct, praise me and suggest the next step!",
              },
            })
            .catch(() => {});
          showToast("Sent board to tutor for Socratic review");
          return;
        }
      }
      void sendMessage(
        `Please check my work on the Plain Whiteboard and circle any mistake in red ink with a hint:\n${summary.slice(0, 1200)}`
      );
    },
    [room, showToast, sendMessage]
  );

  const handleCursorTip = useCallback((tip: CursorTipState) => {
    cursorOverlayRef.current?.setDirectTip(tip);
  }, []);

  const handleRegisterTeachExporter = useCallback(
    (exporter: (() => Promise<TeachBoardExport | null>) | null) => {
      teachExporterRef.current = exporter;
    },
    []
  );

  const handleMermaidRenderError = useCallback(
    (errorMsg: string, badCode: string) => {
      const key = badCode.slice(0, 100);
      const attempts = mermaidFixCountRef.current.get(key) ?? 0;
      if (attempts >= 2) return;
      mermaidFixCountRef.current.set(key, attempts + 1);
      setAutoFixingLabel("Auto-fixing diagram syntax…");
      void sendUserText(
        `The Mermaid diagram failed to render (${errorMsg}). Please call show_mermaid_diagram with fixed valid Mermaid syntax (quote all special node/edge labels).`
      )
        .finally(() => setTimeout(() => setAutoFixingLabel(null), 1200))
        .catch(() => setAutoFixingLabel(null));
    },
    [sendUserText]
  );

  const handleGeoGebraCommandError = useCallback(
    (failedCommands: string[]) => {
      const key = failedCommands.join("|").slice(0, 100);
      const attempts = geogebraFixCountRef.current.get(key) ?? 0;
      if (attempts >= 2) return;
      geogebraFixCountRef.current.set(key, attempts + 1);
      setAutoFixingLabel("Auto-fixing geometry command…");
      void sendUserText(
        `These GeoGebra commands failed: ${JSON.stringify(failedCommands)}. Please call show_geogebra_construction using valid GeoGebra syntax (Circle(A,B,C), Incircle(A,B,C), TriangleCenter(A,B,C,2)).`
      )
        .finally(() => setTimeout(() => setAutoFixingLabel(null), 1200))
        .catch(() => setAutoFixingLabel(null));
    },
    [sendUserText]
  );

  const handleRegisterDrawingExporter = useCallback(
    (
      exporter:
        | (() => Promise<{ dataUrl: string; shapeCount: number; summary?: string } | null>)
        | null
    ) => {
      drawingExporterRef.current = exporter;
    },
    []
  );

  const handleMermaidCodeChange = useCallback(
    (nextCode: string) => {
      setMermaidCode(nextCode);
      void sendWhiteboardSync({
        viewMode: "mermaid",
        mermaidCode: nextCode,
        userEdited: true,
      });
    },
    [sendWhiteboardSync]
  );

  const handleDesmosChange = useCallback(
    (exprs: string[]) => {
      void sendWhiteboardSync({
        viewMode: "desmos",
        desmosEquations: exprs,
        userEdited: true,
      });
    },
    [sendWhiteboardSync]
  );

  const handleSandboxRetry = useCallback(() => {
    const key = `${sandboxLang}:${sandboxTopic || topic}`;
    codeFixCountRef.current.delete(key);
    lastCodeErrRef.current = { msg: "", at: 0 };
    const target = sandboxTopic || topic || "interactive component";
    void sendMessage(`Please regenerate the ${sandboxLang} code for "${target}".`);
  }, [sandboxTopic, topic, sandboxLang, sendMessage]);

  const handleAppletRuntimeError = useCallback(
    (err: { message: string; line?: number }) => {
      if (!lastAppletArgs) return;
      const key = lastAppletArgs.topic;
      const attempts = appletFixCountRef.current.get(key) ?? 0;
      if (attempts >= 2) return;
      appletFixCountRef.current.set(key, attempts + 1);
      setAutoFixingLabel("Auto-fixing simulation error…");
      void generateApplet({
        topic: lastAppletArgs.topic,
        context: `Previous HTML applet threw a runtime error: "${err.message}"${
          err.line ? ` on line ${err.line}` : ""
        }. Keep the visual concept identical and fix this bug cleanly.`,
      });
    },
    [lastAppletArgs, generateApplet]
  );

  const triggerAutoFixLabel = useCallback((label: string) => {
    setAutoFixingLabel(label);
    if (autoFixTimerRef.current) clearTimeout(autoFixTimerRef.current);
    autoFixTimerRef.current = setTimeout(() => setAutoFixingLabel(null), 25_000);
  }, []);

  const handleCodePreviewOk = useCallback(() => {
    const key = `${sandboxLang}:${sandboxTopic || topic}`;
    codeFixCountRef.current.delete(key);
    lastCodeErrRef.current = { msg: "", at: 0 };
    if (autoFixTimerRef.current) {
      clearTimeout(autoFixTimerRef.current);
      autoFixTimerRef.current = null;
    }
    setAutoFixingLabel((curr) => (curr && /sandbox|code/i.test(curr) ? null : curr));
  }, [sandboxLang, sandboxTopic, topic]);

  const handleCodeRuntimeError = useCallback(
    (message: string) => {
      const now = Date.now();
      if (lastCodeErrRef.current.msg === message && now - lastCodeErrRef.current.at < 2500) {
        return;
      }
      lastCodeErrRef.current = { msg: message, at: now };

      const key = `${sandboxLang}:${sandboxTopic || topic}`;
      const attempts = codeFixCountRef.current.get(key) ?? 0;
      if (attempts >= 3) {
        setAutoFixingLabel(null);
        showToast("Code error persists — click Fix with AI to retry");
        return;
      }
      codeFixCountRef.current.set(key, attempts + 1);
      triggerAutoFixLabel(`Fixing ${sandboxLang} error (${attempts + 1}/3)…`);
      showToast(`Detected code error — fixing automatically…`);
      void sendUserText(
        `I caught a runtime error in the live ${sandboxLang} code preview: "${message}". FIRST tell me in one short spoken sentence that you spotted the code mistake and are fixing it now. THEN immediately call open_code_editor with language="${sandboxLang}" and mode="update" to fix the bug cleanly so the preview works (no external npm packages or CSS file imports!).`
      ).catch(() => setAutoFixingLabel(null));
    },
    [sandboxLang, sandboxTopic, topic, sendUserText, showToast, triggerAutoFixLabel]
  );

  const handleFixCodeWithAi = useCallback(
    (runtimeError: string) => {
      const key = `${sandboxLang}:${sandboxTopic || topic}`;
      codeFixCountRef.current.delete(key);
      lastCodeErrRef.current = { msg: "", at: 0 };
      triggerAutoFixLabel(`Fixing ${sandboxLang} error…`);
      void sendUserText(
        `Please fix this runtime error in the ${sandboxLang} sandbox: "${runtimeError}". Say briefly that you found the mistake and are fixing it, then call open_code_editor with language="${sandboxLang}" and mode="update" using pure runnable code (no external npm imports or CSS file imports).`
      ).catch(() => setAutoFixingLabel(null));
    },
    [sandboxLang, sandboxTopic, topic, sendUserText, triggerAutoFixLabel]
  );

  const exportVisualStudyCard = useCallback(
    async (scope: "notes" | "summary") => {
      const markdown = scope === "notes" ? notesMd.trim() : summaryMd.trim();
      const boardSnap = teachExporterRef.current
        ? await teachExporterRef.current().catch(() => null)
        : null;
      if (!markdown && !boardSnap?.dataUrl) {
        showToast(`Generate ${scope} or draw on the whiteboard first`);
        return;
      }
      setCardExportBusy(true);
      try {
        const pngUrl = await renderStudyCardPngDataUrl({
          topic: topic || "Synap Study Card",
          markdown:
            markdown ||
            allMessages
              .slice(-8)
              .map((m) => `- ${m.text}`)
              .join("\n"),
          snapshotDataUrl: boardSnap?.dataUrl,
          subtitle: scope === "notes" ? "Session Notes" : "Session Summary",
        });
        if (!pngUrl) throw new Error("Canvas export failed");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = `${(topic || "synap-study-card").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${scope}.png`;
        a.click();
        showToast("Downloaded visual study card (.png)");
      } catch {
        showToast("Could not generate study card image");
      } finally {
        setCardExportBusy(false);
      }
    },
    [notesMd, summaryMd, topic, allMessages, showToast]
  );

  const exportStudyPack = useCallback(
    async (format: "md" | "pdf", scope: ExportScope = "full") => {
      if (format === "pdf") setPdfExportBusy(true);
      try {
        const boardSnap = teachExporterRef.current
          ? await teachExporterRef.current().catch(() => null)
          : null;
        const input = {
          topic,
          room: room.name,
          scope,
          notesMd,
          summaryMd,
          teachSummary: teachSummaryRef.current || undefined,
          teachSnapshotDataUrl: boardSnap?.dataUrl,
          teachPages: boardSnap?.pages,
          mermaidCode: mermaidCode || undefined,
          desmosEquations: desmosEquations.length ? desmosEquations : undefined,
          geogebraCommands: geogebraCommands.length ? geogebraCommands : undefined,
          sandboxLang,
          sandboxCode: sandboxCode || undefined,
          messages: allMessages.map((m) => ({ role: m.role, text: m.text, time: m.time })),
        };
        const slug = `${(topic || "synap-study-pack").toLowerCase().replace(/[^a-z0-9]+/g, "-")}${scope === "full" ? "" : `-${scope}`}`;
        if (format === "md") {
          const md = buildStudyPackMarkdown(input);
          const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${slug}.md`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          showToast(`Downloaded ${scope === "full" ? "study pack" : scope} (.md)`);
        } else {
          const html = buildStudyPackPrintableHtml(input);
          const outcome = await printHtmlDocument(html, `${slug}.html`);
          showToast(
            outcome === "printed"
              ? "Opening PDF print dialog — choose Save as PDF"
              : "Downloaded printable HTML file"
          );
        }
      } catch {
        showToast("Could not export PDF");
      } finally {
        if (format === "pdf") setPdfExportBusy(false);
      }
    },
    [topic, room.name, notesMd, summaryMd, mermaidCode, desmosEquations, geogebraCommands, sandboxLang, sandboxCode, allMessages, showToast]
  );

  const handleShareSession = useCallback(async () => {
    if (shareBusy || !room.name) return;
    setShareBusy(true);
    try {
      // Ensure latest state + thumbnail are saved before minting a share link.
      await retrySessionSync();
      const res = await authFetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room: room.name }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        shareToken?: string;
        path?: string;
        error?: string;
      };
      if (!res.ok || !data.path) {
        showToast(data.error || "Could not create share link");
        return;
      }
      if (data.shareToken) setShareToken(data.shareToken);
      const url = `${window.location.origin}${data.path}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Read-only share link copied");
      } catch {
        showToast(`Share link ready: ${data.path}`);
      }
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      showToast("Could not create share link");
    } finally {
      setShareBusy(false);
    }
  }, [shareBusy, room.name, retrySessionSync, showToast]);

  const handleQuizAnswer = useCallback(
    (index: number, option: string, isCorrect: boolean) => {
      if (!quizData) return;
      const payload = new TextEncoder().encode(
        JSON.stringify({
          type: "QUIZ_ANSWER",
          question: quizData.question,
          selectedIndex: index,
          selectedOption: option,
          isCorrect,
        })
      );
      room.localParticipant.publishData(payload, { reliable: true }).catch(() => {});
    },
    [quizData, room]
  );

  const tabs: { key: Tab; icon: typeof MessageSquare; label: string }[] = useMemo(
    () => [
      { key: "chat", icon: MessageSquare, label: "Chat" },
      { key: "learning", icon: Compass, label: "Learn" },
      { key: "notes", icon: FileText, label: "Notes" },
      { key: "summary", icon: BookOpen, label: "Summary" },
      { key: "upload", icon: UploadIcon, label: "Files" },
    ],
    []
  );

  const generateNotesOrSummary = useCallback(
    async (mode: "notes" | "summary") => {
      if (mode === "notes") setNotesLoading(true);
      else setSummaryLoading(true);
      try {
        const res = await authFetch("/api/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode, messages: allMessages, topic }),
        });
        const data = await res.json();
        const md = (data?.markdown ?? "").toString() || "_The AI returned an empty response._";
        if (mode === "notes") setNotesMd(md);
        else setSummaryMd(md);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Failed to generate";
        if (mode === "notes") setNotesMd(`Error: ${msg}`);
        else setSummaryMd(`Error: ${msg}`);
      } finally {
        if (mode === "notes") setNotesLoading(false);
        else setSummaryLoading(false);
      }
    },
    [allMessages, topic]
  );

  const generateLearningRecap = useCallback(async () => {
    if (!allMessages.length) {
      setLearningRecapError("Start a conversation first, then your learning recap will appear here.");
      return;
    }
    setLearningRecapLoading(true);
    setLearningRecapError("");
    try {
      const res = await authFetch("/api/learning/recap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, goal: learningGoal, messages: allMessages }),
      });
      const data = await res.json();
      if (!res.ok || !data?.recap) {
        throw new Error(data?.error || "Could not create a learning recap");
      }
      setLearningRecap(data.recap as LearningRecap);
    } catch (error) {
      setLearningRecapError(error instanceof Error ? error.message : "Could not create a learning recap");
    } finally {
      setLearningRecapLoading(false);
    }
  }, [allMessages, learningGoal, topic]);

  const patchUpload = useCallback((id: string, patch: Partial<SessionUpload>) => {
    setSessionUploads((curr) => curr.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }, []);

  const processUploadForAI = useCallback(
    async (id: string, file: File, kind: SessionUpload["kind"]) => {
      patchUpload(id, { aiStatus: "analyzing" });
      try {
        if (kind === "pdf") {
          const fd = new FormData();
          fd.append("file", file);
          const res = await authFetch("/api/upload", { method: "POST", body: fd });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "PDF parse failed");
          if (!data.uploadId) throw new Error("Upload didn't return an id");
          uploadIdRef.current = data.uploadId;
          const detailRes = await authFetch(`/api/upload?id=${encodeURIComponent(data.uploadId)}`);
          const detail = await detailRes.json();
          const text = detail?.upload?.text || "";
          if (!text.trim()) throw new Error("Couldn't extract text from this PDF");
          patchUpload(id, { aiStatus: "ready", aiContent: text, uploadId: data.uploadId });
        } else if (kind === "image") {
          const fd = new FormData();
          fd.append("image", file);
          const res = await authFetch("/api/vision", { method: "POST", body: fd });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Vision analysis failed");
          patchUpload(id, { aiStatus: "ready", aiContent: data.description });
        } else {
          patchUpload(id, {
            aiStatus: "error",
            aiError: "Unsupported file type for AI analysis",
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Failed to process";
        patchUpload(id, { aiStatus: "error", aiError: msg });
      }
    },
    [patchUpload]
  );

  const handleSessionUpload = useCallback(
    (files: FileList | null) => {
      if (!files) return;
      Array.from(files).forEach((file) => {
        const id = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const isImage = file.type.startsWith("image/");
        const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
        const kind: SessionUpload["kind"] = isImage ? "image" : isPdf ? "pdf" : "other";

        if (isImage) {
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = typeof reader.result === "string" ? reader.result : undefined;
            setSessionUploads((curr) => [
              { id, name: file.name, size: file.size, kind, dataUrl, aiStatus: "idle" },
              ...curr,
            ]);
            void processUploadForAI(id, file, kind);
          };
          reader.readAsDataURL(file);
        } else {
          setSessionUploads((curr) => [
            { id, name: file.name, size: file.size, kind, aiStatus: "idle" },
            ...curr,
          ]);
          if (kind === "pdf") void processUploadForAI(id, file, kind);
        }
      });
    },
    [processUploadForAI]
  );

  // Send file content silently over `synap.context` instead of stuffing 12KB into user chat.
  const attachUploadToAgent = useCallback(
    async (u: SessionUpload) => {
      if (!u.aiContent || u.aiStatus !== "ready") return;
      const label = u.kind === "image" ? "image" : "PDF";
      const displayMessage = `📎 Attached ${label}: ${u.name} — ask me anything about it.`;

      try {
        await room.localParticipant.sendText(
          JSON.stringify({
            name: u.name,
            kind: label,
            ...(u.uploadId ? { uploadId: u.uploadId } : {}),
            content: u.aiContent.slice(0, 14_000),
            askNow: true,
          }),
          { topic: "synap.context" }
        );
        const now = Date.now();
        setMessages((m) => [
          ...m,
          {
            id: `u-file-${now}`,
            role: "user",
            text: displayMessage,
            time: formatTimeFromMs(now),
            createdAt: now,
          },
        ]);
        patchUpload(u.id, { attachedToAgent: true });
      } catch (e) {
        console.error("Failed to attach to agent:", e);
      }
    },
    [room, patchUpload]
  );

  const agentConnected =
    voiceAssistant.state === "listening" ||
    voiceAssistant.state === "speaking" ||
    voiceAssistant.state === "thinking";

  return (
    <div
      className="flex-1 flex flex-col bg-[#f8fafc] h-dvh overflow-hidden relative text-slate-900"
      style={{ color: "#0f172a", colorScheme: "light" }}
    >
      <header className="flex items-center justify-between px-6 h-20 shrink-0 bg-transparent z-10">
        <div className="flex items-center gap-4">
          <Link
            href="/"
            className="w-11 h-11 flex items-center justify-center rounded-full bg-white border border-slate-200/80 shadow-sm hover:bg-slate-50 transition-colors text-slate-600"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="flex items-center gap-3 bg-white px-4 py-2 rounded-full border border-slate-200/80 shadow-sm">
            <Logo size="sm" iconOnly />
            <span className="font-bold text-sm text-slate-800">Synap AI Session</span>
          </div>
          <SessionTimer />
        </div>
        <div className="flex items-center gap-3">
          {!canPlayAudio && (
            <button
              onClick={() => void startAudio()}
              className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-full bg-amber-500 text-white shadow-sm hover:bg-amber-600 transition-colors cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" /> Enable Audio
            </button>
          )}
          {dbOffline && (
            <button
              onClick={() => void retrySessionSync()}
              className="hidden md:inline-flex items-center gap-2 text-[11px] font-semibold text-amber-700 hover:text-amber-900 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 focus-visible:ring-offset-2 rounded-sm"
              title="Session changes are not syncing. Click to retry."
              aria-label="Session sync paused. Click to retry."
            >
              <span className="w-2 h-2 rounded-full bg-amber-500" aria-hidden="true" />
              Sync paused
            </button>
          )}
          <span className="text-xs hidden sm:block truncate max-w-[180px] text-slate-500 bg-white border border-slate-200/80 px-4 py-2.5 rounded-full shadow-sm font-semibold">
            {topic}
          </span>
          <button
            type="button"
            onClick={() => void handleShareSession()}
            disabled={shareBusy}
            className="w-11 h-11 flex items-center justify-center rounded-full bg-white border border-slate-200/80 shadow-sm hover:bg-slate-50 transition-colors text-slate-600 cursor-pointer disabled:opacity-50"
            title={shareToken ? "Copy read-only share link" : "Create read-only share link"}
            aria-label="Share read-only session snapshot"
          >
            {shareBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : shareCopied ? (
              <Check className="w-4 h-4 text-emerald-600" />
            ) : (
              <Share2 className="w-4 h-4" />
            )}
          </button>
          <button
            className="hidden lg:flex w-11 h-11 items-center justify-center rounded-full bg-white border border-slate-200/80 shadow-sm hover:bg-slate-50 transition-colors text-slate-600 cursor-pointer"
            onClick={() => setSideOpen((v) => !v)}
            aria-label="Toggle sidebar"
          >
            {sideOpen ? <PanelRightClose className="w-5 h-5" /> : <PanelRightOpen className="w-5 h-5" />}
          </button>
        </div>
      </header>

      <div className="relative flex-1 flex flex-col overflow-hidden px-3 pb-24 sm:px-6 lg:gap-6">
        <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-white p-1 shadow-sm lg:hidden">
          <button
            type="button"
            aria-pressed={mobileWorkspace === "board"}
            onClick={() => setMobileWorkspace("board")}
            className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-colors ${
              mobileWorkspace === "board"
                ? "bg-slate-950 text-white shadow-sm"
                : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <PenTool className="h-4 w-4" />
            Board
          </button>
          <button
            type="button"
            aria-pressed={mobileWorkspace === "chat"}
            onClick={() => {
              setActiveTab("chat");
              setSideOpen(true);
              setMobileWorkspace("chat");
            }}
            className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-colors ${
              mobileWorkspace === "chat"
                ? "bg-slate-950 text-white shadow-sm"
                : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <MessageSquare className="h-4 w-4" />
            Chat
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden pt-3 lg:flex-row lg:gap-6 lg:pt-0">
        {/* Center — Live AI Whiteboard */}
        <div
          className={`${mobileWorkspace === "board" || fullscreen ? "flex" : "hidden"} lg:flex flex-1 flex-col min-h-0 overflow-hidden bg-white shadow-[0_8px_40px_rgb(0,0,0,0.04)] rounded-[24px] sm:rounded-[32px] border border-slate-200/60 relative isolate ${
            fullscreen ? "fixed inset-4 z-50" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2 px-2 py-2.5 sm:gap-3 sm:px-4 sm:py-3 border-b border-slate-100 bg-white/90 backdrop-blur-md z-20 absolute top-0 inset-x-0">
            <div className="flex items-center gap-3 shrink-0">
              <div className="w-10 h-10 rounded-xl bg-slate-50 flex items-center justify-center border border-slate-200/60">
                <PenTool className="w-4 h-4 text-slate-900" />
              </div>
              <div className="hidden xl:block">
                <h3 className="text-sm font-extrabold text-slate-900 tracking-tight leading-tight">
                  Live AI Whiteboard
                </h3>
                <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                  {MODE_TABS.find((t) => t.id === viewMode)?.label ?? viewMode} mode
                </p>
              </div>
              {appletLoading && (
                <button
                  type="button"
                  onClick={() => setViewMode("html")}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>
                    Building sim…{appletProgressLines > 0 ? ` ${appletProgressLines}L` : ""}
                  </span>
                </button>
              )}
              {!appletLoading && manimLoading && (
                <button
                  type="button"
                  onClick={() => setViewMode("manim")}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>Rendering Manim… {manimElapsedSec}s</span>
                </button>
              )}
              {!appletLoading && !manimLoading && sandboxLoading && (
                <button
                  type="button"
                  onClick={() => setViewMode("code")}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>Writing {sandboxLang}…</span>
                </button>
              )}
              {!appletLoading && !manimLoading && !sandboxLoading && videoLoading && (
                <button
                  type="button"
                  onClick={() => setViewMode("video")}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>Searching YouTube…</span>
                </button>
              )}
              {autoFixingLabel && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {autoFixingLabel}
                </span>
              )}
            </div>

            {/* Manual mode switcher pill bar */}
            <div className="flex-1 min-w-0 flex justify-start sm:justify-center">
              <div className="flex items-center gap-0.5 rounded-xl bg-slate-100/90 p-1 overflow-x-auto max-w-full border border-slate-200/60">
                {MODE_TABS.map((m) => {
                  const active = viewMode === m.id;
                  const tabLoading =
                    (m.id === "html" && appletLoading) ||
                    (m.id === "manim" && manimLoading) ||
                    (m.id === "code" && sandboxLoading) ||
                    (m.id === "video" && videoLoading);
                  const showBadge =
                    !tabLoading &&
                    ((m.id === "manim" && manimReadyBadge) ||
                      (m.id === "html" && simReadyBadge) ||
                      (m.id === "video" && videoReadyBadge)) &&
                    !active;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setViewMode(m.id);
                        cursorOverlayRef.current?.hide();
                        if (m.id === "manim") setManimReadyBadge(false);
                        if (m.id === "html") setSimReadyBadge(false);
                        if (m.id === "video") setVideoReadyBadge(false);
                        void sendWhiteboardSync({
                          viewMode: m.id,
                          ...(m.id === "teach"
                            ? {
                                teachSummary: teachSummaryRef.current.slice(0, 4500),
                                teachItemCount: teachItemCountRef.current,
                              }
                            : {}),
                          ...(m.id === "drawing"
                            ? {
                                drawingSummary: sketchSummaryRef.current.slice(0, 2000),
                                drawingShapeCount: sketchCountRef.current,
                              }
                            : {}),
                          ...(m.id === "code" && sandboxCode
                            ? { sandboxCode: sandboxCode.slice(0, 8000), sandboxLanguage: sandboxLang }
                            : {}),
                          ...(m.id === "mermaid" ? { mermaidCode } : {}),
                          ...(m.id === "video" && videoId
                            ? { videoId, videoTitle, videoChannel }
                            : {}),
                        });
                      }}
                      className={`relative px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer shrink-0 inline-flex items-center gap-1 ${
                        active
                          ? "bg-white text-slate-950 shadow-xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      {tabLoading && <Loader2 className="w-2.5 h-2.5 animate-spin text-indigo-600" />}
                      {m.label}
                      {showBadge && (
                        <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-indigo-500 ring-2 ring-white" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              onClick={() => setFullscreen((f) => !f)}
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
              aria-label="Toggle whiteboard fullscreen"
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            {(vizLoading || Boolean(autoFixingLabel)) && (
              <div className="absolute bottom-0 inset-x-0 h-[2.5px] bg-indigo-100/80 overflow-hidden pointer-events-none">
                <div className="synap-progress-bar h-full w-2/5 rounded-full bg-gradient-to-r from-indigo-500 via-sky-500 to-indigo-500" />
              </div>
            )}
          </div>

          <div
            className={`flex-1 overflow-auto flex items-center justify-center bg-slate-50 pt-20 pb-4 relative min-h-0 ${
              viewMode === "code" || viewMode === "teach" || viewMode === "drawing"
                ? "px-3 sm:px-4"
                : "p-6 pt-22 pb-5"
            }`}
          >
            <AnimatePresence>
              {callout && (
                <motion.div
                  key={callout.title}
                  drag
                  dragMomentum={false}
                  initial={{ opacity: 0, y: 12, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.97 }}
                  transition={{ duration: 0.2 }}
                  className="absolute bottom-6 right-8 z-40 w-80 max-w-[calc(100%-3rem)] cursor-grab active:cursor-grabbing rounded-2xl bg-slate-900/92 backdrop-blur-xl text-white border border-indigo-400/30 shadow-2xl p-4"
                >
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <Compass className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <h4 className="text-xs font-extrabold tracking-tight text-white truncate">
                        {callout.title}
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCallout(null)}
                      className="text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0"
                      aria-label="Dismiss callout"
                    >
                      <XIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{callout.summary}</p>
                  {callout.steps.length > 0 && (
                    <ul className="mt-3 space-y-1.5 border-t border-white/10 pt-2.5">
                      {callout.steps.map((step, idx) => {
                        const done = idx < callout.activeStepIndex;
                        const active = idx === callout.activeStepIndex;
                        return (
                          <li
                            key={`${idx}-${step}`}
                            className={`flex items-start gap-2 text-[11px] leading-snug ${
                              active
                                ? "text-indigo-300 font-semibold"
                                : done
                                  ? "text-emerald-300/80 line-through"
                                  : "text-slate-400"
                            }`}
                          >
                            {done ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                            ) : (
                              <Circle
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                  active ? "text-indigo-400 fill-indigo-400/20" : "text-slate-500"
                                }`}
                              />
                            )}
                            <span>{step}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            <div
              ref={whiteboardStageRef}
              className={`w-full h-full border border-slate-200/90 rounded-[24px] flex items-center justify-center bg-white relative shadow-sm min-h-0 min-w-0 overflow-hidden ${
                viewMode === "code" || viewMode === "teach" || viewMode === "drawing"
                  ? "p-2 sm:p-3"
                  : "p-5"
              }`}
            >
              {/* Unified Live Animated AI Cursor Choreographer across ALL modes */}
              <AgentCursorOverlay
                ref={cursorOverlayRef}
                stageRef={whiteboardStageRef}
                command={cursorCmd}
              />
              {viewMode === "teach" && (
                <TeachBoard
                  envelopes={teachActions}
                  hydratedCount={teachHydratedCount}
                  stageRef={whiteboardStageRef}
                  onUserAction={handleTeachUserAction}
                  onUserBoardEdit={handleUserBoardEdit}
                  sketchSyncStatus={sketchSyncStatus}
                  onUndo={handleTeachUndo}
                  onRedo={handleTeachRedo}
                  canUndo={teachActions.length > 0}
                  canRedo={teachRedoStack.length > 0}
                  onCursorTip={handleCursorTip}
                  onBoardStateChange={handleTeachBoardChange}
                  onCheckWork={handleTeachCheckWork}
                  onRegisterExporter={handleRegisterTeachExporter}
                />
              )}
              {viewMode === "desmos" && (
                <DesmosRenderer equations={desmosEquations} onExpressionsChange={handleDesmosChange} />
              )}
              {viewMode === "html" &&
                (htmlAppletCode ? (
                  <div className="w-full h-full flex flex-col gap-2">
                    {appletError && (
                      <div className="flex items-center justify-between gap-3 px-4 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium shrink-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" />
                          <span className="truncate">Simulation update failed: {appletError}</span>
                        </div>
                        {lastAppletArgs && (
                          <button
                            onClick={() => void generateApplet(lastAppletArgs)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-black transition-colors cursor-pointer shrink-0"
                          >
                            <RefreshCw className="w-3 h-3" /> Retry
                          </button>
                        )}
                      </div>
                    )}
                    <div className="relative flex-1 min-h-0">
                      {appletLoading && (
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[90%] px-4 py-2 rounded-2xl bg-slate-900/92 backdrop-blur-md text-white shadow-xl border border-white/10 flex flex-col gap-1.5 min-w-[240px]">
                          <div className="flex items-center gap-2 text-xs font-semibold">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-300 shrink-0" />
                            <span className="truncate">
                              Updating simulation
                              {lastAppletArgs?.topic ? `: ${lastAppletArgs.topic}` : "…"}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-3 text-[10px] text-slate-300 font-mono tabular-nums">
                            <span>
                              {appletProgressLines > 0
                                ? `${appletProgressLines} lines streamed`
                                : "Starting stream…"}
                            </span>
                          </div>
                          <div className="h-1 w-full rounded-full bg-white/15 overflow-hidden">
                            <div className="synap-progress-bar h-full w-2/5 rounded-full bg-indigo-400" />
                          </div>
                        </div>
                      )}
                      <HTMLAppletRenderer
                        htmlCode={htmlAppletCode}
                        onRuntimeError={handleAppletRuntimeError}
                      />
                    </div>
                  </div>
                ) : appletError ? (
                  <div className="flex flex-col items-center justify-center text-center p-8 gap-4">
                    <AlertTriangle className="w-10 h-10 text-rose-500" />
                    <div>
                      <p className="text-sm font-bold text-rose-800 mb-1">
                        Could not compile interactive simulation
                      </p>
                      <p className="text-xs text-rose-600 max-w-md">{appletError}</p>
                    </div>
                    {lastAppletArgs && (
                      <button
                        onClick={() => void generateApplet(lastAppletArgs)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-black transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Retry Simulation
                      </button>
                    )}
                  </div>
                ) : appletLoading ? (
                  <div className="flex flex-col items-center justify-center text-slate-600 gap-4 p-8 w-full max-w-sm text-center">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shadow-xs">
                      <Loader2 className="w-6 h-6 animate-spin" />
                    </div>
                    <div className="space-y-1">
                      <p className="font-semibold text-sm text-slate-900">
                        Building interactive simulation…
                      </p>
                      {lastAppletArgs?.topic && (
                        <p className="text-xs text-slate-500 line-clamp-2">
                          {lastAppletArgs.topic}
                        </p>
                      )}
                    </div>
                    <div className="w-full space-y-1.5">
                      <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div className="synap-progress-bar h-full w-2/5 rounded-full bg-slate-900" />
                      </div>
                      <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {appletProgressLines > 0
                          ? `${appletProgressLines} lines streamed`
                          : "Compiling scene & controls…"}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center text-center p-8 gap-3">
                    <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600">
                      <PlaySquare className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <p className="text-sm font-semibold text-slate-900">No simulation yet</p>
                    <p className="text-xs text-slate-500 max-w-sm">
                      Ask for any 2D/3D scene, physics lab, chart, or interactive visualizer.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void sendMessage("Create an interactive 2D landscape scene with mountains, river, and trees")
                      }
                      className="mt-1 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-black transition-colors cursor-pointer"
                    >
                      Try a landscape simulation
                    </button>
                  </div>
                ))}
              {viewMode === "video" && (
                <VideoRenderer
                  videoId={videoId}
                  videoTitle={videoTitle}
                  videoChannel={videoChannel}
                  loading={videoLoading}
                  searchQuery={videoQuery}
                  searchResults={videoResults}
                  searchError={videoError}
                  onSearch={(q) => void searchYouTube(q)}
                  onSelectVideoId={handleSelectVideo}
                />
              )}
              {viewMode === "manim" &&
                (manimVideoUrl ? (
                  <ManimRenderer videoUrl={manimVideoUrl} />
                ) : manimError ? (
                  <div className="flex flex-col items-center justify-center text-center p-8 gap-4">
                    <AlertTriangle className="w-10 h-10 text-rose-500" />
                    <div>
                      <p className="text-sm font-bold text-rose-800 mb-1">
                        Could not render Manim animation
                      </p>
                      <p className="text-xs text-rose-600 max-w-md">{manimError}</p>
                    </div>
                    {lastManimTopic && (
                      <button
                        onClick={() => void generateManim(lastManimTopic)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-black transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Retry Manim Render
                      </button>
                    )}
                  </div>
                ) : manimLoading ? (
                  <div className="flex flex-col items-center justify-center text-slate-600 gap-4 p-8 w-full max-w-sm text-center">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shadow-xs">
                      <Loader2 className="w-6 h-6 animate-spin" />
                    </div>
                    <div className="space-y-1">
                      <p className="font-semibold text-sm text-slate-900">
                        Rendering Manim animation…
                      </p>
                      {lastManimTopic && (
                        <p className="text-xs text-slate-500 line-clamp-2">{lastManimTopic}</p>
                      )}
                    </div>
                    <div className="w-full space-y-1.5">
                      <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div className="synap-progress-bar h-full w-2/5 rounded-full bg-slate-900" />
                      </div>
                      <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {manimElapsedSec}s elapsed · typically 15–35s
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center text-center p-8 gap-3">
                    <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600">
                      <Film className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <p className="text-sm font-semibold text-slate-900">No animation rendered yet</p>
                    <p className="text-xs text-slate-500 max-w-sm">
                      Ask for a math or algorithm animation to render a crisp MP4 clip.
                    </p>
                    <button
                      type="button"
                      onClick={() => void sendMessage("Animate the Pythagorean theorem with Manim")}
                      className="mt-1 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-black transition-colors cursor-pointer"
                    >
                      Animate Pythagorean theorem
                    </button>
                  </div>
                ))}
              {viewMode === "mermaid" && (
                <MermaidRenderer
                  code={mermaidCode}
                  className="w-full h-full"
                  onRenderError={handleMermaidRenderError}
                  onCodeChange={handleMermaidCodeChange}
                />
              )}
              {viewMode === "geogebra" && (
                <GeoGebraRenderer
                  commands={geogebraCommands}
                  appName={geogebraApp}
                  onCommandError={handleGeoGebraCommandError}
                />
              )}
              {viewMode === "code" && (
                <CodeSandbox
                  initialCode={sandboxCode}
                  language={sandboxLang}
                  loading={sandboxLoading}
                  error={sandboxError}
                  version={sandboxVersion}
                  highlightLine={
                    callout?.pointer?.target === "code" ? (callout.pointer.line ?? null) : null
                  }
                  onRetry={handleSandboxRetry}
                  onCodeChange={handleSandboxCodeChange}
                  onRuntimeError={handleCodeRuntimeError}
                  onPreviewOk={handleCodePreviewOk}
                  onFixWithAi={handleFixCodeWithAi}
                />
              )}
              {viewMode === "quiz" &&
                (quizData ? (
                  <QuizRenderer
                    key={quizData.question}
                    quiz={quizData}
                    onAnswer={handleQuizAnswer}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-center p-8 gap-3">
                    <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600">
                      <HelpCircle className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <p className="text-sm font-semibold text-slate-900">No quiz active</p>
                    <p className="text-xs text-slate-500 max-w-sm">
                      Ask for a quick multiple-choice check anytime to test your understanding.
                    </p>
                    <button
                      type="button"
                      onClick={() => void sendMessage(`Quiz me on ${topic || "what we are learning"}`)}
                      className="mt-1 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-black transition-colors cursor-pointer"
                    >
                      Start a quick quiz
                    </button>
                  </div>
                ))}
              {viewMode === "drawing" && (
                <DrawingBoard
                  roomKey={room.name}
                  aiBatch={sketchBatch}
                  onDrawingChange={handleDrawingChange}
                  onRegisterExporter={handleRegisterDrawingExporter}
                />
              )}
            </div>
          </div>

          {/* Floating Screen-Share Watch PiP (zero-WebRTC local preview + 1 FPS live observation) */}
          {isScreenSharing && (
            <motion.div
              ref={screenContainerRef}
              drag
              dragMomentum={false}
              className={`absolute ${
                isCameraOn ? "bottom-44" : "bottom-16"
              } left-8 w-52 h-32 cursor-grab active:cursor-grabbing bg-slate-950 rounded-2xl shadow-2xl ring-2 ring-indigo-500/80 overflow-hidden z-50`}
            >
              <video
                ref={screenVideoRef}
                autoPlay
                muted
                playsInline
                onLoadedData={() => {
                  if (!screenAutoPaused) {
                    void captureAndSendVision("screen", undefined, true);
                  }
                }}
                className="w-full h-full object-cover pointer-events-none"
              />
              <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-indigo-600/90 text-white text-[9px] font-extrabold uppercase tracking-wider flex items-center gap-1 backdrop-blur-md">
                <Monitor className="w-2.5 h-2.5" /> Screen
              </div>
              <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void captureAndSendVision(
                      "screen",
                      "Look closely at what is on my shared screen right now and guide me.",
                      true
                    );
                  }}
                  disabled={sendingVision}
                  className="px-2 py-1 rounded-lg bg-indigo-600/90 hover:bg-indigo-500 text-white text-[9px] font-bold flex items-center gap-1 cursor-pointer backdrop-blur-md"
                  title="Send current screen snapshot to Synap AI immediately"
                >
                  <Monitor className="w-2.5 h-2.5" />
                  {sendingVision ? "Sending…" : "Look at Screen"}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setScreenAutoPaused((p) => !p);
                  }}
                  className={`px-1.5 py-1 rounded-lg text-[9px] font-bold flex items-center gap-1 cursor-pointer backdrop-blur-md ${
                    isScreenWatching ? "bg-emerald-500/90 text-white" : "bg-black/65 text-slate-200"
                  }`}
                  title="Continuously sync your shared screen frames for voice Q&A"
                >
                  <Eye className="w-2.5 h-2.5" />
                  {isScreenWatching ? "Watching" : "Paused"}
                </button>
              </div>
            </motion.div>
          )}

          {/* Floating Local Video PiP (shown only while Camera is on so it never covers board controls) */}
          {isCameraOn && (
            <motion.div
              ref={pipContainerRef}
              drag
              dragMomentum={false}
              className="absolute bottom-16 left-8 cursor-grab active:cursor-grabbing overflow-hidden z-50 group w-44 h-32 bg-black rounded-2xl shadow-xl ring-2 ring-slate-700"
            >
              <video
                ref={cameraVideoRef}
                autoPlay
                muted
                playsInline
                onLoadedData={() => {
                  if (!cameraAutoPaused && !isScreenWatching) {
                    void captureAndSendVision("camera", undefined, true);
                  }
                }}
                className="w-full h-full object-cover pointer-events-none -scale-x-100"
              />
              <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void captureAndSendVision(
                      "camera",
                      "Look at what I am showing on camera and help me with it.",
                      true
                    );
                  }}
                  disabled={sendingVision}
                  className="px-2 py-1 rounded-lg bg-indigo-600/90 hover:bg-indigo-500 text-white text-[9px] font-bold flex items-center gap-1 cursor-pointer backdrop-blur-md"
                  title="Send snapshot to Synap AI immediately"
                >
                  <Camera className="w-2.5 h-2.5" />
                  {sendingVision ? "Sending…" : "Show AI"}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCameraAutoPaused((p) => !p);
                  }}
                  className={`px-1.5 py-1 rounded-lg text-[9px] font-bold flex items-center gap-1 cursor-pointer backdrop-blur-md ${
                    isCameraWatching
                      ? "bg-emerald-500/90 text-white"
                      : "bg-black/60 text-slate-200"
                  }`}
                  title={
                    isScreenWatching
                      ? "Camera auto-stream yields while Screen Share is actively watching"
                      : "Continuously sync camera frames for real-time voice interaction"
                  }
                >
                  <Eye className="w-2.5 h-2.5" />
                  {isCameraWatching ? "Live" : "Paused"}
                </button>
              </div>
            </motion.div>
          )}
        </div>

        {/* Right sidebar */}
        <AnimatePresence>
          {sideOpen && !fullscreen && (
            <motion.aside
              initial={{ width: 0, opacity: 0 }}
              animate={{
                width: typeof window !== "undefined" && window.innerWidth < 1024 ? "100%" : 400,
                opacity: 1,
              }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className={`${mobileWorkspace === "chat" ? "flex" : "hidden"} lg:flex min-w-0 flex-col overflow-hidden shrink-0 bg-white rounded-[24px] sm:rounded-[32px] border border-slate-200/60 shadow-[0_8px_40px_rgb(0,0,0,0.04)] h-full relative z-20`}
            >
              <div className="flex border-b border-slate-100 shrink-0 bg-white p-2.5">
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    onClick={() => setActiveTab(t.key)}
                    className="flex-1 flex items-center justify-center gap-2 py-3 text-xs font-bold transition-all rounded-2xl relative cursor-pointer"
                    style={{
                      color:
                        activeTab === t.key
                          ? "var(--color-primary)"
                          : "var(--color-text-secondary)",
                      backgroundColor:
                        activeTab === t.key ? "var(--color-bg-muted)" : "transparent",
                    }}
                  >
                    <t.icon className="w-4 h-4" />
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-6 min-h-0 bg-slate-50/30">
                {activeTab === "chat" && (
                  <div className="space-y-5">
                    {allMessages.map((m) => (
                      <ChatBubble key={m.id} message={m} />
                    ))}
                    {liveAgentText && (
                      <div className="flex flex-col items-start">
                        <div className="max-w-[85%] rounded-[24px] rounded-tl-[6px] px-5 py-4 shadow-sm bg-white border border-indigo-200/80 text-slate-800">
                          <div className="prose prose-sm max-w-none prose-p:my-1 text-slate-800">
                            <MathMarkdown>{liveAgentText}</MathMarkdown>
                          </div>
                          <p className="text-[10px] mt-2 font-bold text-indigo-400">Speaking…</p>
                        </div>
                      </div>
                    )}
                    {!liveAgentText && voiceAssistant.state === "thinking" && (
                      <div className="flex flex-col items-start">
                        <div className="rounded-[24px] rounded-tl-[6px] px-4 py-3 shadow-sm bg-white border border-slate-200/80 inline-flex items-center gap-2 text-xs text-slate-500">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                          <span>Thinking…</span>
                        </div>
                      </div>
                    )}
                    <div ref={chatEnd} />
                  </div>
                )}

                {activeTab === "learning" && (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-white p-5">
                      <div className="flex items-start gap-3">
                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-indigo-600 shadow-sm">
                          <Compass className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-bold text-slate-900">Your learning path</h3>
                          <p className="mt-1 text-xs leading-5 text-slate-600">
                            {learningGoal
                              ? `Goal: ${learningGoal}`
                              : "Synap uses short, optional check-ins to help you see what is sticking."}
                          </p>
                        </div>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={startUnderstandingCheck}
                          disabled={!agentConnected || isSending || allMessages.length === 0}
                          className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-3.5 py-2.5 text-xs font-bold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Circle className="h-3.5 w-3.5" /> Check my understanding
                        </button>
                        <button
                          type="button"
                          onClick={() => void generateLearningRecap()}
                          disabled={learningRecapLoading || allMessages.length === 0}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {learningRecapLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          {learningRecap ? "Refresh recap" : "Create recap"}
                        </button>
                      </div>
                    </div>

                    {learningRecapError && (
                      <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                        {learningRecapError}
                      </p>
                    )}

                    {learningRecap ? (
                      <div className="space-y-3">
                        <LearningRecapList title="Covered" icon={BookOpen} items={learningRecap.covered} />
                        <LearningRecapList title="Clear so far" icon={CheckCircle2} items={learningRecap.clearSoFar} emptyText="The session did not show enough evidence to call anything clear yet. Try a check-in to find out." />
                        <LearningRecapList title="Worth revisiting" icon={RefreshCw} items={learningRecap.reviewNext} emptyText="Nothing specific stood out for review." />

                        {learningRecap.practice.length > 0 && (
                          <section className="rounded-2xl border border-slate-200 bg-white p-4">
                            <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Practice</h4>
                            <div className="space-y-3">
                              {learningRecap.practice.map((item, index) => (
                                <div key={`${index}-${item.question}`} className="rounded-xl bg-slate-50 p-3.5">
                                  <p className="text-sm font-semibold leading-5 text-slate-800">{item.question}</p>
                                  {item.hint && <p className="mt-2 text-xs text-slate-500"><span className="font-bold">Hint:</span> {item.hint}</p>}
                                  <details className="mt-2 text-xs text-indigo-700">
                                    <summary className="w-fit cursor-pointer font-bold">Show answer</summary>
                                    <p className="mt-2 leading-5 text-slate-700">{item.answer}</p>
                                  </details>
                                </div>
                              ))}
                            </div>
                          </section>
                        )}

                        {learningRecap.nextStep && (
                          <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-indigo-600">Next step</h4>
                            <p className="mt-2 text-sm leading-6 text-slate-700">{learningRecap.nextStep}</p>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab("chat");
                                setMobileWorkspace("chat");
                                void sendMessage(`Let's continue with this next step: ${learningRecap.nextStep}`);
                              }}
                              disabled={!agentConnected || isSending}
                              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3.5 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                            >
                              Continue with tutor <Send className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-5 py-10 text-center">
                        <Compass className="mx-auto mb-3 h-8 w-8 text-indigo-300" />
                        <p className="text-sm font-semibold text-slate-700">A useful recap, when you are ready</p>
                        <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-slate-500">
                          Create one to see what you covered, what came through clearly, and a few practice questions with answers you can reveal.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === "notes" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-700">Session Notes</h3>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void exportVisualStudyCard("notes")}
                          disabled={cardExportBusy}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                          title="Download Mac-style study note image (.png)"
                        >
                          {cardExportBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <ImageIcon className="w-3 h-3" />
                          )}
                          Card
                        </button>
                        <button
                          type="button"
                          onClick={() => void exportStudyPack("md", "notes")}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title="Download Notes (.md)"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void exportStudyPack("pdf", "notes")}
                          disabled={pdfExportBusy}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                          title="Save Notes & Whiteboard PDF"
                        >
                          {pdfExportBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Printer className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void generateNotesOrSummary("notes")}
                          disabled={notesLoading}
                          className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-900 text-white disabled:opacity-50 hover:bg-black transition-colors cursor-pointer"
                        >
                          {notesLoading ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3 h-3" />
                          )}
                          {notesMd ? "Regen" : "Generate"}
                        </button>
                      </div>
                    </div>
                    {notesMd ? (
                      <div className="prose prose-sm max-w-none prose-headings:mt-3 prose-headings:mb-2 prose-li:my-0.5 text-slate-800 bg-white p-5 rounded-2xl border border-slate-200/60 shadow-sm">
                        <MathMarkdown>{notesMd}</MathMarkdown>
                      </div>
                    ) : (
                      <div className="text-center py-10 text-slate-400">
                        <FileText className="w-10 h-10 mx-auto mb-3 opacity-40" />
                        <p className="text-xs font-medium">
                          Click <span className="font-bold">Generate</span> to extract bullet-point
                          notes from this session.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === "summary" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-700">Session Summary</h3>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void exportVisualStudyCard("summary")}
                          disabled={cardExportBusy}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                          title="Download Mac-style study note image (.png)"
                        >
                          {cardExportBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <ImageIcon className="w-3 h-3" />
                          )}
                          Card
                        </button>
                        <button
                          type="button"
                          onClick={() => void exportStudyPack("md", "summary")}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Download className="w-3 h-3" /> .md
                        </button>
                        <button
                          type="button"
                          onClick={() => void exportStudyPack("pdf", "summary")}
                          disabled={pdfExportBusy}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                        >
                          {pdfExportBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Printer className="w-3 h-3" />
                          )}{" "}
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void generateNotesOrSummary("summary")}
                          disabled={summaryLoading}
                          className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-900 text-white disabled:opacity-50 hover:bg-black transition-colors cursor-pointer"
                        >
                          {summaryLoading ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3 h-3" />
                          )}
                          {summaryMd ? "Regen" : "Generate"}
                        </button>
                      </div>
                    </div>
                    {summaryMd ? (
                      <div className="prose prose-sm max-w-none prose-p:my-2 text-slate-800 bg-white p-5 rounded-2xl border border-slate-200/60 shadow-sm">
                        <MathMarkdown>{summaryMd}</MathMarkdown>
                      </div>
                    ) : (
                      <div className="text-center py-10 text-slate-400">
                        <BookOpen className="w-10 h-10 mx-auto mb-3 opacity-40" />
                        <p className="text-xs font-medium">
                          Click <span className="font-bold">Generate</span> for a narrative recap of
                          your session.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === "upload" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-700">
                        Files ({sessionUploads.length})
                      </h3>
                      <button
                        onClick={() => sessionUploadInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-black transition-colors cursor-pointer"
                      >
                        <UploadIcon className="w-3 h-3" /> Add file
                      </button>
                    </div>
                    <input
                      ref={sessionUploadInputRef}
                      type="file"
                      accept="image/*,application/pdf,.pdf"
                      multiple
                      hidden
                      onChange={(e) => {
                        handleSessionUpload(e.target.files);
                        e.target.value = "";
                      }}
                    />

                    <div
                      onClick={() => sessionUploadInputRef.current?.click()}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleSessionUpload(e.dataTransfer.files);
                      }}
                      className="border-2 border-dashed border-slate-200 rounded-2xl py-8 text-center cursor-pointer hover:border-slate-300 hover:bg-slate-50 transition-colors"
                    >
                      <UploadIcon className="w-7 h-7 mx-auto mb-2 text-slate-400" />
                      <p className="text-xs text-slate-500 font-medium">
                        Drop images or PDFs to attach to this session
                      </p>
                    </div>

                    {sessionUploads.length === 0 ? (
                      <p className="text-center text-xs text-slate-400 mt-2">
                        No files attached yet.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {sessionUploads.map((u) => (
                          <div
                            key={u.id}
                            className="bg-white border border-slate-200/60 rounded-2xl overflow-hidden shadow-sm"
                          >
                            <div className="flex gap-3 p-3">
                              {u.kind === "image" && u.dataUrl ? (
                                <Image
                                  src={u.dataUrl}
                                  alt={u.name}
                                  width={80}
                                  height={80}
                                  unoptimized
                                  className="w-20 h-20 rounded-lg object-cover shrink-0"
                                />
                              ) : (
                                <div className="w-20 h-20 rounded-lg flex items-center justify-center bg-slate-50 shrink-0">
                                  {u.kind === "pdf" ? (
                                    <FileText className="w-8 h-8 text-rose-400" />
                                  ) : (
                                    <ImageIcon className="w-8 h-8 text-slate-400" />
                                  )}
                                </div>
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-semibold text-slate-700 truncate">
                                  {u.name}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {(u.size / 1024).toFixed(1)} KB
                                </p>

                                {u.aiStatus === "analyzing" && (
                                  <span className="badge badge-warning text-[10px] mt-2 inline-flex items-center gap-1">
                                    <Loader2 className="w-3 h-3 animate-spin" /> Analyzing
                                  </span>
                                )}
                                {u.aiStatus === "ready" && !u.attachedToAgent && (
                                  <button
                                    onClick={() => void attachUploadToAgent(u)}
                                    className="mt-2 inline-flex items-center gap-1.5 text-[10px] font-bold px-3 py-1.5 rounded-lg bg-indigo-500 text-white hover:bg-indigo-600 transition-colors cursor-pointer"
                                  >
                                    <Paperclip className="w-3 h-3" /> Ask AI about this
                                  </button>
                                )}
                                {u.attachedToAgent && (
                                  <span className="badge badge-success text-[10px] mt-2 inline-flex items-center gap-1">
                                    <CheckCircle2 className="w-3 h-3" /> Attached to AI
                                  </span>
                                )}
                                {u.aiStatus === "error" && (
                                  <p className="text-[10px] text-rose-500 mt-2">{u.aiError}</p>
                                )}
                                {u.kind === "other" && u.aiStatus === "idle" && (
                                  <p className="text-[10px] text-slate-400 mt-2">
                                    No AI analysis available for this file type.
                                  </p>
                                )}
                              </div>
                              <button
                                onClick={() =>
                                  setSessionUploads((curr) => curr.filter((x) => x.id !== u.id))
                                }
                                className="self-start text-slate-300 hover:text-rose-500 transition-colors cursor-pointer"
                              >
                                <XIcon className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {activeTab === "chat" && (
                <div className="p-5 border-t border-slate-100 shrink-0 bg-white">
                  {allMessages.filter((m) => m.role === "user").length === 0 && (
                    <div className="mb-3">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                        {agentConnected ? "Try one of these" : "Connecting to tutor…"}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {[
                          "Teach me quadratic equations step by step",
                          "Draw how TCP 3-way handshake works",
                          "Build me a React todo app",
                          "Explain binary search with a table",
                        ].map((prompt) => (
                          <button
                            key={prompt}
                            onClick={() => void sendMessage(prompt)}
                            disabled={!agentConnected}
                            className="text-xs px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 font-medium transition-colors cursor-pointer"
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-3">
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.repeat) {
                          e.preventDefault();
                          void sendMessage();
                        }
                      }}
                      placeholder="Ask the AI Tutor..."
                      disabled={isSending}
                      className="flex-1 px-5 py-4 text-sm font-medium text-slate-900 placeholder:text-slate-400 rounded-2xl border border-slate-200 bg-slate-50 outline-none transition-all disabled:opacity-50 focus:border-slate-400 focus:bg-white focus:shadow-[0_0_0_4px_rgba(15,23,42,0.05)]"
                    />
                    <button
                      onClick={() => void sendMessage()}
                      disabled={isSending || !chatInput.trim()}
                      aria-label="Send message"
                      className="w-12 h-12 shrink-0 rounded-full flex items-center justify-center border-0 bg-indigo-600 text-white shadow-md shadow-indigo-600/20 enabled:hover:bg-indigo-700 enabled:active:scale-95 disabled:bg-slate-100 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed transition-all cursor-pointer focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-100"
                    >
                      {isSending ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <Send className="w-5 h-5" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </motion.aside>
          )}
        </AnimatePresence>
        </div>
      </div>

      {/* Floating Bottom Dock */}
      <div className="absolute bottom-3 sm:bottom-8 left-1/2 -translate-x-1/2 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-1 sm:flex-nowrap sm:gap-2 p-1.5 sm:p-2 bg-white/75 backdrop-blur-3xl border border-white/50 rounded-[26px] sm:rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.1)] z-50 ring-1 ring-black/5">
        <div className="flex items-center gap-1 sm:gap-1.5 bg-slate-900/[0.045] rounded-full p-1">
          <TrackToggle
            source={Track.Source.Microphone}
            className="w-11 h-11 !rounded-full border-0 flex items-center justify-center transition-all cursor-pointer bg-white text-slate-700 hover:bg-slate-50 data-[state=off]:bg-red-500 data-[state=off]:text-white shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50 focus-visible:ring-offset-1"
          />

          <button
            type="button"
            onClick={() => void togglePttMode()}
            title={
              pttEnabled
                ? "Push-to-Talk ON — hold Space to talk (click to switch to open mic)"
                : "Enable Push-to-Talk (hold Space to speak & stop speaker echo)"
            }
            aria-pressed={pttEnabled}
            className={`h-11 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50 focus-visible:ring-offset-1 ${
              pttHolding
                ? "bg-emerald-500 text-white shadow-sm shadow-emerald-500/25 border border-emerald-400/50"
                : pttEnabled
                  ? "bg-indigo-50 text-indigo-700 border border-indigo-200/90 shadow-xs hover:bg-indigo-100/80"
                  : "bg-white/65 border border-transparent text-slate-600 hover:bg-white"
            }`}
          >
            <Mic className={`w-3.5 h-3.5 ${pttHolding ? "animate-pulse" : ""}`} />
            <span className="hidden sm:inline whitespace-nowrap">
              {pttHolding ? "Live" : pttEnabled ? "Space" : "PTT"}
            </span>
          </button>

          <div className="h-11 w-11 sm:w-auto sm:min-w-[138px] px-2 sm:px-4 rounded-full bg-white/60 flex items-center justify-center gap-2 transition-all">
            <AgentStatusIndicator isMicMuted={isMicMuted} />
          </div>

          {voiceAssistant.state === "speaking" && (
            <button
              onClick={() => void stopAgentSpeaking()}
              className="w-11 h-11 rounded-full border-0 flex items-center justify-center transition-all cursor-pointer bg-orange-500 text-white hover:bg-orange-600 shadow-sm animate-pulse focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400/50"
              title="Stop AI from speaking"
            >
              <Square className="w-4 h-4 fill-current" />
            </button>
          )}
        </div>

        <div className="w-[1px] h-6 bg-black/10 mx-0.5" />

        <button
          type="button"
          onClick={() => void toggleVisionSource("camera")}
          disabled={cameraStarting}
          className={`w-11 h-11 rounded-full border-0 flex items-center justify-center transition-all cursor-pointer shadow-sm disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50 ${
            isCameraOn
              ? "bg-indigo-600 text-white hover:bg-indigo-700"
              : "bg-white/60 text-slate-700 hover:bg-white"
          }`}
          title={
            isCameraOn
              ? "Turn off camera"
              : "Turn on camera so Synap can see and respond in real time"
          }
          aria-label={isCameraOn ? "Turn off camera" : "Turn on camera"}
          aria-pressed={isCameraOn}
        >
          {cameraStarting ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : isCameraOn ? (
            <Video className="w-4 h-4" />
          ) : (
            <VideoOff className="w-4 h-4" />
          )}
        </button>

        {isCameraOn && (
          <button
            type="button"
            onClick={toggleCameraMode}
            title={
              cameraMode === "study"
                ? "Study Notes mode: Synap reads paper/diagrams only (click for Open Cam)"
                : "Open Cam mode: Synap sees everything (click for Study Notes only)"
            }
            className={`h-11 px-3 rounded-[22px] border text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer shadow-sm whitespace-nowrap ${
              cameraMode === "study"
                ? "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                : "bg-white/70 border-slate-200 text-slate-700 hover:bg-white"
            }`}
          >
            {cameraMode === "study" ? "Study Notes" : "Open Cam"}
          </button>
        )}

        <button
          type="button"
          onClick={() => void toggleVisionSource("screen")}
          disabled={screenStarting}
          className={`w-11 h-11 rounded-[22px] border-0 flex items-center justify-center transition-all cursor-pointer shadow-sm disabled:opacity-60 ${
            isScreenSharing
              ? "bg-indigo-600 text-white hover:bg-indigo-700"
              : "bg-white/50 text-slate-700 hover:bg-white"
          }`}
          title={
            isScreenSharing
              ? "Stop screen sharing"
              : "Share screen so Synap can see and respond in real time"
          }
          aria-label={isScreenSharing ? "Stop screen sharing" : "Share screen"}
          aria-pressed={isScreenSharing}
        >
          {screenStarting ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Monitor className="w-4 h-4" />
          )}
        </button>

        <div className="hidden sm:block w-[1px] h-6 bg-black/10 mx-1" />

        <DisconnectButton className="w-11 h-11 !rounded-full border-0 bg-red-50 text-red-600 flex items-center justify-center hover:bg-red-500 hover:text-white transition-all cursor-pointer shadow-sm group">
          <PhoneOff className="w-4 h-4 transition-transform group-hover:scale-110" />
        </DisconnectButton>
      </div>

      {/* Subtle Toast Pill */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[90] px-4 py-2 rounded-full bg-slate-900 text-white text-xs font-semibold shadow-xl flex items-center gap-2"
          >
            <Layers className="w-3.5 h-3.5 text-indigo-400" />
            {toastMsg}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AgentStatusIndicator({ isMicMuted }: { isMicMuted: boolean }) {
  const { state } = useVoiceAssistant();

  const isListening = state === "listening" && !isMicMuted;
  const isThinking = state === "thinking";
  const isSpeaking = state === "speaking";
  const isInitializing = state === "initializing" || state === "connecting";
  const isActive = isListening || isThinking || isSpeaking;

  let text = "Waiting for Agent...";
  let dotColor = "bg-slate-400";

  if (isMicMuted && state === "listening") {
    text = "Mic Muted";
    dotColor = "bg-red-400";
  } else if (isListening) {
    text = "Listening";
    dotColor = "bg-emerald-500";
  } else if (isThinking) {
    text = "Thinking";
    dotColor = "bg-amber-500";
  } else if (isSpeaking) {
    text = "Speaking";
    dotColor = "bg-blue-500";
  } else if (isInitializing) {
    text = "Connecting";
    dotColor = "bg-slate-500";
  }

  return (
    <div className="flex items-center gap-3">
      <div className="relative flex items-center justify-center w-8 h-8">
        {isActive && (
          <>
            <span
              className={`absolute inset-0 rounded-full opacity-20 animate-ping ${
                isSpeaking ? "bg-blue-400" : isThinking ? "bg-amber-400" : "bg-emerald-400"
              }`}
              style={{ animationDuration: isSpeaking ? "1s" : "2s" }}
            />
            <span
              className={`absolute inset-[3px] rounded-full opacity-30 animate-ping ${
                isSpeaking ? "bg-blue-400" : isThinking ? "bg-amber-400" : "bg-emerald-400"
              }`}
              style={{ animationDuration: isSpeaking ? "1.3s" : "2.5s" }}
            />
          </>
        )}
        <span
          className={`relative z-10 w-3 h-3 rounded-full transition-all duration-300 shadow-sm ${dotColor} ${
            isActive ? "scale-100" : "scale-75"
          }`}
        />
      </div>
      <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-[0.15em] text-slate-500 whitespace-nowrap">
        {text}
      </span>
    </div>
  );
}
