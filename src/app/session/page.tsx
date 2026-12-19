"use client";

import { memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkPlus,
  BookOpen,
  Camera,
  CheckCircle2,
  Circle,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  PhoneOff,
  Printer,
  RefreshCw,
  Send,
  Sparkles,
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
import ReactMarkdown from "react-markdown";
import Logo from "@/components/Logo";
import type { QuizData } from "@/components/QuizRenderer";
import { authFetch, ensureAuthSession, type ClientAuthUser } from "@/lib/clientAuth";
import { summarizeCodeDiff } from "@/lib/diff";
import { buildStudyPackMarkdown, buildStudyPackPrintableHtml } from "@/lib/export";

import {
  LiveKitRoom,
  RoomAudioRenderer,
  TrackToggle,
  DisconnectButton,
  useAudioPlayback,
  useChat,
  useDataChannel,
  useLocalParticipant,
  useRoomContext,
  useTrackTranscription,
  useTracks,
  useTranscriptions,
  useVoiceAssistant,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import "@livekit/components-styles";

// Lazy-load every whiteboard renderer so initial /session bundle stays tiny and connects fast.
const RendererFallback = () => (
  <div className="flex flex-col items-center justify-center text-slate-400 gap-3 py-16">
    <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
    <p className="text-xs font-bold uppercase tracking-widest">Loading workspace…</p>
  </div>
);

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

type Tab = "chat" | "notes" | "summary" | "upload";
type ViewMode =
  | "mermaid"
  | "desmos"
  | "html"
  | "video"
  | "drawing"
  | "code"
  | "quiz"
  | "manim"
  | "geogebra";

interface ChatMsg {
  id: string;
  role: "user" | "ai";
  text: string;
  time: string;
  createdAt?: number;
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
}

interface PointerTarget {
  xPct: number;
  yPct: number;
  label?: string;
  target?: "canvas" | "code";
  line?: number;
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
              <ReactMarkdown>{message.text}</ReactMarkdown>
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
  const initialUploadId = searchParams.get("uploadId") || "";
  const paramRoom = searchParams.get("room") || "";
  const isRejoin = searchParams.get("rejoin") === "true";

  const roomHashRef = useRef("");
  const [authUser, setAuthUser] = useState<ClientAuthUser | null>(null);
  const [token, setToken] = useState("");
  const [resolvedUploadId, setResolvedUploadId] = useState(initialUploadId);
  const [roomName, setRoomName] = useState(paramRoom);
  const [username, setUsername] = useState("");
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
      audio={true}
      token={token}
      serverUrl={livekitUrl}
      options={{
        adaptiveStream: true,
        dynacast: true,
        singlePeerConnection: true,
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
      }}
      data-lk-theme="default"
      style={{ height: "100vh", display: "flex", flexDirection: "column" }}
      onDisconnected={() => setToken("")}
    >
      <ActiveSessionUI initialUploadId={resolvedUploadId} />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}

function ActiveSessionUI({
  initialUploadId = "",
}: {
  initialUploadId?: string;
}) {
  const [sideOpen, setSideOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("chat");
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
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
  const [vizLoading, setVizLoading] = useState(false);

  const sp = useSearchParams();
  const seedTopic = sp.get("topic") || "";
  const [topic, setTopic] = useState(seedTopic || "General Learning");

  const [viewMode, setViewMode] = useState<ViewMode>("mermaid");
  const [desmosEquations, setDesmosEquations] = useState<string[]>([]);
  const [htmlAppletCode, setHtmlAppletCode] = useState<string>("");
  const [videoId, setVideoId] = useState<string>("");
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
  const [flashcardsBusy, setFlashcardsBusy] = useState(false);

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
  const drawingExporterRef = useRef<
    (() => Promise<{ dataUrl: string; shapeCount: number } | null>) | null
  >(null);
  const lastSentRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const viewModeRef = useRef<ViewMode>("mermaid");
  const sandboxTopicRef = useRef("");
  const chatEnd = useRef<HTMLDivElement>(null);
  const sessionVersionRef = useRef<number>(0);
  const usedModesRef = useRef<Set<ViewMode>>(new Set(["mermaid"]));
  const uploadIdRef = useRef<string>(initialUploadId);
  const appletFixCountRef = useRef<Map<string, number>>(new Map());
  const codeFixCountRef = useRef<Map<string, number>>(new Map());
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
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (manimPollRef.current) clearTimeout(manimPollRef.current);
    };
  }, []);

  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const { canPlayAudio, startAudio } = useAudioPlayback(room);
  const isCameraOn = Boolean(cameraStream);
  const isScreenSharing = Boolean(screenStream);
  const isMicMuted = !localParticipant.isMicrophoneEnabled;
  const { send: sendChat } = useChat();

  const voiceAssistant = useVoiceAssistant();
  const agentTranscriptions = voiceAssistant.agentTranscriptions;
  const lkTranscriptions = useTranscriptions({ room });

  // User microphone transcriptions & persistent AI turn transcripts (retains full multi-turn history)
  const userAudioTracks = useTracks([Track.Source.Microphone]);
  const userAudioTrack = userAudioTracks.find(
    (t) => t.participant.identity === localParticipant.identity
  );
  const { segments: userSegments } = useTrackTranscription(userAudioTrack);

  const orderedAgentTurns = useMemo(() => {
    const byId = new Map<
      string,
      { id: string; text: string; final: boolean; createdAt: number; order: number }
    >();
    let seq = 0;

    for (const seg of agentTranscriptions) {
      const text = seg.text.trim();
      if (!text) continue;
      const existing = byId.get(seg.id);
      const ts = seg.firstReceivedTime || seg.receivedAt || 0;
      byId.set(seg.id, {
        id: seg.id,
        text: existing && existing.text.length > text.length ? existing.text : text,
        final: Boolean(seg.final || existing?.final),
        createdAt: existing?.createdAt || ts,
        order: existing?.order ?? seq++,
      });
    }

    for (const stream of lkTranscriptions) {
      if (stream.participantInfo.identity === localParticipant.identity) continue;
      const text = stream.text.trim();
      if (!text) continue;
      const segId = stream.streamInfo.attributes?.["lk.segment_id"] || stream.streamInfo.id;
      const isFinalAttr = stream.streamInfo.attributes?.["lk.transcription_final"] === "true";
      const ts = stream.streamInfo.timestamp || 0;
      const existing = byId.get(segId);
      byId.set(segId, {
        id: segId,
        text: existing && existing.text.length > text.length ? existing.text : text,
        final: Boolean(isFinalAttr || existing?.final),
        createdAt: existing?.createdAt || ts,
        order: existing?.order ?? seq++,
      });
    }

    return Array.from(byId.values()).sort(
      (a, b) => a.createdAt - b.createdAt || a.order - b.order
    );
  }, [agentTranscriptions, lkTranscriptions, localParticipant.identity]);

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
    for (const seg of userSegments) {
      const text = seg.text.trim();
      if (!seg.final || !text) continue;
      const id = `u-${seg.id}`;
      if (!merged.has(id)) {
        const ts = seg.firstReceivedTime || seg.receivedAt || 0;
        merged.set(id, {
          id,
          role: "user",
          text,
          time: formatTimeFromMs(ts),
          createdAt: ts,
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
    const sorted = Array.from(merged.values()).sort(
      (a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)
    );
    const coalesced: ChatMsg[] = [];
    for (const msg of sorted) {
      const prev = coalesced[coalesced.length - 1];
      if (
        prev &&
        prev.role === "ai" &&
        msg.role === "ai" &&
        !/[.!?…:"')\]]$/.test(prev.text.trim()) &&
        Math.abs((msg.createdAt ?? 0) - (prev.createdAt ?? 0)) < 12_000
      ) {
        coalesced[coalesced.length - 1] = {
          ...prev,
          text: `${prev.text.trimEnd()} ${msg.text.trimStart()}`,
          time: msg.time || prev.time,
          createdAt: msg.createdAt ?? prev.createdAt,
        };
      } else {
        coalesced.push(msg);
      }
    }
    return coalesced;
  }, [messages, userSegments, orderedAgentTurns, voiceAssistant.state]);

  // MongoDB session hydration + debounced save (finalized state only)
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
        if (data?.state) {
          const s = data.state;
          if (typeof s.topic === "string" && s.topic && !seedTopic) setTopic(s.topic);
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
        }
      })
      .catch(() => setDbOffline(true))
      .finally(() => setHydrated(true));
  }, [room?.name, seedTopic]);

  const buildSessionPayload = useCallback(() => {
    const usedModes = Array.from(usedModesRef.current);
    return {
      room: room.name,
      expectedVersion: sessionVersionRef.current > 0 ? sessionVersionRef.current : undefined,
      state: {
        topic,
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
      },
    };
  }, [
    room.name,
    topic,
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
  ]);

  useEffect(() => {
    if (!room?.name || !hydrated || dbOffline) return;
    const timeout = setTimeout(() => {
      authFetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSessionPayload()),
      })
        .then(async (res) => {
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
        })
        .catch(() => setDbOffline(true));
    }, 2000);
    return () => clearTimeout(timeout);
  }, [hydrated, dbOffline, room?.name, buildSessionPayload]);

  const retrySessionSync = useCallback(async () => {
    if (!room.name) return;
    try {
      const res = await authFetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSessionPayload()),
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
  }, [room.name, buildSessionPayload]);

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
    setVizLoading(true);
    setViewMode("html");
    setAppletError("");
    setAppletProgressLines(0);
    if (!args.context) {
      setHtmlAppletCode("");
    }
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
        } else {
          throw new Error(data.error || "Simulation returned empty HTML");
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to generate simulation";
      console.warn("Applet gen error:", msg);
      setAppletError(msg);
    } finally {
      setVizLoading(false);
    }
  }, []);

  const generateManim = useCallback(async (manimTopic: string) => {
    if (manimPollRef.current) {
      clearTimeout(manimPollRef.current);
      manimPollRef.current = null;
    }
    setLastManimTopic(manimTopic);
    setVizLoading(true);
    setViewMode("manim");
    setManimVideoUrl("");
    setManimError("");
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
        setVizLoading(false);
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
              setVizLoading(false);
              return;
            }
            if (pData.status === "error") {
              setManimError(pData.error || "Manim render failed");
              setVizLoading(false);
              return;
            }
            if (attempts >= 45) {
              setManimError("Manim render timed out. Try a simpler animation.");
              setVizLoading(false);
              return;
            }
            manimPollRef.current = setTimeout(() => void poll(), 2500);
          } catch {
            if (attempts >= 45) {
              setManimError("Lost connection while waiting for Manim render.");
              setVizLoading(false);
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
      setVizLoading(false);
    }
  }, []);

  const applyToolEvent = useCallback(
    (payload: ToolEventPayload) => {
      if (payload.type !== "TOOL_CALL") return;

      if (payload.tool === "show_desmos_graph" && Array.isArray(payload.data)) {
        const eqs = payload.data as string[];
        setCallout(null);
        setDesmosEquations(eqs);
        setViewMode("desmos");
      } else if (payload.tool === "show_mermaid_diagram" && typeof payload.data === "string") {
        setCallout(null);
        setMermaidCode(payload.data);
        setViewMode("mermaid");
      } else if (payload.tool === "generate_interactive_applet" && payload.data) {
        setCallout(null);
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
        setCallout(null);
        void generateManim(payload.data);
      } else if (payload.tool === "show_geogebra_construction" && payload.data) {
        setCallout(null);
        const d = payload.data as {
          commands?: string[];
          appName?: "graphing" | "geometry" | "3d" | "classic" | "scientific";
        };
        if (Array.isArray(d.commands)) setGeogebraCommands(d.commands);
        if (d.appName) setGeogebraApp(d.appName);
        setViewMode("geogebra");
      } else if (payload.tool === "play_educational_video" && typeof payload.data === "string") {
        setCallout(null);
        setVideoId(payload.data);
        setViewMode("video");
      } else if (payload.tool === "open_drawing_board") {
        setCallout(null);
        setViewMode("drawing");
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
          if (d.topic !== sandboxTopicRef.current) {
            setCallout(null);
          }
          sandboxTopicRef.current = d.topic;
          setSandboxTopic(d.topic);
        }
        if (payload.status === "loading") {
          setSandboxLoading(true);
          setSandboxError("");
        } else if (payload.status === "error") {
          setSandboxLoading(false);
          setSandboxError(d.error || "Code generation failed");
        } else {
          setSandboxLoading(false);
          setSandboxError("");
          setAutoFixingLabel(null);
          setSandboxCode(d.initialCode || "");
          setSandboxVersion((v) => v + 1);
        }
        setViewMode("code");
      } else if (payload.tool === "annotate_whiteboard") {
        setCallout(payload.data ? (payload.data as CalloutData) : null);
      } else if (payload.tool === "show_quiz" && payload.data) {
        setCallout(null);
        setQuizData(payload.data as QuizData);
        setViewMode("quiz");
      } else if (payload.tool === "flashcard_saved") {
        showToast("Flashcard saved to SM-2 deck");
      }
    },
    [generateApplet, generateManim, showToast]
  );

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
          .sendText(JSON.stringify({ source, active: true }), {
            topic: "synap.vision.state",
          })
          .catch(() => {});
      } catch (err) {
        console.warn(`${source} capture cancelled or failed:`, err);
      } finally {
        if (source === "screen") setScreenStarting(false);
        else setCameraStarting(false);
      }
    },
    [room, screenStarting, cameraStarting, stopVisionSource]
  );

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
          (viewModeRef.current === "drawing" && !isScreenSharing && !isCameraOn);

        if (preferWhiteboard && drawingExporterRef.current) {
          const exported = await drawingExporterRef.current();
          if (exported?.dataUrl) {
            await room.localParticipant.sendText(
              JSON.stringify({
                data: exported.dataUrl,
                mimeType: "image/jpeg",
                source: "whiteboard",
              }),
              { topic: "synap.vision" }
            );
            return;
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
      setMessages((m) => {
        if (m.length <= 1 && topic === "General Learning") {
          setTopic(text.slice(0, 50));
        }
        return [...m, userMsg];
      });
      if (override === undefined) setChatInput("");

      setIsSending(true);
      try {
        await sendChat(text);
      } catch (error) {
        console.warn("Failed to send text to agent:", error);
      } finally {
        setIsSending(false);
      }
    },
    [chatInput, isSending, sendChat, topic]
  );

  const handleSandboxCodeChange = useCallback(
    (updatedCode: string, prevCode: string) => {
      setSandboxCode(updatedCode);
      const diffSummary = summarizeCodeDiff(prevCode, updatedCode);
      room.localParticipant
        .sendText(
          JSON.stringify({
            viewMode: "code",
            sandboxLanguage: sandboxLang,
            sandboxCode: updatedCode,
            userEdited: Boolean(diffSummary),
            diffSummary,
          }),
          { topic: "synap.whiteboard" }
        )
        .catch(() => {});
    },
    [room, sandboxLang]
  );

  const handleDrawingChange = useCallback(
    (dataUrl: string, shapeCount: number) => {
      room.localParticipant
        .sendText(
          JSON.stringify({
            data: dataUrl,
            mimeType: "image/jpeg",
            source: "whiteboard",
          }),
          { topic: "synap.vision" }
        )
        .catch(() => {});
      room.localParticipant
        .sendText(
          JSON.stringify({
            viewMode: "drawing",
            drawingShapeCount: shapeCount,
          }),
          { topic: "synap.whiteboard" }
        )
        .catch(() => {});
    },
    [room]
  );

  const handleRegisterDrawingExporter = useCallback(
    (exporter: (() => Promise<{ dataUrl: string; shapeCount: number } | null>) | null) => {
      drawingExporterRef.current = exporter;
    },
    []
  );

  const handleDesmosChange = useCallback(
    (exprs: string[]) => {
      room.localParticipant
        .sendText(
          JSON.stringify({
            viewMode: "desmos",
            desmosEquations: exprs,
          }),
          { topic: "synap.whiteboard" }
        )
        .catch(() => {});
    },
    [room]
  );

  const handleSandboxRetry = useCallback(() => {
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

  const handleCodeRuntimeError = useCallback(
    (message: string) => {
      const key = `${sandboxLang}:${sandboxTopic || topic}`;
      const attempts = codeFixCountRef.current.get(key) ?? 0;
      if (attempts >= 2) return;
      codeFixCountRef.current.set(key, attempts + 1);
      setAutoFixingLabel("Auto-fixing sandbox error…");
      void sendChat(
        `The live ${sandboxLang} sandbox threw a runtime error: "${message}". Please call open_code_editor with mode="update" to fix it while keeping existing features intact.`
      ).catch(() => setAutoFixingLabel(null));
    },
    [sandboxLang, sandboxTopic, topic, sendChat]
  );

  const handleSaveQuizFlashcard = useCallback(
    async (quiz: QuizData) => {
      const answer = quiz.options[quiz.correctAnswerIndex] ?? "";
      const back = answer ? `${answer}\n\n${quiz.explanation}` : quiz.explanation;
      const res = await authFetch("/api/flashcards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          front: quiz.question,
          back,
          topic,
          room: room.name,
        }),
      });
      if (res.ok) showToast("Quiz saved as SM-2 flashcard");
    },
    [topic, room.name, showToast]
  );

  const generateFlashcardsFromNotes = useCallback(async () => {
    const source = (
      notesMd.trim() ||
      summaryMd.trim() ||
      allMessages.map((m) => `${m.role === "user" ? "You" : "AI"}: ${m.text}`).join("\n")
    ).trim();
    if (source.length < 20) {
      showToast("Need a bit more session notes or chat first");
      return;
    }
    setFlashcardsBusy(true);
    try {
      const res = await authFetch("/api/flashcards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          generateFromNotes: source.slice(0, 14_000),
          topic,
          room: room.name,
          count: 5,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { added?: number; error?: string };
      if (!res.ok) throw new Error(data.error || "Could not generate flashcards");
      showToast(`Added ${data.added ?? 0} flashcards to your deck`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Flashcard generation failed");
    } finally {
      setFlashcardsBusy(false);
    }
  }, [notesMd, summaryMd, allMessages, topic, room.name, showToast]);

  const exportStudyPack = useCallback(
    (format: "md" | "pdf") => {
      const input = {
        topic,
        room: room.name,
        notesMd,
        summaryMd,
        mermaidCode: mermaidCode || undefined,
        desmosEquations: desmosEquations.length ? desmosEquations : undefined,
        geogebraCommands: geogebraCommands.length ? geogebraCommands : undefined,
        sandboxLang,
        sandboxCode: sandboxCode || undefined,
        messages: allMessages.map((m) => ({ role: m.role, text: m.text, time: m.time })),
      };
      if (format === "md") {
        const md = buildStudyPackMarkdown(input);
        const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${(topic || "synap-study-pack").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
        a.click();
        URL.revokeObjectURL(url);
        showToast("Downloaded Markdown study pack");
      } else {
        const html = buildStudyPackPrintableHtml(input);
        const win = window.open("", "_blank", "noopener,noreferrer");
        if (!win) {
          showToast("Allow popups to open printable PDF view");
          return;
        }
        win.document.open();
        win.document.write(html);
        win.document.close();
      }
    },
    [topic, room.name, notesMd, summaryMd, mermaidCode, desmosEquations, geogebraCommands, sandboxLang, sandboxCode, allMessages, showToast]
  );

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
      className="flex-1 flex flex-col bg-[#f8fafc] h-screen overflow-hidden relative text-slate-900"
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
              className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer"
              title="Database unreachable; click to retry sync"
            >
              <AlertTriangle className="w-3.5 h-3.5" /> Local-only mode
            </button>
          )}
          <span className="text-xs hidden sm:block truncate max-w-[180px] text-slate-500 bg-white border border-slate-200/80 px-4 py-2.5 rounded-full shadow-sm font-semibold">
            {topic}
          </span>
          <button
            className="w-11 h-11 flex items-center justify-center rounded-full bg-white border border-slate-200/80 shadow-sm hover:bg-slate-50 transition-colors text-slate-600 cursor-pointer"
            onClick={() => setSideOpen((v) => !v)}
            aria-label="Toggle sidebar"
          >
            {sideOpen ? <PanelRightClose className="w-5 h-5" /> : <PanelRightOpen className="w-5 h-5" />}
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative px-6 pb-24 gap-6">
        {/* Center — Live AI Whiteboard */}
        <div
          className={`flex-1 flex flex-col min-h-0 overflow-hidden bg-white shadow-[0_8px_40px_rgb(0,0,0,0.04)] rounded-[32px] border border-slate-200/60 relative isolate ${
            fullscreen ? "fixed inset-4 z-50" : ""
          }`}
        >
          <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-white/80 backdrop-blur-md z-10 absolute top-0 inset-x-0">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-slate-50 flex items-center justify-center border border-slate-200/50">
                <PenTool className="w-5 h-5 text-slate-900" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 tracking-tight">
                  Live AI Whiteboard
                </h3>
                <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                  {viewMode} mode
                </p>
              </div>
              {vizLoading && <Loader2 className="w-4 h-4 animate-spin text-slate-700 ml-3" />}
              {autoFixingLabel && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {autoFixingLabel}
                </span>
              )}
            </div>
            <button
              onClick={() => setFullscreen((f) => !f)}
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              aria-label="Toggle whiteboard fullscreen"
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>

          <div
            className={`flex-1 overflow-auto flex items-center justify-center bg-slate-50 pt-24 pb-6 relative min-h-0 ${
              viewMode === "code" ? "px-4 sm:px-5" : "p-8 pt-28 pb-8"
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
                      <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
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
              className={`w-full h-full border-2 border-dashed border-slate-200 rounded-[24px] flex items-center justify-center bg-white relative shadow-sm min-h-0 min-w-0 ${
                viewMode === "code" ? "p-3 sm:p-4" : "p-8 overflow-hidden"
              }`}
            >
              {/* Live AI Laser Pointer / Spotlight */}
              {callout?.pointer && callout.pointer.target !== "code" && (
                <motion.div
                  key={`${callout.pointer.xPct}-${callout.pointer.yPct}-${callout.pointer.label || ""}`}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                  style={{
                    left: `${Math.min(96, Math.max(4, callout.pointer.xPct))}%`,
                    top: `${Math.min(94, Math.max(6, callout.pointer.yPct))}%`,
                  }}
                >
                  <span className="relative flex h-6 w-6">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-6 w-6 bg-rose-500/25 border-2 border-rose-500 items-center justify-center">
                      <span className="w-2 h-2 rounded-full bg-rose-600" />
                    </span>
                  </span>
                  {callout.pointer.label && (
                    <span className="mt-1 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold shadow-md whitespace-nowrap">
                      {callout.pointer.label}
                    </span>
                  )}
                </motion.div>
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
                    <div className="flex-1 min-h-0">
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
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-400 gap-4">
                    <Loader2 className="w-12 h-12 animate-spin text-indigo-500" />
                    <p className="font-bold tracking-widest uppercase text-xs">
                      Compiling Simulation…
                      {appletProgressLines > 0 ? ` (${appletProgressLines} lines streamed)` : ""}
                    </p>
                  </div>
                ))}
              {viewMode === "video" && <VideoRenderer videoId={videoId} />}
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
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-400 gap-4">
                    <Loader2 className="w-12 h-12 animate-spin text-indigo-500" />
                    <p className="font-bold tracking-widest uppercase text-xs">
                      Rendering Manim animation… (~10-35s)
                    </p>
                  </div>
                ))}
              {viewMode === "mermaid" && (
                <MermaidRenderer code={mermaidCode} className="w-full h-full" />
              )}
              {viewMode === "geogebra" && (
                <GeoGebraRenderer commands={geogebraCommands} appName={geogebraApp} />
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
                />
              )}
              {viewMode === "quiz" && quizData && (
                <QuizRenderer
                  key={quizData.question}
                  quiz={quizData}
                  onAnswer={handleQuizAnswer}
                  onSaveFlashcard={handleSaveQuizFlashcard}
                />
              )}
              {viewMode === "drawing" && (
                <DrawingBoard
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

          {/* Floating Local Video PiP (compact pill when camera off; expands when Camera is enabled) */}
          <motion.div
            ref={pipContainerRef}
            drag
            dragMomentum={false}
            className={`absolute bottom-5 left-8 cursor-grab active:cursor-grabbing overflow-hidden z-50 group ${
              isCameraOn
                ? "w-44 h-32 bg-black rounded-2xl shadow-xl ring-2 ring-slate-700"
                : "px-3 py-1.5 bg-[#0f172a]/90 rounded-full shadow-md ring-1 ring-slate-700/80 backdrop-blur-md"
            }`}
          >
            {isCameraOn ? (
              <>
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
              </>
            ) : (
              <div className="flex items-center gap-2 pointer-events-none">
                <VideoOff className="w-3.5 h-3.5 text-slate-400" />
                <p className="text-[9px] text-slate-300 font-bold uppercase tracking-[0.16em]">
                  Camera Off
                </p>
              </div>
            )}
          </motion.div>
        </div>

        {/* Right sidebar */}
        <AnimatePresence>
          {sideOpen && !fullscreen && (
            <motion.aside
              initial={{ width: 0, opacity: 0 }}
              animate={{
                width: typeof window !== "undefined" && window.innerWidth < 768 ? "100%" : 400,
                opacity: 1,
              }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="flex flex-col overflow-hidden shrink-0 bg-white rounded-[32px] border border-slate-200/60 shadow-[0_8px_40px_rgb(0,0,0,0.04)] h-full relative z-20"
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
                            <ReactMarkdown>{liveAgentText}</ReactMarkdown>
                          </div>
                          <p className="text-[10px] mt-2 font-bold text-indigo-400">Speaking…</p>
                        </div>
                      </div>
                    )}
                    <div ref={chatEnd} />
                  </div>
                )}

                {activeTab === "notes" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-700">Session Notes</h3>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void generateFlashcardsFromNotes()}
                          disabled={flashcardsBusy}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                          title="Auto-generate SM-2 flashcards from notes or chat"
                        >
                          {flashcardsBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <BookmarkPlus className="w-3 h-3" />
                          )}
                          Cards
                        </button>
                        <button
                          type="button"
                          onClick={() => exportStudyPack("md")}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title="Download Study Pack (.md)"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => exportStudyPack("pdf")}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title="Print / Save Study Pack PDF"
                        >
                          <Printer className="w-3 h-3" />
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
                        <ReactMarkdown>{notesMd}</ReactMarkdown>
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
                          onClick={() => exportStudyPack("md")}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Download className="w-3 h-3" /> .md
                        </button>
                        <button
                          type="button"
                          onClick={() => exportStudyPack("pdf")}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" /> PDF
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
                        <ReactMarkdown>{summaryMd}</ReactMarkdown>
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
                                    <Sparkles className="w-3 h-3" /> Ask AI about this
                                  </button>
                                )}
                                {u.attachedToAgent && (
                                  <span className="badge badge-success text-[10px] mt-2 inline-flex items-center gap-1">
                                    <Sparkles className="w-3 h-3" /> Attached to AI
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
                          "Animate the Pythagorean theorem",
                          "Build me a React todo app",
                          "Show a sine wave from a unit circle",
                          "Visualize bubble sort",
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

                  <div className="flex gap-3">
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
                      className="w-14 h-14 rounded-2xl flex items-center justify-center border-0 bg-slate-900 text-white shadow-md shadow-slate-900/20 disabled:opacity-40 hover:bg-black transition-colors cursor-pointer"
                    >
                      {isSending ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <Send className="w-5 h-5 ml-1" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      {/* Floating Bottom Dock */}
      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 flex items-center gap-2 p-2 bg-white/70 backdrop-blur-3xl border border-white/40 rounded-[28px] shadow-[0_20px_50px_rgba(0,0,0,0.1)] z-50 ring-1 ring-black/5">
        <div className="flex items-center gap-2 bg-black/5 rounded-[22px] p-1">
          <TrackToggle
            source={Track.Source.Microphone}
            className="w-11 h-11 rounded-[18px] border-0 flex items-center justify-center transition-all cursor-pointer bg-white text-slate-700 hover:bg-slate-50 data-[state=off]:bg-red-500 data-[state=off]:text-white shadow-sm"
          />

          <div className="h-11 min-w-[140px] px-4 rounded-[18px] bg-white/50 flex items-center justify-center gap-2 transition-all">
            <AgentStatusIndicator isMicMuted={isMicMuted} />
          </div>

          {voiceAssistant.state === "speaking" && (
            <button
              onClick={() => void stopAgentSpeaking()}
              className="w-11 h-11 rounded-[18px] border-0 flex items-center justify-center transition-all cursor-pointer bg-orange-500 text-white hover:bg-orange-600 shadow-sm animate-pulse"
              title="Stop AI from speaking"
            >
              <Square className="w-4 h-4 fill-current" />
            </button>
          )}
        </div>

        <div className="w-[1px] h-6 bg-black/10 mx-1" />

        <button
          type="button"
          onClick={() => void toggleVisionSource("camera")}
          disabled={cameraStarting}
          className={`w-11 h-11 rounded-[22px] border-0 flex items-center justify-center transition-all cursor-pointer shadow-sm disabled:opacity-60 ${
            isCameraOn
              ? "bg-indigo-600 text-white hover:bg-indigo-700"
              : "bg-white/50 text-slate-700 hover:bg-white"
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

        <div className="w-[1px] h-6 bg-black/10 mx-1" />

        <DisconnectButton className="w-11 h-11 rounded-[22px] border-0 bg-red-50 text-red-600 flex items-center justify-center hover:bg-red-500 hover:text-white transition-all cursor-pointer shadow-sm group">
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
      <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-slate-500 whitespace-nowrap">
        {text}
      </span>
    </div>
  );
}
