"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  BookOpen,
  Code2,
  Download,
  FileText,
  Gauge,
  Image as ImageIcon,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  Monitor,
  PenTool,
  PhoneOff,
  Play,
  Send,
  Share2,
  Upload,
  Video,
} from "lucide-react";
import Logo from "@/components/Logo";

type DemoMode = "board" | "code" | "diagram" | "graph" | "notes";
type DemoSidebarTab = "chat" | "notes" | "summary" | "files";
type PlanetId = "earth" | "mars" | "jupiter";

const DEMO_MODES: Array<{ id: DemoMode; label: string }> = [
  { id: "board", label: "Board" },
  { id: "code", label: "Code" },
  { id: "diagram", label: "Diagram" },
  { id: "graph", label: "Graph" },
  { id: "notes", label: "Notes" },
];

const PLANETS: Record<PlanetId, { label: string; g: number }> = {
  earth: { label: "Earth", g: 9.81 },
  mars: { label: "Mars", g: 3.71 },
  jupiter: { label: "Jupiter", g: 24.79 },
};

// Fixed chart scale fitting every slider & planet combination without clipping.
const CHART_MAX_X = 120;
const CHART_MAX_Y = 52;
const PAD_L = 40;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 28;
const PLOT_W = 420 - PAD_L - PAD_R;
const PLOT_H = 220 - PAD_T - PAD_B;

function toSvgX(x: number): number {
  return PAD_L + Math.min(1, Math.max(0, x / CHART_MAX_X)) * PLOT_W;
}

function toSvgY(y: number): number {
  return PAD_T + PLOT_H - Math.min(1, Math.max(0, y / CHART_MAX_Y)) * PLOT_H;
}

function computeTrajectory(angleDeg: number, velocity: number, g: number) {
  const rad = (angleDeg * Math.PI) / 180;
  const vx = velocity * Math.cos(rad);
  const vy = velocity * Math.sin(rad);
  const flightTime = (2 * vy) / g;
  const range = vx * flightTime;
  const maxHeight = (vy * vy) / (2 * g);
  const apexX = range / 2;

  const pts: Array<{ x: number; y: number }> = [];
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * flightTime;
    const x = vx * t;
    const y = Math.max(0, vy * t - 0.5 * g * t * t);
    pts.push({ x, y });
  }
  const path = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${toSvgX(p.x).toFixed(1)},${toSvgY(p.y).toFixed(1)}`)
    .join(" ");

  return { vx, vy, flightTime, range, maxHeight, apexX, path, pts };
}

function buildWavePath(freq: number): string {
  const pts: string[] = [];
  for (let i = 0; i <= 140; i++) {
    const t = (i / 140) * 10;
    const x = 36 + (i / 140) * 510;
    const y = 100 - Math.exp(-0.22 * t) * Math.sin(freq * t) * 76;
    pts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(" ");
}

export default function WorkspacePreview() {
  const prefersReducedMotion = useReducedMotion();
  const [lidOpen, setLidOpen] = useState(false);
  const [mode, setMode] = useState<DemoMode>("code");
  const [sideTab, setSideTab] = useState<DemoSidebarTab>("chat");
  const [mobilePanel, setMobilePanel] = useState<"board" | "chat">("board");

  // Projectile motion state
  const [angle, setAngle] = useState(45);
  const [velocity, setVelocity] = useState(20);
  const [planet, setPlanet] = useState<PlanetId>("earth");
  const [prevArcPath, setPrevArcPath] = useState<string | null>(null);
  const [ballProgress, setBallProgress] = useState<number>(1);
  const [launching, setLaunching] = useState(false);

  // Restored Graph tab frequency slider
  const [freq, setFreq] = useState(2);

  const lidTimerRef = useRef<number | null>(null);
  const launchRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (prefersReducedMotion) {
      lidTimerRef.current = window.setTimeout(() => setLidOpen(true), 0);
    } else {
      lidTimerRef.current = window.setTimeout(() => setLidOpen(true), 120);
    }
    return () => {
      if (lidTimerRef.current !== null) window.clearTimeout(lidTimerRef.current);
      if (launchRafRef.current !== null) window.cancelAnimationFrame(launchRafRef.current);
    };
  }, [prefersReducedMotion]);

  const g = PLANETS[planet].g;
  const traj = useMemo(() => computeTrajectory(angle, velocity, g), [angle, velocity, g]);

  const triggerLaunch = () => {
    if (launchRafRef.current !== null) window.cancelAnimationFrame(launchRafRef.current);
    setLaunching(true);
    setBallProgress(0);
    let start: number | null = null;
    const duration = 950;
    const tick = (now: number) => {
      if (start === null) start = now;
      const p = Math.min(1, (now - start) / duration);
      setBallProgress(p);
      if (p < 1) {
        launchRafRef.current = window.requestAnimationFrame(tick);
      } else {
        setLaunching(false);
        launchRafRef.current = null;
      }
    };
    launchRafRef.current = window.requestAnimationFrame(tick);
  };

  const handlePlanetChange = (next: PlanetId) => {
    if (next === planet) return;
    setPrevArcPath(traj.path);
    setPlanet(next);
    triggerLaunch();
  };

  const ballPoint = useMemo(() => {
    const idx = Math.min(
      traj.pts.length - 1,
      Math.max(0, Math.round(ballProgress * (traj.pts.length - 1)))
    );
    return traj.pts[idx] ?? { x: 0, y: 0 };
  }, [ballProgress, traj.pts]);

  const modeLabel =
    mode === "board"
      ? "BOARD MODE"
      : mode === "code"
        ? "CODE MODE"
        : mode === "diagram"
          ? "MERMAID MODE"
          : mode === "graph"
            ? "DESMOS MODE"
            : "NOTES MODE";

  return (
    <div className="relative mx-auto w-full text-left">
      {/* 3D Perspective Stage */}
      <div
        className="relative mx-auto w-full"
        style={{ perspective: "1900px", perspectiveOrigin: "50% 42%" }}
      >
        {/* MacBook Pro Display Lid */}
        <motion.div
          initial={{
            rotateX: prefersReducedMotion ? 0 : -76,
            scale: prefersReducedMotion ? 1 : 0.96,
          }}
          animate={{
            rotateX: lidOpen ? 0 : -76,
            scale: lidOpen ? 1 : 0.96,
          }}
          transition={{
            duration: prefersReducedMotion ? 0 : 1.05,
            ease: [0.22, 1, 0.36, 1],
          }}
          style={{ transformOrigin: "50% 100%" }}
          onClick={() => {
            if (!lidOpen) setLidOpen(true);
          }}
          className={`relative mx-auto w-[96%] sm:w-[94%] rounded-[26px] sm:rounded-[34px] bg-gradient-to-b from-[#3d414c] via-[#1c1f26] to-[#111318] p-[1.5px] shadow-[0_38px_90px_-34px_rgba(15,23,42,0.44)] ${
            lidOpen ? "" : "cursor-pointer"
          }`}
        >
          {/* Uniform bezel padding on ALL 4 sides -> exact concentric circular curves */}
          <div className="relative rounded-[24.5px] sm:rounded-[32.5px] bg-[#0a0b0e] p-[12px] sm:p-[16px]">
            {/* Camera lens centered cleanly inside the uniform top bezel */}
            <div
              aria-hidden="true"
              className="absolute top-[3.5px] sm:top-[4.5px] left-1/2 -translate-x-1/2 flex items-center justify-center z-20"
            >
              <span className="w-[5px] h-[5px] sm:w-[7px] sm:h-[7px] rounded-full bg-[#1a1d26] ring-1 ring-white/15 flex items-center justify-center">
                <span className="w-[2px] h-[2px] rounded-full bg-indigo-300/60" />
              </span>
            </div>

            {/* Inner screen viewport — exact concentric radius, no backdrop-blur or wrapper bg bleed */}
            <motion.div
              initial={{ opacity: prefersReducedMotion ? 1 : 0.1 }}
              animate={{ opacity: lidOpen ? 1 : 0.1 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.68, delay: lidOpen ? 0.22 : 0 }}
              className="relative rounded-[12.5px] sm:rounded-[16.5px] overflow-hidden flex flex-col"
            >
              {/* Solid white macOS unified toolbar with matching top curve */}
              <div className="h-11 sm:h-12 px-3 sm:px-4 rounded-t-[12.5px] sm:rounded-t-[16.5px] bg-white border-b border-slate-200/80 grid grid-cols-[auto_1fr_auto] md:grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3">
                {/* Three macOS traffic light dots + app mark */}
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex items-center gap-[6px] sm:gap-[7px] shrink-0" aria-hidden="true">
                    <span className="w-[10px] h-[10px] sm:w-[11px] sm:h-[11px] rounded-full bg-[#ff5f57] border border-[#e0443e]/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]" />
                    <span className="w-[10px] h-[10px] sm:w-[11px] sm:h-[11px] rounded-full bg-[#febc2e] border border-[#d89e24]/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]" />
                    <span className="w-[10px] h-[10px] sm:w-[11px] sm:h-[11px] rounded-full bg-[#28c840] border border-[#1aab29]/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]" />
                  </div>
                  <span className="hidden md:block h-4 w-px bg-slate-200/90" />
                  <div className="hidden md:flex items-center gap-1.5 min-w-0">
                    <Logo size="sm" iconOnly />
                    <span className="text-[11.5px] font-semibold text-slate-800 truncate">
                      Synap Session
                    </span>
                  </div>
                </div>

                {/* Centered macOS address pill */}
                <div className="flex items-center justify-center min-w-0">
                  <div className="inline-flex items-center gap-1 h-7 px-3 sm:px-3.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] text-slate-600 max-w-full overflow-hidden">
                    <Lock className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-slate-400 shrink-0 mr-0.5" />
                    <span className="hidden sm:inline text-slate-400 shrink-0">https://</span>
                    <span className="font-medium text-slate-800 truncate">
                      synap-five.vercel.app
                    </span>
                    <span className="hidden sm:inline text-slate-400 shrink-0">/</span>
                  </div>
                </div>

                {/* Status chips */}
                <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
                  <div className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10.5px] font-semibold tabular-nums">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    04:18
                  </div>
                  <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-slate-200/80 bg-white text-[10.5px] font-medium text-slate-600">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                    Synced
                  </span>
                  <span className="hidden xl:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-slate-200/80 bg-slate-50 text-[10.5px] font-medium text-slate-700">
                    <Share2 className="w-2.5 h-2.5 text-slate-400" />
                    Kinematics Lab
                  </span>
                </div>
              </div>

              {/* Main split workspace with matching bottom curve */}
              <div className="p-3 sm:p-4 rounded-b-[12.5px] sm:rounded-b-[16.5px] bg-[#f4f5f7] lg:min-h-[520px]">
                <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 lg:hidden">
                  <button
                    type="button"
                    aria-pressed={mobilePanel === "board"}
                    onClick={() => setMobilePanel("board")}
                    className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold transition-colors ${
                      mobilePanel === "board"
                        ? "bg-slate-950 text-white shadow-sm"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    <PenTool className="h-3.5 w-3.5" />
                    Board
                  </button>
                  <button
                    type="button"
                    aria-pressed={mobilePanel === "chat"}
                    onClick={() => setMobilePanel("chat")}
                    className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold transition-colors ${
                      mobilePanel === "chat"
                        ? "bg-slate-950 text-white shadow-sm"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Chat
                  </button>
                </div>

                <div className="grid grid-cols-1 items-start gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_284px]">
                {/* Whiteboard card */}
                <div className={`${mobilePanel === "board" ? "flex" : "hidden"} lg:flex relative min-w-0 flex-col overflow-hidden rounded-[16px] border border-slate-200/80 bg-white min-h-[300px] sm:min-h-[360px] lg:min-h-[420px]`}>
                  {/* Whiteboard header */}
                  <div className="flex flex-col gap-2 border-b border-slate-100 bg-white px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:px-4">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-center shrink-0">
                        <PenTool className="w-3.5 h-3.5 text-slate-900" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-bold text-slate-950 leading-tight truncate">
                          Live AI Whiteboard
                        </div>
                        <div className="text-[9.5px] font-bold tracking-wider text-slate-400">
                          {modeLabel}
                        </div>
                      </div>
                    </div>

                    <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:shrink-0">
                      <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] sm:flex-none">
                        <div className="inline-flex min-w-max items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
                          {DEMO_MODES.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setMode(m.id)}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                                mode === m.id
                                  ? "bg-white text-slate-950 shadow-xs"
                                  : "text-slate-500 hover:text-slate-900"
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <span className="hidden sm:flex w-7 h-7 rounded-lg border border-slate-200 items-center justify-center text-slate-400">
                        <Maximize2 className="w-3 h-3" />
                      </span>
                    </div>
                  </div>

                  {/* Canvas area */}
                  <div className="flex-1 p-3 sm:p-3.5 bg-slate-50/70 flex flex-col">
                    <div className="flex min-h-[250px] flex-1 flex-col overflow-hidden rounded-[14px] border border-slate-200/90 bg-white sm:min-h-[300px] lg:min-h-[340px]">
                      {mode === "board" && (
                        <div className="relative flex min-h-[250px] flex-1 flex-col justify-between bg-white p-4 sm:min-h-[300px] sm:p-5 lg:min-h-[340px] bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:18px_18px]">
                          <div className="space-y-4">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="text-[17px] font-hand font-bold text-slate-900 tracking-tight border-b-2 border-indigo-400/50 pb-0.5 inline-block">
                                  Projectile Range Formula
                                </div>
                              </div>
                              <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200/80 text-[9.5px] font-bold text-indigo-700">
                                Topics (2)
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-4">
                              <div className="rounded-xl border-2 border-indigo-500/40 bg-indigo-50/60 px-4 py-2.5 text-[14px] font-serif text-slate-900">
                                R = (v₀² · sin 2θ) / g
                              </div>
                              <div className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-[11px] font-hand text-slate-700">
                                Max range at <strong className="text-indigo-700">θ = 45°</strong>
                              </div>
                            </div>

                            <svg
                              viewBox="0 0 460 132"
                              className="w-full max-w-[460px] h-auto"
                              aria-label="Hand-drawn projectile diagram preview"
                            >
                              <line x1="22" y1="108" x2="430" y2="108" stroke="#334155" strokeWidth="2" strokeLinecap="round" />
                              <path
                                d="M 38 106 Q 190 6 356 106"
                                fill="none"
                                stroke="#4f46e5"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                strokeDasharray="6 4"
                              />
                              <circle cx="195" cy="56" r="5" fill="#fff" stroke="#4f46e5" strokeWidth="2.2" />
                              <text x="195" y="42" textAnchor="middle" fontSize="11" fontWeight="700" fill="#312e81">
                                Peak height
                              </text>
                              <line x1="38" y1="106" x2="96" y2="70" stroke="#0f172a" strokeWidth="2.2" strokeLinecap="round" />
                              <text x="86" y="100" fontSize="11" fontWeight="600" fill="#0f172a">
                                θ = 45°
                              </text>
                              <line x1="38" y1="120" x2="356" y2="120" stroke="#64748b" strokeWidth="1.5" />
                              <text x="197" y="130" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="#475569">
                                Range R = {traj.range.toFixed(1)} m ({PLANETS[planet].label})
                              </text>
                            </svg>
                          </div>

                          {/* Subtle live macOS-style AI cursor */}
                          <motion.div
                            aria-hidden="true"
                            animate={
                              prefersReducedMotion
                                ? undefined
                                : { x: [0, 74, 18, 0], y: [0, -14, 12, 0] }
                            }
                            transition={{ duration: 6.5, repeat: Infinity, ease: "easeInOut" }}
                            className="pointer-events-none absolute right-[28%] top-[44%] flex items-center gap-1.5"
                          >
                            <svg width="16" height="20" viewBox="0 0 18 22" className="drop-shadow-sm">
                              <path
                                d="M1.5 1.5L1.5 17.5L5.8 13.6L8.9 20.2L11.4 19L8.3 12.6L14.2 12.6L1.5 1.5Z"
                                fill="#0f172a"
                                stroke="#ffffff"
                                strokeWidth="1.4"
                                strokeLinejoin="round"
                              />
                            </svg>
                            <span className="px-2 py-0.5 rounded-full bg-slate-900 text-white text-[9.5px] font-semibold shadow-sm whitespace-nowrap">
                              Writing formula
                            </span>
                          </motion.div>

                          <div className="pt-2.5 border-t border-slate-200/70 flex items-center justify-between text-[10.5px] text-slate-500">
                            <span>Page 1 / 1 · Interactive draw, edit &amp; rewind</span>
                            <span className="font-semibold text-slate-800">Follow AI · ON</span>
                          </div>
                        </div>
                      )}

                      {mode === "code" && (
                        <div className="grid min-h-[250px] flex-1 grid-cols-1 lg:min-h-[340px] lg:grid-cols-[238px_1fr]">
                          {/* Live synced kinematics code pane */}
                          <div className="bg-[#0b1120] flex flex-col min-w-0 border-b lg:border-b-0 lg:border-r border-slate-800">
                            <div className="h-8 px-3 border-b border-white/10 bg-slate-900/90 flex items-center justify-between text-[10px] font-mono text-slate-300">
                              <span className="inline-flex items-center gap-1.5">
                                <Code2 className="w-3 h-3 text-indigo-300" />
                                trajectory.ts
                              </span>
                              <span className="text-slate-500">{PLANETS[planet].label}</span>
                            </div>
                            <div className="flex-1 p-3.5 font-mono text-[10.5px] leading-[1.72] text-slate-300 overflow-x-auto">
                              <div>
                                <span className="text-indigo-300">const</span> θ ={" "}
                                <span className="text-emerald-300">{angle}</span>;{" "}
                                <span className="text-slate-500">{"// deg"}</span>
                              </div>
                              <div>
                                <span className="text-indigo-300">const</span> v₀ ={" "}
                                <span className="text-emerald-300">{velocity}</span>;{" "}
                                <span className="text-slate-500">{"// m/s"}</span>
                              </div>
                              <div>
                                <span className="text-indigo-300">const</span> g ={" "}
                                <span className="text-amber-200">{g.toFixed(2)}</span>;{" "}
                                <span className="text-slate-500">{"// m/s²"}</span>
                              </div>
                              <div className="mt-2 text-slate-400">
                                <span className="text-indigo-300">const</span> vx = v₀·cos(θ);
                              </div>
                              <div className="text-slate-400">
                                <span className="text-indigo-300">const</span> vy = v₀·sin(θ);
                              </div>
                              <div className="mt-2 bg-indigo-500/10 -mx-1 px-1 rounded text-indigo-100">
                                range = vx · (2·vy / g);
                              </div>
                              <div className="text-slate-300">peak = vy² / (2·g);</div>
                              <div className="mt-3 pt-2.5 border-t border-white/10 space-y-1 text-[10px]">
                                <div className="flex justify-between">
                                  <span className="text-slate-500">range</span>
                                  <span className="text-emerald-300 font-semibold tabular-nums">
                                    {traj.range.toFixed(1)} m
                                  </span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-slate-500">peak</span>
                                  <span className="text-indigo-200 font-semibold tabular-nums">
                                    {traj.maxHeight.toFixed(1)} m
                                  </span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-slate-500">flightTime</span>
                                  <span className="text-slate-200 font-semibold tabular-nums">
                                    {traj.flightTime.toFixed(2)} s
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Live Projectile Motion Simulator */}
                          <div className="bg-slate-50/60 flex flex-col min-w-0 justify-between">
                            {/* Top gravity selector + Launch */}
                            <div className="h-9 px-3 border-b border-slate-200 bg-white flex items-center justify-between gap-2 text-[10px]">
                              <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5">
                                {(["earth", "mars", "jupiter"] as const).map((id) => (
                                  <button
                                    key={id}
                                    type="button"
                                    onClick={() => handlePlanetChange(id)}
                                    className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                                      planet === id
                                        ? "bg-white text-slate-950 shadow-xs"
                                        : "text-slate-500 hover:text-slate-900"
                                    }`}
                                  >
                                    {PLANETS[id].label}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                onClick={triggerLaunch}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-950 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                              >
                                <Play className="w-2.5 h-2.5 fill-current" />
                                {launching ? "Flying…" : "Launch"}
                              </button>
                            </div>

                            {/* Trajectory plot */}
                            <div className="flex-1 flex flex-col justify-center px-3 pt-2">
                              <svg
                                viewBox="0 0 420 220"
                                className="w-full h-auto"
                                aria-label="Projectile trajectory simulator"
                              >
                                <defs>
                                  <linearGradient id="synap-traj-fill" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#312e81" stopOpacity="0.14" />
                                    <stop offset="100%" stopColor="#312e81" stopOpacity="0" />
                                  </linearGradient>
                                </defs>

                                {/* Grid lines */}
                                {[12, 24, 36, 48].map((yv) => (
                                  <g key={yv}>
                                    <line
                                      x1={PAD_L}
                                      y1={toSvgY(yv)}
                                      x2={420 - PAD_R}
                                      y2={toSvgY(yv)}
                                      stroke="#e2e8f0"
                                      strokeWidth="1"
                                    />
                                    <text
                                      x={PAD_L - 6}
                                      y={toSvgY(yv) + 3}
                                      textAnchor="end"
                                      fontSize="9"
                                      fill="#94a3b8"
                                    >
                                      {yv}m
                                    </text>
                                  </g>
                                ))}
                                {[0, 30, 60, 90, 120].map((xv) => (
                                  <g key={xv}>
                                    <line
                                      x1={toSvgX(xv)}
                                      y1={PAD_T}
                                      x2={toSvgX(xv)}
                                      y2={220 - PAD_B}
                                      stroke="#f1f5f9"
                                      strokeWidth="1"
                                    />
                                    <text
                                      x={toSvgX(xv)}
                                      y={220 - PAD_B + 13}
                                      textAnchor="middle"
                                      fontSize="9"
                                      fill="#94a3b8"
                                    >
                                      {xv}m
                                    </text>
                                  </g>
                                ))}

                                {/* Axes */}
                                <line
                                  x1={PAD_L}
                                  y1={220 - PAD_B}
                                  x2={420 - PAD_R}
                                  y2={220 - PAD_B}
                                  stroke="#94a3b8"
                                  strokeWidth="1.25"
                                />
                                <line
                                  x1={PAD_L}
                                  y1={PAD_T}
                                  x2={PAD_L}
                                  y2={220 - PAD_B}
                                  stroke="#94a3b8"
                                  strokeWidth="1.25"
                                />

                                {/* Previous planet comparison arc */}
                                {prevArcPath && (
                                  <path
                                    d={prevArcPath}
                                    fill="none"
                                    stroke="#94a3b8"
                                    strokeWidth="1.5"
                                    strokeDasharray="4 4"
                                  />
                                )}

                                {/* Shaded current arc */}
                                <path
                                  d={`${traj.path} L${toSvgX(traj.range).toFixed(1)},${toSvgY(0).toFixed(1)} L${toSvgX(0).toFixed(1)},${toSvgY(0).toFixed(1)} Z`}
                                  fill="url(#synap-traj-fill)"
                                />
                                <path
                                  d={traj.path}
                                  fill="none"
                                  stroke="#312e81"
                                  strokeWidth="2.4"
                                  strokeLinecap="round"
                                />

                                {/* Peak vertical dashed guide */}
                                {traj.maxHeight <= CHART_MAX_Y && traj.apexX <= CHART_MAX_X && (
                                  <g>
                                    <line
                                      x1={toSvgX(traj.apexX)}
                                      y1={toSvgY(traj.maxHeight)}
                                      x2={toSvgX(traj.apexX)}
                                      y2={toSvgY(0)}
                                      stroke="#6366f1"
                                      strokeWidth="1"
                                      strokeDasharray="3 3"
                                    />
                                    <circle
                                      cx={toSvgX(traj.apexX)}
                                      cy={toSvgY(traj.maxHeight)}
                                      r="3.2"
                                      fill="#ffffff"
                                      stroke="#4f46e5"
                                      strokeWidth="2"
                                    />
                                    <text
                                      x={toSvgX(traj.apexX)}
                                      y={Math.max(12, toSvgY(traj.maxHeight) - 7)}
                                      textAnchor="middle"
                                      fontSize="9"
                                      fontWeight="600"
                                      fill="#312e81"
                                    >
                                      Peak {traj.maxHeight.toFixed(1)}m
                                    </text>
                                  </g>
                                )}

                                {/* Moving projectile dot */}
                                <circle
                                  cx={toSvgX(ballPoint.x)}
                                  cy={toSvgY(ballPoint.y)}
                                  r="5"
                                  fill="#0f172a"
                                  stroke="#ffffff"
                                  strokeWidth="2"
                                />
                              </svg>
                            </div>

                            {/* Angle & Velocity sliders */}
                            <div className="px-3.5 py-2.5 border-t border-slate-200/80 bg-white grid grid-cols-2 gap-3 text-[10.5px]">
                              <label className="space-y-1">
                                <div className="flex justify-between font-medium text-slate-600">
                                  <span>Angle</span>
                                  <span className="font-mono text-slate-950">{angle}°</span>
                                </div>
                                <input
                                  type="range"
                                  min={15}
                                  max={75}
                                  step={1}
                                  value={angle}
                                  onChange={(e) => {
                                    setAngle(Number(e.target.value));
                                    setBallProgress(1);
                                  }}
                                  className="w-full accent-slate-950 cursor-pointer"
                                />
                              </label>
                              <label className="space-y-1">
                                <div className="flex justify-between font-medium text-slate-600">
                                  <span>Velocity</span>
                                  <span className="font-mono text-slate-950">{velocity} m/s</span>
                                </div>
                                <input
                                  type="range"
                                  min={10}
                                  max={20}
                                  step={1}
                                  value={velocity}
                                  onChange={(e) => {
                                    setVelocity(Number(e.target.value));
                                    setBallProgress(1);
                                  }}
                                  className="w-full accent-indigo-700 cursor-pointer"
                                />
                              </label>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Restored original Diagram tab */}
                      {mode === "diagram" && (
                        <div className="flex-1 flex items-center justify-center p-6 bg-slate-50/30">
                          <div className="relative w-full max-w-lg">
                            <svg
                              viewBox="0 0 600 180"
                              className="w-full h-auto block"
                              aria-label="Architecture flow"
                            >
                              <g stroke="#cbd5e1" strokeWidth="1.5" fill="none">
                                <line x1="115" y1="90" x2="180" y2="90" />
                                <line x1="295" y1="90" x2="360" y2="52" />
                                <line x1="295" y1="90" x2="360" y2="128" />
                                <line x1="475" y1="52" x2="515" y2="90" />
                                <line x1="475" y1="128" x2="515" y2="90" />
                              </g>
                              {[
                                { x: 15, y: 68, w: 100, label: "Browser" },
                                { x: 180, y: 68, w: 115, label: "Load balancer", active: true },
                                { x: 360, y: 30, w: 115, label: "API server A" },
                                { x: 360, y: 106, w: 115, label: "API server B" },
                                { x: 515, y: 68, w: 72, label: "DB" },
                              ].map((n) => (
                                <g key={n.label}>
                                  <rect
                                    x={n.x}
                                    y={n.y}
                                    width={n.w}
                                    height="44"
                                    rx="10"
                                    fill={n.active ? "#0f172a" : "#ffffff"}
                                    stroke={n.active ? "#0f172a" : "#cbd5e1"}
                                  />
                                  <text
                                    x={n.x + n.w / 2}
                                    y={n.y + 26}
                                    textAnchor="middle"
                                    fontSize="12"
                                    fontWeight="600"
                                    fill={n.active ? "#ffffff" : "#0f172a"}
                                  >
                                    {n.label}
                                  </text>
                                </g>
                              ))}
                            </svg>
                            <div className="absolute left-[39.6%] top-[62%] -translate-x-1/2 flex flex-col items-center pointer-events-none">
                              <span className="relative flex h-4 w-4">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-500/20 border-2 border-rose-500 items-center justify-center">
                                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                                </span>
                              </span>
                              <span className="mt-1 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-semibold shadow-xs whitespace-nowrap">
                                Traffic split
                              </span>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Restored original Graph tab (damped oscillation) */}
                      {mode === "graph" && (
                        <div className="flex-1 p-6 flex flex-col justify-between bg-slate-50/30">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="font-mono text-xs font-semibold text-slate-900">
                              y = e^(−0.22x) · sin({freq}x)
                            </span>
                            <label className="flex items-center gap-2 text-[11px] font-medium text-slate-600">
                              Frequency
                              <input
                                type="range"
                                min={1}
                                max={4}
                                step={0.5}
                                value={freq}
                                onChange={(e) => setFreq(Number(e.target.value))}
                                className="w-24 accent-indigo-700 cursor-pointer"
                              />
                              <span className="font-mono text-slate-900 w-6 text-right">
                                {freq}
                              </span>
                            </label>
                          </div>
                          <svg
                            viewBox="0 0 580 200"
                            className="w-full h-auto my-2"
                            aria-label="Damped sine wave plot"
                          >
                            <defs>
                              <linearGradient id="synap-wave-fill" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#312e81" stopOpacity="0.14" />
                                <stop offset="100%" stopColor="#312e81" stopOpacity="0" />
                              </linearGradient>
                            </defs>
                            <g stroke="#e2e8f0" strokeWidth="1">
                              {[40, 80, 120, 160].map((y) => (
                                <line key={y} x1="36" y1={y} x2="546" y2={y} />
                              ))}
                              {[138, 240, 342, 444].map((x) => (
                                <line key={x} x1={x} y1="16" x2={x} y2="184" />
                              ))}
                            </g>
                            <line x1="36" y1="100" x2="546" y2="100" stroke="#94a3b8" strokeWidth="1.25" />
                            <line x1="36" y1="16" x2="36" y2="184" stroke="#94a3b8" strokeWidth="1.25" />
                            <path d={`${buildWavePath(freq)} L546,100 L36,100 Z`} fill="url(#synap-wave-fill)" />
                            <path
                              d={buildWavePath(freq)}
                              fill="none"
                              stroke="#312e81"
                              strokeWidth="2.5"
                              strokeLinecap="round"
                            />
                          </svg>
                          <div className="text-[10.5px] text-slate-400">
                            Drag the slider to adjust oscillation frequency in real time.
                          </div>
                        </div>
                      )}

                      {/* Restored original Notes tab (AVL trees, without flashcard block) */}
                      {mode === "notes" && (
                        <div className="flex-1 p-6 bg-slate-50/40 flex flex-col justify-between">
                          <div className="space-y-3 text-left">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                              Generated study notes
                            </div>
                            <p className="text-[15px] font-semibold text-slate-950">
                              Balance factors in AVL trees
                            </p>
                            <ul className="space-y-2 text-[13px] text-slate-600 list-disc pl-4">
                              <li>Defined as height(left) − height(right) for each node.</li>
                              <li>
                                Valid range is −1, 0, or +1; anything outside triggers a rotation.
                              </li>
                              <li>Single rotations fix LL/RR imbalance; double fix LR/RL.</li>
                            </ul>
                          </div>
                          <div className="pt-4 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-500">
                            <span>Synced to Neon Postgres</span>
                            <span className="inline-flex items-center gap-1 font-medium text-slate-900">
                              <Download className="w-3 h-3" />
                              Card PNG / .md / PDF
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Cohesive rounded-full bottom control dock matching /session */}
                    <div className="mt-3 flex justify-center">
                      <div className="inline-flex items-center gap-1.5 p-1.5 rounded-full bg-white border border-slate-200/90 shadow-sm">
                        <div className="inline-flex items-center gap-1 bg-slate-900/[0.045] rounded-full p-0.5">
                          <span className="w-7 h-7 rounded-full bg-white text-slate-700 shadow-xs flex items-center justify-center">
                            <Mic className="w-3.5 h-3.5" />
                          </span>
                          <span className="hidden sm:inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[9.5px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/80">
                            PTT
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-2.5 text-[9.5px] font-bold uppercase tracking-wider text-slate-600">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            Listening
                          </span>
                        </div>
                        <span className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500">
                          <Video className="w-3.5 h-3.5" />
                        </span>
                        <span className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500">
                          <Monitor className="w-3.5 h-3.5" />
                        </span>
                        <span className="w-7 h-7 rounded-full bg-rose-50 flex items-center justify-center text-rose-600">
                          <PhoneOff className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Full 4-tab sidebar (no flashcards) */}
                <aside className={`${mobilePanel === "chat" ? "flex" : "hidden"} lg:flex min-w-0 flex-col overflow-hidden rounded-[16px] border border-slate-200/80 bg-white min-h-[320px]`}>
                  <div className="grid grid-cols-4 border-b border-slate-100 p-1.5 gap-1">
                    {(
                      [
                        { id: "chat", icon: MessageSquare, label: "Chat" },
                        { id: "notes", icon: FileText, label: "Notes" },
                        { id: "summary", icon: BookOpen, label: "Summary" },
                        { id: "files", icon: Upload, label: "Files" },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSideTab(t.id)}
                        className={`py-2 rounded-xl text-[10.5px] font-semibold flex flex-col sm:flex-row items-center justify-center gap-1 transition-colors cursor-pointer ${
                          sideTab === t.id
                            ? "bg-slate-100 text-slate-950"
                            : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        <t.icon className="w-3.5 h-3.5" />
                        <span>{t.label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="flex-1 p-4 bg-slate-50/40 flex flex-col justify-between gap-3">
                    {sideTab === "chat" && (
                      <>
                        <div className="space-y-2.5">
                          <div className="rounded-2xl rounded-tr-sm bg-slate-950 text-white px-3.5 py-2.5 text-[11.5px] leading-relaxed ml-6">
                            Compare a 45° launch on Earth versus Mars.
                          </div>
                          <div className="rounded-2xl rounded-tl-sm bg-white border border-slate-200/80 text-slate-700 px-3.5 py-2.5 text-[11.5px] leading-relaxed mr-3">
                            Lower gravity keeps the projectile aloft longer. Switch to{" "}
                            <strong className="text-slate-950">Mars</strong> and hit{" "}
                            <strong className="text-slate-950">Launch</strong> to compare against
                            the dashed trail.
                          </div>
                          <div className="rounded-2xl rounded-tr-sm bg-slate-950 text-white px-3.5 py-2.5 text-[11.5px] leading-relaxed ml-6">
                            Why does 45° maximize horizontal range?
                          </div>
                          <div className="rounded-2xl rounded-tl-sm bg-white border border-slate-200/80 text-slate-700 px-3.5 py-2.5 text-[11.5px] leading-relaxed mr-3">
                            Range scales with <strong className="text-slate-950">sin(2θ)</strong>,
                            which peaks at <strong className="text-slate-950">1</strong> when θ = 45°.
                          </div>
                        </div>
                        <div className="space-y-2 pt-2 border-t border-slate-200/70">
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-slate-600 text-[10px] font-medium">
                            <Gauge className="w-3 h-3 text-indigo-500" />
                            {PLANETS[planet].label} · g = {g.toFixed(2)} m/s²
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-[11px] text-slate-400">
                              Ask the tutor…
                            </div>
                            <span className="w-8 h-8 rounded-xl bg-slate-950 text-white flex items-center justify-center shrink-0">
                              <Send className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </div>
                      </>
                    )}

                    {sideTab === "notes" && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] font-bold text-slate-900">Session Notes</span>
                          <div className="flex items-center gap-1">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 text-[9.5px] font-semibold">
                              <ImageIcon className="w-2.5 h-2.5" />
                              Card
                            </span>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-slate-200 bg-white text-slate-600 text-[9.5px] font-medium">
                              <Download className="w-2.5 h-2.5" />
                              PDF
                            </span>
                          </div>
                        </div>
                        <div className="rounded-xl bg-white border border-slate-200/80 p-3.5 space-y-2 text-[11.5px] text-slate-600">
                          <p className="font-semibold text-slate-950">Projectile kinematics</p>
                          <ul className="list-disc pl-4 space-y-1.5">
                            <li>Horizontal speed stays constant; gravity accelerates vertically.</li>
                            <li>
                              Range equals <code className="font-mono text-[10px]">v₀²·sin(2θ)/g</code>,
                              peaking at <code className="font-mono text-[10px]">θ = 45°</code>.
                            </li>
                            <li>Lower gravity increases peak height and range proportionally.</li>
                          </ul>
                        </div>
                      </div>
                    )}

                    {sideTab === "summary" && (
                      <div className="space-y-3">
                        <span className="text-[11px] font-bold text-slate-900 block">
                          Session Summary
                        </span>
                        <div className="rounded-xl bg-white border border-slate-200/80 p-3.5 text-[11.5px] leading-relaxed text-slate-600 space-y-2.5">
                          <p>
                            You simulated projectile trajectories across Earth, Mars, and Jupiter
                            gravity, reviewed an HTTP load-balancer flow diagram, plotted damped
                            oscillation, and captured AVL tree study notes.
                          </p>
                          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[10.5px]">
                            <span className="text-slate-400">Saved to Neon Postgres</span>
                            <span className="font-semibold text-slate-900">Card PNG / PDF</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {sideTab === "files" && (
                      <div className="space-y-3">
                        <span className="text-[11px] font-bold text-slate-900 block">
                          Indexed Context (1)
                        </span>
                        <div className="rounded-xl bg-white border border-slate-200/80 p-3 flex items-center gap-3">
                          <div className="w-9 h-9 rounded-lg bg-rose-50 flex items-center justify-center shrink-0">
                            <FileText className="w-4 h-4 text-rose-500" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[11.5px] font-semibold text-slate-900 truncate">
                              Physics-Ch03-Kinematics.pdf
                            </div>
                            <div className="text-[10px] text-slate-500">
                              28 chunks · Hybrid RAG ready
                            </div>
                          </div>
                        </div>
                        <p className="text-[10.5px] text-slate-500 leading-relaxed px-1">
                          Ask about any equation or example—the tutor pulls matching excerpts live
                          over voice.
                        </p>
                      </div>
                    )}
                  </div>
                </aside>
                </div>
              </div>
            </motion.div>
          </div>
        </motion.div>

        {/* Centered recessed hinge bar, shown only with the full laptop on larger screens */}
        <div
          aria-hidden="true"
          className="mx-auto hidden w-[72%] h-[5px] rounded-b-[4px] bg-gradient-to-b from-[#0b0d11] via-[#1c1f26] to-[#30343d] -mt-[1px] sm:block sm:h-[6px]"
        />

        {/* Machined aluminum lower deck lip + thumb notch, desktop only */}
        <div
          aria-hidden="true"
          className="relative hidden w-full rounded-t-[4px] rounded-b-[14px] border-t border-white/95 bg-gradient-to-b from-[#f1f3f6] via-[#d7dce4] to-[#acb3bf] shadow-[inset_0_-2px_4px_rgba(15,23,42,0.18),0_22px_44px_-18px_rgba(15,23,42,0.34)] sm:flex sm:h-[18px] sm:rounded-b-[18px]"
        >
          <div className="w-[92px] sm:w-[132px] h-[5px] sm:h-[7px] rounded-b-[8px] sm:rounded-b-[10px] bg-gradient-to-b from-[#aeb5c2] to-[#d6dbe3] shadow-[inset_0_2px_3px_rgba(15,23,42,0.24)]" />
        </div>

        {/* Grounded desk shadow */}
        <motion.div
          aria-hidden="true"
          animate={{ scaleX: lidOpen ? 1 : 0.88, opacity: lidOpen ? 1 : 0.55 }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto w-[92%] h-5 rounded-full bg-slate-950/15 blur-xl -mt-2 pointer-events-none"
        />
      </div>
    </div>
  );
}
