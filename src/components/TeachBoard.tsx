"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import rough from "roughjs";
import { getStroke } from "perfect-freehand";
import katex from "katex";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardCheck,
  Copy,
  CopyPlus,
  Diamond,
  Download,
  Eraser,
  FastForward,
  Highlighter,
  Maximize2,
  MousePointer2,
  Pause,
  Pencil,
  PenLine,
  PenTool,
  Play,
  Plus,
  Redo2,
  Rewind,
  Square,
  Trash2,
  Triangle,
  Type,
  Undo2,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { CursorTipState } from "@/components/AgentCursorOverlay";
import type { CursorTool } from "@/lib/cursor";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  cloneBoardAction,
  compileMathExpr,
  extractBoardChapters,
  getItemCopyText,
  replayBoardActions,
  resolveArrowEndpoints,
  resolveFillColor,
  resolveInkColor,
  summarizeBoardForAgent,
  translateBoardAction,
  type BoardAction,
  type BoardActionEnvelope,
  type BoardBackground,
  type BoardItem,
  type BoardPage,
  type ShapeKind,
  type TeachBoardState,
} from "@/lib/teachBoard";

const roughGen = rough.generator();

let nextUserItemCounter = 0;
function makeUserItemId(): string {
  nextUserItemCounter += 1;
  return `u-${Date.now()}-${nextUserItemCounter}`;
}

type StudentTool = "select" | "pen" | "highlighter" | "text" | "shape" | "arrow" | "eraser";

const SHAPE_OPTIONS: Array<{ id: ShapeKind; label: string; icon: typeof Square }> = [
  { id: "rect", label: "Rectangle", icon: Square },
  { id: "circle", label: "Circle", icon: Circle },
  { id: "diamond", label: "Diamond", icon: Diamond },
  { id: "triangle", label: "Triangle", icon: Triangle },
];

const BACKGROUNDS: Array<{ id: BoardBackground; label: string }> = [
  { id: "plain", label: "Plain" },
  { id: "dots", label: "Dots" },
  { id: "grid", label: "Grid" },
  { id: "lined", label: "Lined" },
  { id: "chalkboard", label: "Chalk" },
];

const INK_SWATCHES = [
  { key: "ink", light: "#0f172a", dark: "#f1f5f9", label: "Ink" },
  { key: "indigo", light: "#4f46e5", dark: "#a5b4fc", label: "Indigo" },
  { key: "blue", light: "#2563eb", dark: "#60a5fa", label: "Blue" },
  { key: "red", light: "#dc2626", dark: "#f87171", label: "Red" },
  { key: "green", light: "#059669", dark: "#34d399", label: "Green" },
  { key: "amber", light: "#d97706", dark: "#fbbf24", label: "Amber" },
];

const SPEEDS = [0.75, 1, 1.5, 2] as const;

export interface TeachBoardExport {
  dataUrl: string;
  itemCount: number;
  summary: string;
  pages?: Array<{ title: string; dataUrl: string }>;
  thumbnailDataUrl?: string;
}

export interface TeachBoardProps {
  envelopes: BoardActionEnvelope[];
  /** Number of pre-existing envelopes loaded during initial session hydration (shown immediately without replay). */
  hydratedCount?: number;
  stageRef: React.RefObject<HTMLDivElement | null>;
  onUserAction: (action: BoardAction) => void;
  onUserBoardEdit?: (dataUrl: string, summary: string, itemCount: number) => void;
  sketchSyncStatus?: "idle" | "syncing" | "synced";
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onCursorTip?: (tip: CursorTipState) => void;
  onBoardStateChange?: (summary: string, itemCount: number) => void;
  onCheckWork?: (summary: string, snapshotDataUrl?: string) => void;
  onRegisterExporter?: (exporter: (() => Promise<TeachBoardExport | null>) | null) => void;
}

function getSvgPathFromStroke(stroke: number[][]): string {
  if (!stroke.length) return "";
  const d = stroke.reduce<Array<string | number>>(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ["M", ...stroke[0], "Q"]
  );
  d.push("Z");
  return d.join(" ");
}

const katexCache = new Map<string, string>();

function renderKatexSafe(latex: string): string {
  const cached = katexCache.get(latex);
  if (cached !== undefined) return cached;
  let rendered = latex;
  try {
    rendered = katex.renderToString(latex, {
      displayMode: true,
      throwOnError: false,
      trust: false,
      strict: "ignore",
      output: "htmlAndMathml",
    });
  } catch {
    rendered = latex;
  }
  if (katexCache.size > 300) katexCache.clear();
  katexCache.set(latex, rendered);
  return rendered;
}

function computeActionDuration(action: BoardAction): number {
  switch (action.op) {
    case "title":
      return Math.min(1150, Math.max(420, action.text.length * 24));
    case "text":
      return Math.min(1500, Math.max(520, action.text.length * 14));
    case "math":
      return Math.min(1100, Math.max(560, action.latex.length * 20));
    case "equation_steps":
      return Math.min(2600, Math.max(700, action.steps.length * 480));
    case "shape":
      return 520;
    case "arrow":
      return 380;
    case "axes":
      return 780 + (action.plots?.length ?? 0) * 320;
    case "number_line":
      return 620;
    case "table":
      return 650 + action.rows.length * 120;
    case "freehand":
      return Math.min(1000, Math.max(300, action.points.length * 12));
    case "highlight":
      return 480;
    case "erase":
      return 260;
    case "focus":
      return 350;
    default:
      return 120;
  }
}

function toolForAction(action: BoardAction): { tool: CursorTool; label: string } {
  switch (action.op) {
    case "title":
    case "text":
      return { tool: "pointer", label: "Writing" };
    case "math":
    case "equation_steps":
      return { tool: "pen", label: "Writing math" };
    case "shape":
      return { tool: "pen", label: `Drawing ${action.kind}` };
    case "arrow":
      return { tool: "pen", label: "" };
    case "axes":
      return { tool: "pen", label: "Plotting" };
    case "number_line":
      return { tool: "pen", label: "Number line" };
    case "table":
      return { tool: "pen", label: "Table" };
    case "freehand":
      return action.tool === "highlighter"
        ? { tool: "highlighter", label: "" }
        : { tool: "pen", label: "" };
    case "highlight":
      return {
        tool: "highlighter",
        label: action.label || "",
      };
    case "erase":
      return { tool: "eraser", label: "Erasing" };
    case "focus":
      return { tool: "pointer", label: action.label || "" };
    default:
      return { tool: "pointer", label: "" };
  }
}

interface RoughShapePath {
  d: string;
  stroke?: string;
  strokeWidth?: number;
  fill?: string;
}

const roughItemCache = new Map<string, RoughShapePath[]>();

function buildItemRoughPaths(
  item: BoardItem,
  allItems: BoardItem[],
  isDark: boolean
): RoughShapePath[] {
  const { action, bounds, seq } = item;
  const seed = seq * 97 + 13;
  const arrowEp = action.op === "arrow" ? resolveArrowEndpoints(action, allItems) : null;
  const cacheKey = `${item.id}|${seq}|${isDark ? 1 : 0}|${bounds.x},${bounds.y},${bounds.w},${bounds.h}|${arrowEp ? `${arrowEp.x1},${arrowEp.y1},${arrowEp.x2},${arrowEp.y2}|` : ""}${JSON.stringify(action)}`;
  const cached = roughItemCache.get(cacheKey);
  if (cached) return cached;

  const store = (paths: RoughShapePath[]) => {
    if (roughItemCache.size > 400) roughItemCache.clear();
    roughItemCache.set(cacheKey, paths);
    return paths;
  };

  if (action.op === "shape") {
    const stroke = resolveInkColor(action.color, isDark, "indigo");
    const fill = resolveFillColor(action.fill, isDark);
    const opts = {
      seed,
      stroke,
      strokeWidth: 2.2,
      roughness: 1.25,
      bowing: 1.1,
      fill: fill === "none" ? undefined : fill,
      fillStyle: "hachure" as const,
      hachureGap: 10,
      fillWeight: 0.9,
    };
    const { x, y, w, h } = bounds;
    let drawable;
    if (action.kind === "circle") {
      const d = Math.min(w, h);
      drawable = roughGen.circle(x + w / 2, y + h / 2, d, opts);
    } else if (action.kind === "ellipse") {
      drawable = roughGen.ellipse(x + w / 2, y + h / 2, w, h, opts);
    } else if (action.kind === "diamond") {
      drawable = roughGen.polygon(
        [
          [x + w / 2, y],
          [x + w, y + h / 2],
          [x + w / 2, y + h],
          [x, y + h / 2],
        ],
        opts
      );
    } else if (action.kind === "triangle") {
      drawable = roughGen.polygon(
        [
          [x + w / 2, y],
          [x + w, y + h],
          [x, y + h],
        ],
        opts
      );
    } else {
      drawable = roughGen.rectangle(x, y, w, h, opts);
    }
    return store(roughGen.toPaths(drawable));
  }

  if (action.op === "arrow") {
    const stroke = resolveInkColor(action.color, isDark, "slate");
    const ep = arrowEp ?? resolveArrowEndpoints(action, allItems);
    const dx = ep.x2 - ep.x1;
    const dy = ep.y2 - ep.y1;
    const dist = Math.hypot(dx, dy) || 1;
    const curve = action.curve ?? 0;
    const mx = (ep.x1 + ep.x2) / 2 + (-dy / dist) * curve;
    const my = (ep.y1 + ep.y2) / 2 + (dx / dist) * curve;

    const opts = {
      seed,
      stroke,
      strokeWidth: 2.3,
      roughness: 1.0,
      strokeLineDash: action.dashed ? [8, 6] : undefined,
    };

    const shaft =
      Math.abs(curve) > 2
        ? roughGen.curve(
            [
              [ep.x1, ep.y1],
              [mx, my],
              [ep.x2, ep.y2],
            ],
            opts
          )
        : roughGen.line(ep.x1, ep.y1, ep.x2, ep.y2, opts);

    // Arrowhead angle matches end tangent.
    const tx = Math.abs(curve) > 2 ? ep.x2 - mx : dx;
    const ty = Math.abs(curve) > 2 ? ep.y2 - my : dy;
    const angle = Math.atan2(ty, tx);
    const headLen = 13;
    const p1x = ep.x2 - headLen * Math.cos(angle - Math.PI / 6);
    const p1y = ep.y2 - headLen * Math.sin(angle - Math.PI / 6);
    const p2x = ep.x2 - headLen * Math.cos(angle + Math.PI / 6);
    const p2y = ep.y2 - headLen * Math.sin(angle + Math.PI / 6);
    const head = roughGen.linearPath(
      [
        [p1x, p1y],
        [ep.x2, ep.y2],
        [p2x, p2y],
      ],
      { seed: seed + 1, stroke, strokeWidth: 2.4, roughness: 0.6 }
    );
    return store([...roughGen.toPaths(shaft), ...roughGen.toPaths(head)]);
  }

  if (action.op === "highlight") {
    const stroke = resolveInkColor(action.color, isDark, action.style === "highlighter" ? "amber" : "red");
    const { x, y, w, h } = bounds;
    const style = action.style || "circle";
    if (style === "underline") {
      return store(
        roughGen.toPaths(
          roughGen.line(x + 4, y + h - 4, x + w - 4, y + h - 6, {
            seed,
            stroke,
            strokeWidth: 4,
            roughness: 1.5,
          })
        )
      );
    }
    if (style === "box") {
      return store(
        roughGen.toPaths(
          roughGen.rectangle(x, y, w, h, {
            seed,
            stroke,
            strokeWidth: 3,
            roughness: 1.3,
          })
        )
      );
    }
    if (style === "bracket") {
      return store(
        roughGen.toPaths(
          roughGen.linearPath(
            [
              [x + 12, y],
              [x, y],
              [x, y + h],
              [x + 12, y + h],
            ],
            { seed, stroke, strokeWidth: 3.2, roughness: 0.9 }
          )
        )
      );
    }
    if (style === "highlighter") {
      return store([
        {
          d: `M ${x + 4} ${y + h * 0.52} L ${x + w - 4} ${y + h * 0.48}`,
          stroke: `${stroke}55`,
          strokeWidth: Math.max(22, h * 0.72),
          fill: "none",
        },
      ]);
    }
    return store(
      roughGen.toPaths(
        roughGen.ellipse(x + w / 2, y + h / 2, w + 10, h + 8, {
          seed,
          stroke,
          strokeWidth: 3,
          roughness: 1.8,
          bowing: 1.6,
        })
      )
    );
  }

  return [];
}

function buildAxesData(item: BoardItem, isDark: boolean) {
  if (item.action.op !== "axes") return null;
  const a = item.action;
  const { x, y, w, h } = item.bounds;
  const padL = 44;
  const padR = 24;
  const padT = a.title ? 40 : 22;
  const padB = 34;
  const pw = Math.max(80, w - padL - padR);
  const ph = Math.max(80, h - padT - padB);

  const xMin = a.xMin ?? -5;
  const xMax = a.xMax ?? 5;
  const yMin = a.yMin ?? -5;
  const yMax = a.yMax ?? 5;
  const safeXSpan = xMax > xMin ? xMax - xMin : 10;
  const safeYSpan = yMax > yMin ? yMax - yMin : 10;

  const mapX = (vx: number) => x + padL + ((vx - xMin) / safeXSpan) * pw;
  const mapY = (vy: number) => y + padT + ph - ((vy - yMin) / safeYSpan) * ph;

  const originX = Math.max(x + padL, Math.min(x + padL + pw, mapX(0)));
  const originY = Math.max(y + padT, Math.min(y + padT + ph, mapY(0)));

  const niceTicks = (lo: number, hi: number): number[] => {
    const span = hi - lo;
    const rawStep = span / 6;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(rawStep, 1e-6))));
    const norm = rawStep / mag;
    const step = norm < 1.5 ? mag : norm < 3.5 ? 2 * mag : norm < 7.5 ? 5 * mag : 10 * mag;
    const first = Math.ceil(lo / step) * step;
    const ticks: number[] = [];
    for (let v = first; v <= hi + 1e-9 && ticks.length < 16; v += step) {
      ticks.push(Math.round(v * 1000) / 1000);
    }
    return ticks;
  };

  const xTicks = niceTicks(xMin, xMax);
  const yTicks = niceTicks(yMin, yMax);

  const plotPaths: Array<{ d: string; color: string; label?: string; dashed?: boolean }> = [];
  for (let idx = 0; idx < (a.plots ?? []).length; idx++) {
    const plot = a.plots![idx];
    const fn = compileMathExpr(plot.expr);
    if (!fn) continue;
    const color = resolveInkColor(
      plot.color,
      isDark,
      idx === 0 ? "indigo" : idx === 1 ? "red" : "green"
    );
    const samples = 140;
    let d = "";
    let penDown = false;
    let lastVy: number | null = null;
    for (let i = 0; i <= samples; i++) {
      const vx = xMin + (i / samples) * safeXSpan;
      const vy = fn(vx);
      if (vy === null || !Number.isFinite(vy) || vy < yMin - safeYSpan * 1.5 || vy > yMax + safeYSpan * 1.5) {
        penDown = false;
        lastVy = null;
        continue;
      }
      if (lastVy !== null && Math.abs(vy - lastVy) > safeYSpan * 1.2) {
        penDown = false;
      }
      const sx = mapX(vx);
      const sy = Math.max(y + padT - 4, Math.min(y + padT + ph + 4, mapY(vy)));
      d += `${penDown ? "L" : "M"}${sx.toFixed(1)},${sy.toFixed(1)} `;
      penDown = true;
      lastVy = vy;
    }
    if (d.trim()) plotPaths.push({ d: d.trim(), color, label: plot.label, dashed: plot.dashed });
  }

  let shadePath: { d: string; color: string } | null = null;
  if (a.shade) {
    const fn = compileMathExpr(a.shade.expr);
    if (fn) {
      const lo = Math.max(xMin, Math.min(a.shade.xFrom, a.shade.xTo));
      const hi = Math.min(xMax, Math.max(a.shade.xFrom, a.shade.xTo));
      const baseY = Math.max(y + padT, Math.min(y + padT + ph, mapY(0)));
      const pts: Array<{ sx: number; sy: number }> = [];
      for (let i = 0; i <= 60; i++) {
        const vx = lo + (i / 60) * (hi - lo);
        const vy = fn(vx);
        if (vy === null || !Number.isFinite(vy)) continue;
        pts.push({
          sx: mapX(vx),
          sy: Math.max(y + padT, Math.min(y + padT + ph, mapY(vy))),
        });
      }
      if (pts.length >= 2) {
        const top = pts
          .map((p, i) => `${i === 0 ? "M" : "L"}${p.sx.toFixed(1)},${p.sy.toFixed(1)}`)
          .join(" ");
        const d = `${top} L${pts[pts.length - 1].sx.toFixed(1)},${baseY.toFixed(1)} L${pts[0].sx.toFixed(1)},${baseY.toFixed(1)} Z`;
        shadePath = { d, color: resolveInkColor(a.shade.color, isDark, "indigo") };
      }
    }
  }

  return {
    x,
    y,
    w,
    h,
    padL,
    padR,
    padT,
    padB,
    pw,
    ph,
    xMin,
    xMax,
    yMin,
    yMax,
    originX,
    originY,
    xTicks,
    yTicks,
    mapX,
    mapY,
    plotPaths,
    shadePath,
  };
}

/**
 * Pure non-tainted Canvas 2D renderer used for vision snapshots & PNG downloads
 * (avoids `<foreignObject>` SecurityError tainted-canvas issues across browsers).
 */
function renderPageToCanvas(
  page: BoardPage,
  width = BOARD_WIDTH,
  height = BOARD_HEIGHT,
  cropToLatest = true
): string | null {
  const maxItemBottom = page.items.reduce(
    (max, it) => Math.max(max, it.bounds.y + it.bounds.h),
    0
  );
  const fullHeight = cropToLatest
    ? height
    : Math.min(4000, Math.max(height, Math.ceil(maxItemBottom + 80)));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = fullHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // For tall multi-topic boards, focus vision snapshots on the latest active region so OCR stays sharp & tiny.
  const windowTop =
    cropToLatest && maxItemBottom > height - 20
      ? Math.max(0, maxItemBottom - height + 48)
      : 0;

  const isDark = page.background === "chalkboard";
  ctx.fillStyle = isDark ? "#0f172a" : "#ffffff";
  ctx.fillRect(0, 0, width, fullHeight);

  if (page.background === "dots") {
    ctx.fillStyle = "#cbd5e1";
    for (let gx = 24; gx < width; gx += 24) {
      for (let gy = 24; gy < fullHeight; gy += 24) {
        ctx.fillRect(gx, gy, 2, 2);
      }
    }
  } else if (page.background === "grid") {
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    for (let gx = 0; gx < width; gx += 28) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, fullHeight);
      ctx.stroke();
    }
    for (let gy = 0; gy < fullHeight; gy += 28) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }
  } else if (page.background === "lined") {
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    for (let gy = 32; gy < fullHeight; gy += 32) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }
  }

  ctx.save();
  ctx.translate(0, -windowTop);

  for (const item of page.items) {
    const { action, bounds } = item;
    if (action.op === "shape" || action.op === "arrow" || action.op === "highlight") {
      const paths = buildItemRoughPaths(item, page.items, isDark);
      for (const p of paths) {
        const path2d = new Path2D(p.d);
        if (p.fill && p.fill !== "none") {
          ctx.fillStyle = p.fill;
          ctx.fill(path2d);
        }
        if (p.stroke && p.stroke !== "none") {
          ctx.strokeStyle = p.stroke;
          ctx.lineWidth = p.strokeWidth ?? 2;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.stroke(path2d);
        }
      }
      if (action.op === "shape" && action.label) {
        ctx.fillStyle = resolveInkColor(action.color, isDark, "ink");
        ctx.font = "600 17px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const lines = action.label.split("\n");
        const lineH = 21;
        const startY = bounds.y + bounds.h / 2 - ((lines.length - 1) * lineH) / 2;
        lines.forEach((ln, idx) => {
          ctx.fillText(ln, bounds.x + bounds.w / 2, startY + idx * lineH, bounds.w - 16);
        });
      }
    } else if (action.op === "freehand") {
      const stroke = getStroke(action.points, {
        size: action.width ?? (action.tool === "highlighter" ? 18 : 4),
        thinning: action.tool === "highlighter" ? 0 : 0.45,
        smoothing: 0.5,
        streamline: 0.5,
      });
      const d = getSvgPathFromStroke(stroke);
      if (d) {
        ctx.fillStyle =
          action.tool === "highlighter"
            ? `${resolveInkColor(action.color, isDark, "amber")}55`
            : resolveInkColor(action.color, isDark, "ink");
        ctx.fill(new Path2D(d));
      }
    } else if (action.op === "title" || action.op === "text") {
      const fs = action.op === "title" ? action.size ?? 30 : action.size ?? 20;
      ctx.fillStyle = resolveInkColor(action.color, isDark, "ink");
      ctx.font = `${action.op === "title" ? "700" : "500"} ${fs}px system-ui, sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      action.text.split("\n").forEach((line, idx) => {
        ctx.fillText(line, bounds.x + 8, bounds.y + 8 + idx * fs * 1.4, bounds.w);
      });
    } else if (action.op === "math") {
      ctx.fillStyle = resolveInkColor(action.color, isDark, "ink");
      ctx.font = "600 22px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(action.latex, bounds.x + 12, bounds.y + bounds.h / 2, bounds.w - 16);
    } else if (action.op === "equation_steps") {
      ctx.fillStyle = resolveInkColor(action.color, isDark, "ink");
      ctx.font = "600 18px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      const yOff = action.title ? 34 : 8;
      action.steps.forEach((st, idx) => {
        ctx.fillText(st, bounds.x + 12, bounds.y + yOff + idx * 42, bounds.w - 20);
      });
    } else if (action.op === "axes") {
      const data = buildAxesData(item, isDark);
      if (!data) continue;
      ctx.strokeStyle = isDark ? "#94a3b8" : "#475569";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(data.x + data.padL, data.originY);
      ctx.lineTo(data.x + data.padL + data.pw, data.originY);
      ctx.moveTo(data.originX, data.y + data.padT);
      ctx.lineTo(data.originX, data.y + data.padT + data.ph);
      ctx.stroke();
      for (const p of data.plotPaths) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.6;
        ctx.stroke(new Path2D(p.d));
      }
    } else if (action.op === "table") {
      const cols = action.headers.length;
      const colW = bounds.w / Math.max(1, cols);
      const y0 = bounds.y + (action.title ? 32 : 0);
      ctx.strokeStyle = isDark ? "#475569" : "#94a3b8";
      ctx.lineWidth = 1.2;
      ctx.font = "600 14px system-ui, sans-serif";
      ctx.fillStyle = resolveInkColor(action.color, isDark, "ink");
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const rowsAll = [action.headers, ...action.rows];
      rowsAll.forEach((row, ri) => {
        row.forEach((cell, ci) => {
          const rx = bounds.x + ci * colW;
          const ry = y0 + ri * 40;
          ctx.strokeRect(rx, ry, colW, 40);
          ctx.fillText(String(cell), rx + 8, ry + 20, colW - 14);
        });
      });
    }
  }

  ctx.restore();
  return canvas.toDataURL("image/jpeg", 0.8);
}

export default function TeachBoard({
  envelopes,
  hydratedCount = 0,
  stageRef,
  onUserAction,
  onUserBoardEdit,
  sketchSyncStatus = "idle",
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  onCursorTip,
  onBoardStateChange,
  onCheckWork,
  onRegisterExporter,
}: TeachBoardProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [tool, setTool] = useState<StudentTool>("select");
  const [shapeKind, setShapeKind] = useState<ShapeKind>("rect");
  const [shapeMenuOpen, setShapeMenuOpen] = useState(false);
  const [inkColor, setInkColor] = useState<string>("indigo");
  const [penSize, setPenSize] = useState<number>(4);
  const [followAi, setFollowAi] = useState(true);
  const [manualPageIdx, setManualPageIdx] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [editExtra, setEditExtra] = useState<{
    title?: string;
    headers?: string[];
    rows?: string[][];
    min?: string;
    max?: string;
  }>({});
  const [dragState, setDragState] = useState<{
    id: string;
    dx: number;
    dy: number;
  } | null>(null);
  const [resizeState, setResizeState] = useState<{
    id: string;
    dw: number;
    dh: number;
  } | null>(null);
  const [shapeDraft, setShapeDraft] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    fromId?: string;
  } | null>(null);
  const clipboardItemRef = useRef<{ item: BoardItem; copyText: string } | null>(null);
  const dragStartItemRef = useRef<{
    item: BoardItem;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const resizeStartRef = useRef<{
    item: BoardItem;
    startX: number;
    startY: number;
  } | null>(null);
  const shapeStartRef = useRef<{ x1: number; y1: number; fromId?: string } | null>(null);
  const lastClickRef = useRef<{ id: string; at: number } | null>(null);
  const textDraftCommittedRef = useRef(false);
  const textBlurGuardRef = useRef(false);
  const editBlurGuardRef = useRef(false);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const editAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const blurGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Camera state (pan in screen px + zoom scale)
  const [camera, setCamera] = useState({ x: 0, y: 0, scale: 1 });
  const cameraRef = useRef(camera);
  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);

  // Replay & zero-flash live sequential drawing state:
  // `revealedCount` holds back future queued AI actions so nothing flashes fully before the cursor draws it.
  const [isReplaying, setIsReplaying] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayCount, setReplayCount] = useState(envelopes.length);
  const [revealedCount, setRevealedCount] = useState(
    hydratedCount > 0 ? Math.min(hydratedCount, envelopes.length) : envelopes.length
  );
  const [replaySpeed, setReplaySpeed] = useState<number>(1);
  const [animState, setAnimState] = useState<{ index: number; progress: number } | null>(null);

  // Refs for smooth 60fps animation without re-entrancy glitches
  const playedUpToRef = useRef<number>(
    hydratedCount > 0 ? Math.min(hydratedCount, envelopes.length) : envelopes.length
  );
  const lastAppliedHydratedRef = useRef<number>(hydratedCount);
  const animRafRef = useRef<number | null>(null);
  const envelopesRef = useRef<BoardActionEnvelope[]>(envelopes);
  const prevLenRef = useRef<number>(envelopes.length);
  const lastCursorBoardPtRef = useRef<{ x: number; y: number } | null>(null);
  const userEditTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCursorTipRef = useRef(onCursorTip);
  const onBoardStateChangeRef = useRef(onBoardStateChange);
  const onUserBoardEditRef = useRef(onUserBoardEdit);
  const followAiRef = useRef(followAi);
  const speedRef = useRef(replaySpeed);

  useEffect(() => {
    envelopesRef.current = envelopes;
  }, [envelopes]);

  useEffect(() => {
    onCursorTipRef.current = onCursorTip;
  }, [onCursorTip]);
  useEffect(() => {
    onBoardStateChangeRef.current = onBoardStateChange;
  }, [onBoardStateChange]);
  useEffect(() => {
    onUserBoardEditRef.current = onUserBoardEdit;
  }, [onUserBoardEdit]);
  useEffect(() => {
    followAiRef.current = followAi;
  }, [followAi]);
  useEffect(() => {
    speedRef.current = replaySpeed;
  }, [replaySpeed]);

  // When a saved session hydrates from Postgres, reveal existing actions instantly (zero replay lag).
  useEffect(() => {
    if (hydratedCount > lastAppliedHydratedRef.current) {
      lastAppliedHydratedRef.current = hydratedCount;
      const target = Math.min(hydratedCount, envelopes.length);
      playedUpToRef.current = target;
      const t = requestAnimationFrame(() => {
        setRevealedCount(target);
        setReplayCount(target);
      });
      return () => cancelAnimationFrame(t);
    }
  }, [hydratedCount, envelopes.length]);

  // Active student drawing stroke
  const [draftPoints, setDraftPoints] = useState<Array<[number, number, number]>>([]);
  const panStartRef = useRef<{ x: number; y: number; camX: number; camY: number } | null>(null);
  const drawingRef = useRef(false);
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);
  const [chaptersOpen, setChaptersOpen] = useState(false);

  // Fit initial 1200x760 board cleanly inside container on mount.
  const fitCameraToBoard = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const scale = Math.min(1.05, Math.max(0.45, Math.min((rect.width - 36) / BOARD_WIDTH, (rect.height - 36) / BOARD_HEIGHT)));
    const x = (rect.width - BOARD_WIDTH * scale) / 2;
    const y = (rect.height - BOARD_HEIGHT * scale) / 2;
    setCamera({ x, y, scale: Number(scale.toFixed(3)) });
  }, []);

  useEffect(() => {
    const t = requestAnimationFrame(fitCameraToBoard);
    const vp = viewportRef.current;
    if (!vp || typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(t);
    let initialized = false;
    const ro = new ResizeObserver(() => {
      if (!initialized) {
        initialized = true;
        fitCameraToBoard();
      }
    });
    ro.observe(vp);
    return () => {
      cancelAnimationFrame(t);
      ro.disconnect();
    };
  }, [fitCameraToBoard]);

  // Convert logical board coordinates to stageRef-local pixels for AgentCursorOverlay.
  const boardToStagePixels = useCallback(
    (bx: number, by: number): { x: number; y: number } | null => {
      const vp = viewportRef.current;
      const stage = stageRef.current;
      if (!vp || !stage) return null;
      const vpRect = vp.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      const cam = cameraRef.current;
      return {
        x: vpRect.left - stageRect.left + cam.x + bx * cam.scale,
        y: vpRect.top - stageRect.top + cam.y + by * cam.scale,
      };
    },
    [stageRef]
  );

  // Convert pointer screen coords to logical board coordinates.
  const clientToBoard = useCallback((clientX: number, clientY: number): { x: number; y: number } => {
    const vp = viewportRef.current;
    if (!vp) return { x: 0, y: 0 };
    const rect = vp.getBoundingClientRect();
    const cam = cameraRef.current;
    return {
      x: (clientX - rect.left - cam.x) / cam.scale,
      y: (clientY - rect.top - cam.y) / cam.scale,
    };
  }, []);

  // Compute the current rendered TeachBoardState:
  // - Live mode slices strictly to `revealedCount` so queued AI actions NEVER flash fully before the cursor writes them.
  const activeCount = isReplaying ? replayCount : Math.min(envelopes.length, revealedCount);
  const boardState: TeachBoardState = useMemo(() => {
    const base = replayBoardActions(envelopes, activeCount, "plain");
    if (manualPageIdx !== null && manualPageIdx >= 0 && manualPageIdx < base.pages.length) {
      return { ...base, activePageIndex: manualPageIdx };
    }
    return base;
  }, [envelopes, activeCount, manualPageIdx]);

  const currentPage = boardState.pages[boardState.activePageIndex] ?? boardState.pages[0];
  const isDark = currentPage?.background === "chalkboard";
  const currentItems = useMemo(() => currentPage?.items ?? [], [currentPage?.items]);
  const selectedItem = useMemo(
    () => (selectedId ? currentItems.find((it) => it.id === selectedId) ?? null : null),
    [selectedId, currentItems]
  );
  const editingItem = useMemo(
    () => (editingItemId ? currentItems.find((it) => it.id === editingItemId) ?? null : null),
    [editingItemId, currentItems]
  );

  // Display transform helper during smooth drag/resize preview (zero commit lag).
  const getPreviewItemBounds = useCallback(
    (item: BoardItem) => {
      if (dragState && dragState.id === item.id) {
        return {
          ...item.bounds,
          x: item.bounds.x + dragState.dx,
          y: item.bounds.y + dragState.dy,
        };
      }
      if (resizeState && resizeState.id === item.id) {
        return {
          ...item.bounds,
          w: Math.max(48, item.bounds.w + resizeState.dw),
          h: Math.max(36, item.bounds.h + resizeState.dh),
        };
      }
      return item.bounds;
    },
    [dragState, resizeState]
  );

  const hitTestBoardItem = useCallback(
    (bx: number, by: number): BoardItem | null => {
      const pad = 10;
      for (let i = currentItems.length - 1; i >= 0; i--) {
        const it = currentItems[i];
        const b = it.bounds;
        if (bx >= b.x - pad && bx <= b.x + b.w + pad && by >= b.y - pad && by <= b.y + b.h + pad) {
          return it;
        }
      }
      return null;
    },
    [currentItems]
  );

  const startEditingItem = useCallback((item: BoardItem) => {
    setSelectedId(item.id);
    setEditingItemId(item.id);
    editBlurGuardRef.current = true;
    if (editGuardTimerRef.current) clearTimeout(editGuardTimerRef.current);
    editGuardTimerRef.current = setTimeout(() => {
      editBlurGuardRef.current = false;
    }, 260);
    setEditExtra({});
    const a = item.action;
    if (a.op === "title" || a.op === "text") {
      setEditValue(a.text);
    } else if (a.op === "shape" || a.op === "arrow" || a.op === "highlight") {
      setEditValue(a.label || "");
    } else if (a.op === "math") {
      setEditValue(a.latex);
    } else if (a.op === "equation_steps") {
      setEditValue(a.steps.join("\n"));
      setEditExtra({ title: a.title || "" });
    } else if (a.op === "table") {
      setEditValue("");
      setEditExtra({
        title: a.title || "",
        headers: a.headers.slice(),
        rows: a.rows.map((r) => r.slice()),
      });
    } else if (a.op === "axes") {
      setEditValue((a.plots ?? []).map((p) => p.expr).join(", "));
      setEditExtra({ title: a.title || "" });
    } else if (a.op === "number_line") {
      setEditValue(a.title || "");
      setEditExtra({ min: String(a.min ?? -5), max: String(a.max ?? 5) });
    } else {
      setEditingItemId(null);
    }
  }, []);

  const commitItemEdit = useCallback(() => {
    if (!editingItem) {
      setEditingItemId(null);
      return;
    }
    const a = editingItem.action;
    if (a.op === "title") {
      const next = editValue.trim();
      if (next && next !== a.text) {
        onUserAction({ ...a, id: editingItem.id, text: next.slice(0, 200) });
      }
    } else if (a.op === "text") {
      const next = editValue.trim();
      if (next && next !== a.text) {
        onUserAction({ ...a, id: editingItem.id, text: next.slice(0, 1200) });
      }
    } else if (a.op === "shape") {
      const next = editValue.slice(0, 180);
      if (next !== (a.label || "")) {
        onUserAction({ ...a, id: editingItem.id, label: next || undefined });
      }
    } else if (a.op === "arrow") {
      const next = editValue.trim().slice(0, 80);
      if (next !== (a.label || "")) {
        onUserAction({ ...a, id: editingItem.id, label: next || undefined });
      }
    } else if (a.op === "highlight") {
      const next = editValue.trim().slice(0, 120);
      if (next !== (a.label || "")) {
        onUserAction({ ...a, id: editingItem.id, label: next || undefined });
      }
    } else if (a.op === "math") {
      const next = editValue.trim();
      if (next && next !== a.latex) {
        onUserAction({ ...a, id: editingItem.id, latex: next.slice(0, 500) });
      }
    } else if (a.op === "equation_steps") {
      const steps = editValue
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10);
      if (steps.length > 0) {
        onUserAction({
          ...a,
          id: editingItem.id,
          title: editExtra.title?.trim() || undefined,
          steps,
        });
      }
    } else if (a.op === "table") {
      const headers = (editExtra.headers ?? a.headers).map((h) => h.slice(0, 60));
      const rows = (editExtra.rows ?? a.rows).map((r) => r.map((c) => c.slice(0, 80)));
      onUserAction({
        ...a,
        id: editingItem.id,
        title: editExtra.title?.trim() || undefined,
        headers,
        rows,
      });
    } else if (a.op === "axes") {
      const plots = editValue
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 6)
        .map((expr, i) => ({
          expr: expr.slice(0, 120),
          color: a.plots?.[i]?.color ?? (i === 0 ? "indigo" : i === 1 ? "red" : "green"),
        }));
      onUserAction({
        ...a,
        id: editingItem.id,
        title: editExtra.title?.trim() || undefined,
        plots,
      });
    } else if (a.op === "number_line") {
      const lo = Number(editExtra.min);
      const hi = Number(editExtra.max);
      onUserAction({
        ...a,
        id: editingItem.id,
        title: editValue.trim().slice(0, 100) || undefined,
        min: Number.isFinite(lo) ? lo : a.min,
        max: Number.isFinite(hi) && (!Number.isFinite(lo) || hi > lo) ? hi : a.max,
      });
    }
    setEditingItemId(null);
  }, [editingItem, editValue, editExtra, onUserAction]);

  const copySelectedItem = useCallback(async (item: BoardItem) => {
    const copyText = getItemCopyText(item);
    clipboardItemRef.current = { item, copyText };
    if (copyText) {
      try {
        await navigator.clipboard.writeText(copyText);
      } catch {
        // Ignore clipboard permission errors; internal paste still works.
      }
    }
    setCopiedId(item.id);
    setTimeout(() => setCopiedId((curr) => (curr === item.id ? null : curr)), 1400);
  }, []);

  const duplicateItem = useCallback(
    (item: BoardItem) => {
      const newId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      onUserAction(cloneBoardAction(item, newId, 28, 28, currentItems));
      setSelectedId(newId);
    },
    [onUserAction, currentItems]
  );

  const recolorItem = useCallback(
    (item: BoardItem, colorKey: string) => {
      if (
        item.action.op === "axes" ||
        item.action.op === "number_line"
      ) {
        return;
      }
      onUserAction({ ...item.action, id: item.id, color: colorKey });
    },
    [onUserAction]
  );

  // Precompute expensive Rough.js shapes, axes curves, and freehand polygons ONCE per page edit
  // so 60fps cursor animation & student mouse-move strokes NEVER recompute finished shapes!
  const roughPathsById = useMemo(() => {
    const map = new Map<string, RoughShapePath[]>();
    const items = currentPage?.items ?? [];
    for (const item of items) {
      if (item.action.op === "shape" || item.action.op === "arrow" || item.action.op === "highlight") {
        map.set(item.id, buildItemRoughPaths(item, items, isDark));
      }
    }
    return map;
  }, [currentPage?.items, isDark]);

  const axesDataById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildAxesData>>();
    for (const item of currentPage?.items ?? []) {
      if (item.action.op === "axes") {
        map.set(item.id, buildAxesData(item, isDark));
      }
    }
    return map;
  }, [currentPage?.items, isDark]);

  const freehandPathById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of currentPage?.items ?? []) {
      if (item.action.op === "freehand") {
        const stroke = getStroke(item.action.points, {
          size: item.action.width ?? (item.action.tool === "highlighter" ? 18 : 4),
          thinning: item.action.tool === "highlighter" ? 0 : 0.45,
          smoothing: 0.5,
          streamline: 0.5,
        });
        map.set(item.id, getSvgPathFromStroke(stroke));
      }
    }
    return map;
  }, [currentPage?.items]);

  // Detect nested container shapes (e.g. Margin > Border > Padding > Content in CSS Box Model)
  // so outer container labels automatically pin to their top inner edge instead of overlapping center text.
  const containerShapeIds = useMemo(() => {
    const set = new Set<string>();
    const shapes = (currentPage?.items ?? []).filter((it) => it.action.op === "shape");
    for (const outer of shapes) {
      const ob = outer.bounds;
      for (const inner of shapes) {
        if (outer.id === inner.id) continue;
        const ib = inner.bounds;
        if (
          ib.x >= ob.x + 8 &&
          ib.y >= ob.y + 8 &&
          ib.x + ib.w <= ob.x + ob.w - 8 &&
          ib.y + ib.h <= ob.y + ob.h - 8 &&
          ib.w * ib.h < ob.w * ob.h * 0.92
        ) {
          set.add(outer.id);
          break;
        }
      }
    }
    return set;
  }, [currentPage?.items]);

  // Compute full-board extent so stepping back/forward during replay NEVER resizes the
  // `<svg>` width/height/viewBox or forces the GPU compositor layer to re-rasterize (flicker!).
  const fullBoardState = useMemo(
    () => replayBoardActions(envelopes, envelopes.length, "plain"),
    [envelopes]
  );
  const canvasSize = useMemo(() => {
    let maxRight = BOARD_WIDTH;
    let maxBottom = BOARD_HEIGHT;
    const targetPage =
      fullBoardState.pages[Math.min(boardState.activePageIndex, fullBoardState.pages.length - 1)] ??
      currentPage;
    for (const it of targetPage?.items ?? []) {
      maxRight = Math.max(maxRight, it.bounds.x + it.bounds.w + 140);
      maxBottom = Math.max(maxBottom, it.bounds.y + it.bounds.h + 220);
    }
    return { width: Math.ceil(maxRight), height: Math.ceil(maxBottom) };
  }, [fullBoardState, boardState.activePageIndex, currentPage]);

  // Keep parent synced with concise board summary whenever committed state changes.
  useEffect(() => {
    const summary = summarizeBoardForAgent(boardState);
    onBoardStateChangeRef.current?.(summary, currentPage?.items.length ?? 0);
  }, [boardState, currentPage?.items.length]);

  // Register non-tainted multi-page + thumbnail exporter for inspect_whiteboard, PDF export & dashboard cards.
  useEffect(() => {
    const exporter = async (): Promise<TeachBoardExport | null> => {
      if (!currentPage) return null;
      const dataUrl = renderPageToCanvas(currentPage);
      if (!dataUrl) return null;

      // Multi-page full sheets for PDF export
      const pages: Array<{ title: string; dataUrl: string }> = [];
      for (const pg of fullBoardState.pages) {
        if (pg.items.length === 0) continue;
        const pageUrl = renderPageToCanvas(pg, BOARD_WIDTH, BOARD_HEIGHT, false);
        if (pageUrl) pages.push({ title: pg.title, dataUrl: pageUrl });
      }

      // Lightweight compressed JPEG thumbnail for /dashboard cards
      let thumbnailDataUrl: string | undefined;
      try {
        const srcImg = new Image();
        const loaded = await new Promise<boolean>((resolve) => {
          srcImg.onload = () => resolve(true);
          srcImg.onerror = () => resolve(false);
          srcImg.src = dataUrl;
        });
        if (loaded) {
          const thumbW = 320;
          const thumbH = Math.round((thumbW / BOARD_WIDTH) * BOARD_HEIGHT);
          const tc = document.createElement("canvas");
          tc.width = thumbW;
          tc.height = thumbH;
          const tctx = tc.getContext("2d");
          if (tctx) {
            tctx.fillStyle = currentPage.background === "chalkboard" ? "#0f172a" : "#ffffff";
            tctx.fillRect(0, 0, thumbW, thumbH);
            tctx.drawImage(srcImg, 0, 0, thumbW, thumbH);
            const url = tc.toDataURL("image/jpeg", 0.62);
            if (url.length <= 75_000) thumbnailDataUrl = url;
          }
        }
      } catch {
        // ignore thumbnail errors
      }

      return {
        dataUrl,
        itemCount: currentPage.items.length,
        summary: summarizeBoardForAgent(boardState),
        pages: pages.length > 0 ? pages : undefined,
        thumbnailDataUrl,
      };
    };
    onRegisterExporter?.(exporter);
    return () => onRegisterExporter?.(null);
  }, [currentPage, boardState, fullBoardState.pages, onRegisterExporter]);

  // Cancel any active RAF animation & timers on unmount.
  useEffect(() => {
    return () => {
      if (animRafRef.current !== null) cancelAnimationFrame(animRafRef.current);
      if (userEditTimerRef.current) clearTimeout(userEditTimerRef.current);
      if (blurGuardTimerRef.current) clearTimeout(blurGuardTimerRef.current);
      if (editGuardTimerRef.current) clearTimeout(editGuardTimerRef.current);
    };
  }, []);

  // Explicitly focus newly mounted text draft / inline editor after React commits DOM.
  useEffect(() => {
    if (!textDraft) return;
    const raf = requestAnimationFrame(() => textAreaRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [textDraft?.x, textDraft?.y]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!editingItemId) return;
    const raf = requestAnimationFrame(() => editAreaRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [editingItemId]);

  // Debounced two-way context sync: whenever the student draws/types/erases on the board,
  // export a clean JPEG snapshot so Gemini reads the exact handwritten text, math, numbers, or diagrams.
  const scheduleUserBoardSnapshot = useCallback((nextEnvelopes: BoardActionEnvelope[]) => {
    if (!onUserBoardEditRef.current) return;
    if (userEditTimerRef.current) clearTimeout(userEditTimerRef.current);
    userEditTimerRef.current = setTimeout(() => {
      const nextState = replayBoardActions(nextEnvelopes, nextEnvelopes.length, "plain");
      const page = nextState.pages[nextState.activePageIndex];
      if (!page) return;
      const summary = summarizeBoardForAgent(nextState);
      const dataUrl = renderPageToCanvas(page) ?? "";
      onUserBoardEditRef.current?.(dataUrl, summary, page.items.length);
    }, 750);
  }, []);

  // Trigger snapshot automatically when a user action lands (handles draw, text, erase, clear).
  const lastUserEnvIdRef = useRef<string | null>(null);
  useEffect(() => {
    const last = envelopes[envelopes.length - 1];
    if (!last || last.author !== "user" || last.id === lastUserEnvIdRef.current) return;
    lastUserEnvIdRef.current = last.id;
    if (last.action.op === "set_background") return;
    scheduleUserBoardSnapshot(envelopes);
  }, [envelopes, scheduleUserBoardSnapshot]);

  // Gently pan camera to bring newly-drawn item into view when Follow AI is enabled.
  const panToBoundsIfNeeded = useCallback((bounds: { x: number; y: number; w: number; h: number }) => {
    if (!followAiRef.current) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const cam = cameraRef.current;
    const left = cam.x + bounds.x * cam.scale;
    const right = cam.x + (bounds.x + bounds.w) * cam.scale;
    const top = cam.y + bounds.y * cam.scale;
    const bottom = cam.y + (bounds.y + bounds.h) * cam.scale;
    const pad = 42;
    if (left >= pad && right <= rect.width - pad && top >= pad && bottom <= rect.height - pad) {
      return;
    }
    const cx = bounds.x + bounds.w / 2;
    const cy = bounds.y + bounds.h / 2;
    const rawX = rect.width / 2 - cx * cam.scale;
    const rawY = rect.height / 2 - cy * cam.scale;
    // Clamp so titles/shapes at the left or top margin aren't clipped off when zoomed in.
    const fitsX = bounds.w * cam.scale <= rect.width - pad * 2;
    const fitsY = bounds.h * cam.scale <= rect.height - pad * 2;
    const nextX = fitsX
      ? Math.max(pad - bounds.x * cam.scale, Math.min(rect.width - pad - (bounds.x + bounds.w) * cam.scale, rawX))
      : pad - bounds.x * cam.scale;
    const nextY = fitsY
      ? Math.max(pad - bounds.y * cam.scale, Math.min(rect.height - pad - (bounds.y + bounds.h) * cam.scale, rawY))
      : pad - bounds.y * cam.scale;
    setCamera({
      scale: cam.scale,
      x: Math.min(28, nextX),
      y: Math.min(28, nextY),
    });
  }, []);

  const scrollBoardToTop = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    setCamera((curr) => ({
      ...curr,
      x: Math.max(16, (rect.width - BOARD_WIDTH * curr.scale) / 2),
      y: 20,
    }));
  }, []);

  const chapters = useMemo(() => extractBoardChapters(currentPage), [currentPage]);

  const jumpToChapter = useCallback((bounds: { x: number; y: number; w: number; h: number }) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    setCamera((curr) => ({
      ...curr,
      x: Math.max(16 - bounds.x * curr.scale, Math.min(28, (rect.width - BOARD_WIDTH * curr.scale) / 2)),
      y: Math.min(28, 36 - bounds.y * curr.scale),
    }));
    setChaptersOpen(false);
  }, []);

  const scrollBoardToLatest = useCallback(() => {
    const vp = viewportRef.current;
    const items = currentPage?.items ?? [];
    if (!vp || items.length === 0) return;
    const lastBottom = items.reduce((m, it) => Math.max(m, it.bounds.y + it.bounds.h), 0);
    const rect = vp.getBoundingClientRect();
    setCamera((curr) => ({
      ...curr,
      x: Math.max(16, (rect.width - BOARD_WIDTH * curr.scale) / 2),
      y: Math.min(20, rect.height - (lastBottom + 64) * curr.scale),
    }));
  }, [currentPage?.items]);

  // Compute the starting point of an action in logical board coords so the cursor glides there BEFORE drawing.
  const getActionPointAt = (
    env: BoardActionEnvelope,
    bounds: { x: number; y: number; w: number; h: number },
    page: BoardPage | undefined,
    p: number
  ): { x: number; y: number } => {
    if (env.action.op === "title" || env.action.op === "text") {
      const lines = Math.max(1, env.action.text.split("\n").length);
      const pos = p * lines;
      const li = Math.min(lines - 1, Math.floor(pos));
      const lf = pos - li;
      return {
        x: bounds.x + 12 + Math.max(10, bounds.w - 24) * lf,
        y: bounds.y + ((li + 0.65) / lines) * bounds.h,
      };
    }
    if (env.action.op === "equation_steps") {
      const n = Math.max(1, env.action.steps.length);
      const pos = p * n;
      const ri = Math.min(n - 1, Math.floor(pos));
      const rf = pos - ri;
      const yBase = bounds.y + (env.action.title ? 40 : 12);
      return {
        x: bounds.x + 16 + Math.max(60, bounds.w - 80) * rf,
        y: yBase + (ri + 0.5) * ((bounds.h - (env.action.title ? 52 : 24)) / n),
      };
    }
    if (env.action.op === "shape") {
      const ang = p * Math.PI * 2 - Math.PI / 2;
      return {
        x: bounds.x + bounds.w / 2 + (bounds.w / 2) * Math.cos(ang),
        y: bounds.y + bounds.h / 2 + (bounds.h / 2) * Math.sin(ang),
      };
    }
    if (env.action.op === "arrow" && page) {
      const ep = resolveArrowEndpoints(env.action, page.items);
      return {
        x: ep.x1 + (ep.x2 - ep.x1) * p,
        y: ep.y1 + (ep.y2 - ep.y1) * p,
      };
    }
    if (env.action.op === "freehand") {
      const pts = env.action.points;
      const pi = Math.min(pts.length - 1, Math.floor(p * (pts.length - 1)));
      return { x: pts[pi][0], y: pts[pi][1] };
    }
    if (env.action.op === "highlight") {
      const ang = p * Math.PI * 2;
      return {
        x: bounds.x + bounds.w / 2 + (bounds.w / 2) * Math.cos(ang),
        y: bounds.y + bounds.h / 2 + (bounds.h / 2) * Math.sin(ang),
      };
    }
    return { x: bounds.x + bounds.w * p, y: bounds.y + bounds.h * 0.5 };
  };

  // Animate a single envelope at `idx`:
  // Phase 1: Cursor glides to the start point while the item is still hidden (zero flash!).
  // Phase 2: Item reveals strictly 0 -> 1 right underneath the moving macOS cursor / pen nib!
  const animateEnvelope = useCallback(
    (idx: number, onComplete: () => void, revealLive = true) => {
      const allEnvs = envelopesRef.current;
      const env = allEnvs[idx];
      if (!env) {
        onComplete();
        return;
      }
      if (
        env.author === "user" ||
        env.action.op === "clear" ||
        env.action.op === "set_background" ||
        env.action.op === "new_page"
      ) {
        if (revealLive) setRevealedCount(idx + 1);
        onComplete();
        return;
      }

      const prevState = replayBoardActions(allEnvs, idx, "plain");
      const nextState = replayBoardActions(allEnvs, idx + 1, "plain");
      const page = nextState.pages[nextState.activePageIndex];
      const item =
        env.action.op === "erase"
          ? prevState.pages[prevState.activePageIndex]?.items.find(
              (i) => env.action.op === "erase" && env.action.ids.includes(i.id)
            )
          : env.action.op === "focus"
            ? page?.items.find((i) => env.action.op === "focus" && i.id === env.action.targetId)
            : page?.items[page.items.length - 1];

      const bounds =
        item?.bounds ??
        (env.action.op === "focus" && nextState.focusTarget?.bounds) ??
        null;
      if (bounds) panToBoundsIfNeeded(bounds);

      const { tool: cursorTool, label } = toolForAction(env.action);
      const drawDuration = Math.max(150, computeActionDuration(env.action) / speedRef.current);
      const startBoardPt = bounds ? getActionPointAt(env, bounds, page, 0) : null;
      const fromBoardPt = lastCursorBoardPtRef.current;
      const travelDist =
        startBoardPt && fromBoardPt
          ? Math.hypot(startBoardPt.x - fromBoardPt.x, startBoardPt.y - fromBoardPt.y)
          : 0;
      const travelDuration =
        startBoardPt && travelDist > 18
          ? Math.max(140, Math.min(340, (120 + travelDist * 0.35) / speedRef.current))
          : startBoardPt
            ? 90
            : 0;

      const beginDrawPhase = () => {
        if (revealLive) setRevealedCount(idx + 1);
        setAnimState({ index: idx, progress: 0 });
        let startAt: number | null = null;
        const step = (now: number) => {
          if (startAt === null) startAt = now;
          const p = Math.min(1, (now - startAt) / drawDuration);
          setAnimState({ index: idx, progress: p });

          if (bounds && onCursorTipRef.current) {
            const bpt = getActionPointAt(env, bounds, page, p);
            lastCursorBoardPtRef.current = bpt;
            const stagePt = boardToStagePixels(bpt.x, bpt.y);
            if (stagePt) {
              onCursorTipRef.current({
                x: stagePt.x,
                y: stagePt.y,
                tool: cursorTool,
                label,
                active: true,
                click: env.action.op === "focus" && p > 0.9,
              });
            }
          }

          if (p < 1) {
            animRafRef.current = requestAnimationFrame(step);
          } else {
            animRafRef.current = null;
            onComplete();
          }
        };
        animRafRef.current = requestAnimationFrame(step);
      };

      // Phase 1: move cursor to starting coordinate before revealing the item.
      if (travelDuration > 0 && startBoardPt && onCursorTipRef.current) {
        const origin = fromBoardPt ?? { x: startBoardPt.x - 40, y: startBoardPt.y - 24 };
        let tStart: number | null = null;
        const travel = (now: number) => {
          if (tStart === null) tStart = now;
          const tp = Math.min(1, (now - tStart) / travelDuration);
          const eased = tp < 0.5 ? 2 * tp * tp : 1 - Math.pow(-2 * tp + 2, 2) / 2;
          const bx = origin.x + (startBoardPt.x - origin.x) * eased;
          const by = origin.y + (startBoardPt.y - origin.y) * eased;
          lastCursorBoardPtRef.current = { x: bx, y: by };
          const stagePt = boardToStagePixels(bx, by);
          if (stagePt) {
            onCursorTipRef.current?.({
              x: stagePt.x,
              y: stagePt.y,
              tool: cursorTool,
              label,
              active: true,
            });
          }
          if (tp < 1) {
            animRafRef.current = requestAnimationFrame(travel);
          } else {
            animRafRef.current = null;
            beginDrawPhase();
          }
        };
        animRafRef.current = requestAnimationFrame(travel);
      } else {
        beginDrawPhase();
      }
    },
    [panToBoundsIfNeeded, boardToStagePixels]
  );

  // Trigger live zero-flash sequential drawing whenever new AI actions append.
  // Reads `envelopesRef.current` so simultaneous mid-speech batches chain seamlessly without skipping!
  useEffect(() => {
    const prev = prevLenRef.current;
    prevLenRef.current = envelopes.length;
    if (isReplaying) return;
    if (envelopes.length < prev) {
      playedUpToRef.current = envelopes.length;
      const t = requestAnimationFrame(() => setRevealedCount(envelopes.length));
      return () => cancelAnimationFrame(t);
    }
    if (envelopes.length <= playedUpToRef.current) return;

    const nextIdx = playedUpToRef.current;
    const nextEnv = envelopes[nextIdx];
    // User actions render instantly with zero animation queue delay.
    if (nextEnv?.author === "user") {
      playedUpToRef.current = envelopes.length;
      const t = requestAnimationFrame(() => setRevealedCount(envelopes.length));
      return () => cancelAnimationFrame(t);
    }
    if (animRafRef.current !== null) return;

    const runNext = (idx: number) => {
      const latest = envelopesRef.current;
      if (idx >= latest.length) {
        setAnimState(null);
        setRevealedCount(latest.length);
        onCursorTipRef.current?.({ x: 0, y: 0, active: false });
        return;
      }
      if (latest[idx]?.author === "user") {
        playedUpToRef.current = idx + 1;
        setRevealedCount(idx + 1);
        runNext(idx + 1);
        return;
      }
      if (latest[idx]?.action.op === "new_page" || followAiRef.current) {
        setManualPageIdx(null);
      }
      playedUpToRef.current = idx + 1;
      animateEnvelope(idx, () => runNext(idx + 1), true);
    };

    const kick = requestAnimationFrame(() => runNext(nextIdx));
    return () => cancelAnimationFrame(kick);
  }, [envelopes, isReplaying, animateEnvelope]);

  // Step Replay auto-advance loop.
  useEffect(() => {
    if (!isReplaying || !replayPlaying) return;
    if (replayCount >= envelopes.length) {
      const t = requestAnimationFrame(() => {
        setReplayPlaying(false);
        setAnimState(null);
        onCursorTipRef.current?.({ x: 0, y: 0, active: false });
      });
      return () => cancelAnimationFrame(t);
    }

    const nextIdx = replayCount;
    const kick = requestAnimationFrame(() => {
      setReplayCount(nextIdx + 1);
      animateEnvelope(nextIdx, () => {
        if (nextIdx + 1 >= envelopes.length) {
          setReplayPlaying(false);
          setAnimState(null);
          onCursorTipRef.current?.({ x: 0, y: 0, active: false });
        }
      }, false);
    });

    return () => {
      cancelAnimationFrame(kick);
      if (animRafRef.current !== null) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
    };
  }, [isReplaying, replayPlaying, replayCount, envelopes.length, animateEnvelope]);

  const stopPlaybackAndCursor = useCallback(() => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    setAnimState(null);
    onCursorTipRef.current?.({ x: 0, y: 0, active: false });
  }, []);

  const stepReplayTo = useCallback(
    (targetCount: number) => {
      stopPlaybackAndCursor();
      setManualPageIdx(null);
      setIsReplaying(true);
      setReplayPlaying(false);
      setReplayCount(Math.max(0, Math.min(envelopes.length, targetCount)));
    },
    [stopPlaybackAndCursor, envelopes.length]
  );

  const toggleReplay = () => {
    if (envelopes.length === 0) return;
    if (!isReplaying) {
      stopPlaybackAndCursor();
      setManualPageIdx(null);
      setIsReplaying(true);
      setReplayCount(0);
      setReplayPlaying(true);
      return;
    }
    if (replayCount >= envelopes.length) {
      stopPlaybackAndCursor();
      setReplayCount(0);
      setReplayPlaying(true);
      return;
    }
    if (replayPlaying) {
      stopPlaybackAndCursor();
      setReplayPlaying(false);
      return;
    }
    setReplayPlaying(true);
  };

  const exitReplay = () => {
    stopPlaybackAndCursor();
    setIsReplaying(false);
    setReplayPlaying(false);
    setReplayCount(envelopes.length);
    setRevealedCount(envelopes.length);
    playedUpToRef.current = envelopes.length;
  };

  // macOS trackpad-friendly pan & pinch-zoom:
  // - Ctrl/Meta + wheel (trackpad pinch) zooms smoothly toward cursor (never jumps to 280%).
  // - Normal two-finger scroll pans cleanly across the board.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = vp.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const factor = Math.max(0.9, Math.min(1.1, Math.exp(-e.deltaY * 0.008)));
        setCamera((curr) => {
          const nextScale = Math.min(2.4, Math.max(0.35, Number((curr.scale * factor).toFixed(3))));
          const ratio = nextScale / curr.scale;
          return {
            scale: nextScale,
            x: mx - (mx - curr.x) * ratio,
            y: my - (my - curr.y) * ratio,
          };
        });
      } else {
        setCamera((curr) => ({
          ...curr,
          x: curr.x - e.deltaX,
          y: curr.y - e.deltaY,
        }));
      }
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  // Keyboard shortcuts: Cmd/Ctrl+Z/Shift+Z, C/X/V/D, Delete/Backspace, Enter, Escape.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      if (target?.isContentEditable) return;

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === "z") {
        if (e.shiftKey) {
          if (canRedo && onRedo) {
            e.preventDefault();
            onRedo();
          }
        } else if (canUndo && onUndo) {
          e.preventDefault();
          onUndo();
        }
        return;
      }
      if (mod && key === "c" && selectedItem) {
        e.preventDefault();
        void copySelectedItem(selectedItem);
        return;
      }
      if (mod && key === "x" && selectedItem) {
        e.preventDefault();
        void copySelectedItem(selectedItem);
        onUserAction({ op: "erase", ids: [selectedItem.id] });
        setSelectedId(null);
        return;
      }
      if (mod && key === "d" && selectedItem) {
        e.preventDefault();
        duplicateItem(selectedItem);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedItem && !editingItemId) {
        e.preventDefault();
        onUserAction({ op: "erase", ids: [selectedItem.id] });
        setSelectedId(null);
        return;
      }
      if (e.key === "Enter" && selectedItem && !editingItemId && selectedItem.action.op !== "freehand") {
        e.preventDefault();
        startEditingItem(selectedItem);
        return;
      }
      if (e.key === "Escape") {
        if (editingItemId) {
          setEditingItemId(null);
        } else if (selectedId) {
          setSelectedId(null);
        }
        setShapeMenuOpen(false);
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      if (target?.isContentEditable) return;

      const clipText = e.clipboardData?.getData("text/plain")?.trim() || "";
      const internal = clipboardItemRef.current;
      // If user copied a board element and clipboard still matches it (or empty), clone the element!
      if (internal && (!clipText || clipText === internal.copyText)) {
        e.preventDefault();
        duplicateItem(internal.item);
        return;
      }
      if (clipText) {
        e.preventDefault();
        const vp = viewportRef.current;
        const rect = vp?.getBoundingClientRect();
        const cam = cameraRef.current;
        const centerX = rect ? Math.round((rect.width / 2 - cam.x) / cam.scale - 120) : 140;
        const centerY = rect ? Math.round((rect.height / 2 - cam.y) / cam.scale - 24) : 140;
        const newId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        onUserAction({
          op: "text",
          id: newId,
          text: clipText.slice(0, 1200),
          x: Math.max(24, Math.min(BOARD_WIDTH - 220, centerX)),
          y: Math.max(24, Math.min(BOARD_HEIGHT - 80, centerY)),
          size: 20,
          color: inkColor,
          font: "hand",
        });
        setSelectedId(newId);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    selectedItem,
    selectedId,
    editingItemId,
    copySelectedItem,
    duplicateItem,
    onUserAction,
    startEditingItem,
    inkColor,
  ]);

  // Pointer handlers for student select/move/resize/pan/draw/shape/arrow/text/erase.
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, input, textarea, select, [data-board-ui]")) {
      return;
    }
    if (isReplaying) exitReplay();
    setShapeMenuOpen(false);

    const pt = clientToBoard(e.clientX, e.clientY);

    if (tool === "select") {
      const hit = hitTestBoardItem(pt.x, pt.y);
      if (hit) {
        e.currentTarget.setPointerCapture(e.pointerId);
        const now = e.timeStamp;
        const prev = lastClickRef.current;
        lastClickRef.current = { id: hit.id, at: now };
        if (prev && prev.id === hit.id && now - prev.at < 360 && hit.action.op !== "freehand") {
          startEditingItem(hit);
          return;
        }
        setSelectedId(hit.id);
        setEditingItemId(null);
        dragStartItemRef.current = {
          item: hit,
          startX: pt.x,
          startY: pt.y,
          moved: false,
        };
        return;
      }
      setSelectedId(null);
      setEditingItemId(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      panStartRef.current = { x: e.clientX, y: e.clientY, camX: camera.x, camY: camera.y };
      return;
    }

    if (tool === "text") {
      // Prevent browser mouseup from stealing focus back to the viewport div and instantly dismissing the textarea.
      e.preventDefault();
      const hit = hitTestBoardItem(pt.x, pt.y);
      if (hit && (hit.action.op === "shape" || hit.action.op === "text" || hit.action.op === "title")) {
        startEditingItem(hit);
        return;
      }
      textDraftCommittedRef.current = false;
      textBlurGuardRef.current = true;
      if (blurGuardTimerRef.current) clearTimeout(blurGuardTimerRef.current);
      blurGuardTimerRef.current = setTimeout(() => {
        textBlurGuardRef.current = false;
      }, 280);
      setTextDraft({ x: Math.max(20, Math.round(pt.x)), y: Math.max(20, Math.round(pt.y)), value: "" });
      return;
    }

    if (tool === "shape" || tool === "arrow") {
      e.currentTarget.setPointerCapture(e.pointerId);
      const fromShape =
        tool === "arrow"
          ? [...currentItems]
              .reverse()
              .find(
                (it) =>
                  it.action.op === "shape" &&
                  pt.x >= it.bounds.x - 10 &&
                  pt.x <= it.bounds.x + it.bounds.w + 10 &&
                  pt.y >= it.bounds.y - 10 &&
                  pt.y <= it.bounds.y + it.bounds.h + 10
              )
          : undefined;
      shapeStartRef.current = { x1: pt.x, y1: pt.y, fromId: fromShape?.id };
      setShapeDraft({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, fromId: fromShape?.id });
      return;
    }

    if (tool === "eraser") {
      const hit = hitTestBoardItem(pt.x, pt.y);
      if (hit) {
        onUserAction({ op: "erase", ids: [hit.id] });
        if (selectedId === hit.id) setSelectedId(null);
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const p = e.pressure > 0 ? e.pressure : 0.5;
    setDraftPoints([[Math.round(pt.x), Math.round(pt.y), p]]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rs = resizeStartRef.current;
    if (rs) {
      const pt = clientToBoard(e.clientX, e.clientY);
      setResizeState({
        id: rs.item.id,
        dw: Math.round(pt.x - rs.startX),
        dh: Math.round(pt.y - rs.startY),
      });
      return;
    }
    const ds = dragStartItemRef.current;
    if (ds) {
      const pt = clientToBoard(e.clientX, e.clientY);
      const dx = pt.x - ds.startX;
      const dy = pt.y - ds.startY;
      if (Math.hypot(dx, dy) > 3) ds.moved = true;
      if (ds.moved) {
        setDragState({ id: ds.item.id, dx: Math.round(dx), dy: Math.round(dy) });
      }
      return;
    }
    const ss = shapeStartRef.current;
    if (ss) {
      const pt = clientToBoard(e.clientX, e.clientY);
      setShapeDraft({ x1: ss.x1, y1: ss.y1, x2: pt.x, y2: pt.y, fromId: ss.fromId });
      return;
    }
    const panStart = panStartRef.current;
    if (panStart) {
      const nextX = panStart.camX + (e.clientX - panStart.x);
      const nextY = panStart.camY + (e.clientY - panStart.y);
      setCamera((curr) => ({ ...curr, x: nextX, y: nextY }));
      return;
    }
    if (!drawingRef.current) return;
    const pt = clientToBoard(e.clientX, e.clientY);
    const p = e.pressure > 0 ? e.pressure : 0.5;
    setDraftPoints((curr) => {
      const last = curr[curr.length - 1];
      if (last && Math.hypot(pt.x - last[0], pt.y - last[1]) < 2.2) return curr;
      if (curr.length >= 550) return curr;
      return [...curr, [Math.round(pt.x), Math.round(pt.y), p]];
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizeStartRef.current) {
      const rs = resizeStartRef.current;
      resizeStartRef.current = null;
      const finalResize = resizeState;
      setResizeState(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (finalResize && (Math.abs(finalResize.dw) > 4 || Math.abs(finalResize.dh) > 4)) {
        const a = rs.item.action;
        const nextW = Math.max(48, Math.round(rs.item.bounds.w + finalResize.dw));
        const nextH = Math.max(36, Math.round(rs.item.bounds.h + finalResize.dh));
        if (a.op === "shape" || a.op === "axes") {
          onUserAction({ ...a, id: rs.item.id, w: nextW, h: nextH });
        } else if (a.op === "text") {
          onUserAction({ ...a, id: rs.item.id, w: Math.max(80, nextW) });
        } else if (a.op === "number_line") {
          onUserAction({ ...a, id: rs.item.id, w: Math.max(180, nextW) });
        } else if (a.op === "math") {
          const ratio = nextW / Math.max(1, rs.item.bounds.w);
          const nextScale = Math.max(0.7, Math.min(2.4, Number(((a.scale ?? 1.25) * ratio).toFixed(2))));
          onUserAction({ ...a, id: rs.item.id, scale: nextScale });
        }
      }
      return;
    }
    if (dragStartItemRef.current) {
      const ds = dragStartItemRef.current;
      dragStartItemRef.current = null;
      const finalDrag = dragState;
      setDragState(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (ds.moved && finalDrag && (Math.abs(finalDrag.dx) > 2 || Math.abs(finalDrag.dy) > 2)) {
        onUserAction(translateBoardAction(ds.item, finalDrag.dx, finalDrag.dy, currentItems));
      }
      return;
    }
    if (shapeStartRef.current) {
      const ss = shapeStartRef.current;
      shapeStartRef.current = null;
      const draft = shapeDraft;
      setShapeDraft(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (draft) {
        const dist = Math.hypot(draft.x2 - ss.x1, draft.y2 - ss.y1);
        const newId = makeUserItemId();
        if (tool === "arrow") {
          if (dist > 14) {
            const toShape = [...currentItems]
              .reverse()
              .find(
                (it) =>
                  it.action.op === "shape" &&
                  it.id !== ss.fromId &&
                  draft.x2 >= it.bounds.x - 10 &&
                  draft.x2 <= it.bounds.x + it.bounds.w + 10 &&
                  draft.y2 >= it.bounds.y - 10 &&
                  draft.y2 <= it.bounds.y + it.bounds.h + 10
              );
            onUserAction({
              op: "arrow",
              id: newId,
              ...(ss.fromId && toShape ? { from: ss.fromId, to: toShape.id } : {
                x1: Math.round(ss.x1),
                y1: Math.round(ss.y1),
                x2: Math.round(draft.x2),
                y2: Math.round(draft.y2),
              }),
              color: inkColor,
            });
            setSelectedId(newId);
            setTool("select");
          }
        } else {
          const x = Math.round(Math.min(ss.x1, draft.x2));
          const y = Math.round(Math.min(ss.y1, draft.y2));
          const w = Math.round(dist < 12 ? (shapeKind === "circle" ? 130 : 180) : Math.max(48, Math.abs(draft.x2 - ss.x1)));
          const h = Math.round(dist < 12 ? (shapeKind === "circle" ? 130 : 90) : Math.max(40, Math.abs(draft.y2 - ss.y1)));
          onUserAction({
            op: "shape",
            id: newId,
            kind: shapeKind,
            x,
            y,
            w,
            h,
            color: inkColor,
          });
          setSelectedId(newId);
          setTool("select");
        }
      }
      return;
    }
    if (panStartRef.current) {
      panStartRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }
    if (drawingRef.current) {
      drawingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (draftPoints.length >= 2) {
        const committedPoints = draftPoints.slice();
        onUserAction({
          op: "freehand",
          points: committedPoints,
          color: tool === "highlighter" && inkColor === "ink" ? "amber" : inkColor,
          width: tool === "highlighter" ? 18 : penSize,
          tool: tool === "highlighter" ? "highlighter" : "pen",
        });
      }
      setDraftPoints([]);
    }
  };

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!selectedItem) return;
      e.stopPropagation();
      const pt = clientToBoard(e.clientX, e.clientY);
      resizeStartRef.current = {
        item: selectedItem,
        startX: pt.x,
        startY: pt.y,
      };
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [selectedItem, clientToBoard]
  );

  const handleEditSelectedClick = useCallback(() => {
    if (selectedItem) startEditingItem(selectedItem);
  }, [selectedItem, startEditingItem]);

  const handleCopySelectedClick = useCallback(() => {
    if (selectedItem) void copySelectedItem(selectedItem);
  }, [selectedItem, copySelectedItem]);

  const handleDuplicateSelectedClick = useCallback(() => {
    if (selectedItem) duplicateItem(selectedItem);
  }, [selectedItem, duplicateItem]);

  const handleDeleteSelectedClick = useCallback(() => {
    if (!selectedItem) return;
    onUserAction({ op: "erase", ids: [selectedItem.id] });
    setSelectedId(null);
  }, [selectedItem, onUserAction]);

  const commitTextDraft = () => {
    if (textDraftCommittedRef.current) return;
    textDraftCommittedRef.current = true;
    if (textDraft && textDraft.value.trim()) {
      const newId = makeUserItemId();
      onUserAction({
        op: "text",
        id: newId,
        text: textDraft.value.trim().slice(0, 1200),
        x: textDraft.x,
        y: textDraft.y,
        size: 22,
        color: inkColor,
        font: "hand",
      });
      setSelectedId(newId);
      setTool("select");
    }
    setTextDraft(null);
  };

  const handleExportPng = () => {
    if (!currentPage) return;
    const url = renderPageToCanvas(currentPage, BOARD_WIDTH, BOARD_HEIGHT, false);
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = `synap-board-page-${boardState.activePageIndex + 1}.jpg`;
    a.click();
  };

  const handleCheckWork = async () => {
    if (!onCheckWork || !currentPage) return;
    const summary = summarizeBoardForAgent(boardState);
    const snap = renderPageToCanvas(currentPage) ?? undefined;
    onCheckWork(summary, snap);
  };

  // Helper: visibility progress of a specific item (1 when already finished, 0..1 while animating).
  const itemProgressMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!animState || (isReplaying && !replayPlaying)) return map;
    const targetEnv = envelopes[animState.index];
    if (!targetEnv || targetEnv.author === "user") return map;
    const op = targetEnv.action.op;
    if (op === "erase" || op === "focus" || op === "clear" || op === "new_page" || op === "set_background") {
      return map;
    }
    const snap = replayBoardActions(envelopes, animState.index + 1, "plain");
    const pg = snap.pages[snap.activePageIndex];
    const targetItem = pg?.items[pg.items.length - 1];
    if (targetItem) map.set(targetItem.id, animState.progress);
    return map;
  }, [animState, envelopes, isReplaying, replayPlaying]);

  const draftPath = useMemo(() => {
    if (draftPoints.length < 2) return "";
    const stroke = getStroke(draftPoints, {
      size: tool === "highlighter" ? 18 : penSize,
      thinning: tool === "highlighter" ? 0 : 0.45,
      smoothing: 0.5,
      streamline: 0.5,
    });
    return getSvgPathFromStroke(stroke);
  }, [draftPoints, tool, penSize]);

  const bgClass = `teach-bg-${currentPage?.background ?? "plain"}`;
  const cursorStyle =
    tool === "select"
      ? dragState
        ? "cursor-grabbing"
        : "cursor-default"
      : tool === "text"
        ? "cursor-text"
        : tool === "eraser"
          ? "cursor-cell"
          : "cursor-crosshair";

  return (
    <div
      className={`relative w-full h-full min-h-[480px] rounded-[22px] overflow-hidden border flex flex-col select-none ${
        isDark ? "border-slate-700/80" : "border-slate-200/90"
      } ${bgClass}`}
    >
      {/* Docked Single-Row Top Toolbar (left: tools, top-right: surface + Follow + Check work + Export) */}
      <div
        data-board-ui="true"
        className={`shrink-0 z-20 flex flex-nowrap items-center justify-between gap-2 px-2.5 py-1.5 border-b backdrop-blur-md ${
          isDark
            ? "bg-slate-900/92 border-slate-700/80 text-slate-200"
            : "bg-white/95 border-slate-200/80 text-slate-700"
        }`}
      >
        {/* Student drawing tools */}
        <div className="relative flex flex-nowrap items-center gap-0.5 shrink-0">
          {(
            [
              { id: "select", icon: MousePointer2, label: "Select / Move (double-click to edit, drag empty space to pan)" },
              { id: "pen", icon: PenTool, label: "Freehand pen" },
              { id: "highlighter", icon: Highlighter, label: "Highlighter" },
              { id: "text", icon: Type, label: "Add text (click board or inside a shape; Cmd/Ctrl+V to paste)" },
              { id: "arrow", icon: ArrowUpRight, label: "Draw arrow (drag between shapes)" },
              { id: "eraser", icon: Eraser, label: "Click item to erase" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTool(t.id);
                setShapeMenuOpen(false);
              }}
              title={t.label}
              aria-label={t.label}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                tool === t.id
                  ? isDark
                    ? "bg-indigo-500 text-white"
                    : "bg-slate-900 text-white"
                  : isDark
                    ? "hover:bg-slate-800 text-slate-300"
                    : "hover:bg-slate-100 text-slate-600"
              }`}
            >
              <t.icon className="w-3.5 h-3.5" />
            </button>
          ))}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (tool === "shape") {
                  setShapeMenuOpen((v) => !v);
                } else {
                  setTool("shape");
                  setShapeMenuOpen(true);
                }
              }}
              title="Add shape (drag to draw, double-click to type inside)"
              aria-label="Add shape"
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                tool === "shape"
                  ? isDark
                    ? "bg-indigo-500 text-white"
                    : "bg-slate-900 text-white"
                  : isDark
                    ? "hover:bg-slate-800 text-slate-300"
                    : "hover:bg-slate-100 text-slate-600"
              }`}
            >
              {(() => {
                const Icon = SHAPE_OPTIONS.find((s) => s.id === shapeKind)?.icon ?? Square;
                return <Icon className="w-3.5 h-3.5" />;
              })()}
            </button>
            {shapeMenuOpen && (
              <div className="absolute top-9 left-0 z-30 flex items-center gap-1 p-1.5 rounded-xl bg-white border border-slate-200 shadow-lg text-slate-700">
                {SHAPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setShapeKind(opt.id);
                      setTool("shape");
                      setShapeMenuOpen(false);
                    }}
                    title={opt.label}
                    className={`p-1.5 rounded-lg cursor-pointer ${
                      shapeKind === opt.id ? "bg-slate-900 text-white" : "hover:bg-slate-100 text-slate-600"
                    }`}
                  >
                    <opt.icon className="w-3.5 h-3.5" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className={`w-px h-4 mx-1 shrink-0 ${isDark ? "bg-slate-700" : "bg-slate-200"}`} />

          <div className="flex items-center gap-2.5 shrink-0">
            {INK_SWATCHES.map((sw) => (
              <button
                key={sw.key}
                type="button"
                onClick={() => setInkColor(sw.key)}
                title={sw.label}
                aria-label={`Ink color ${sw.label}`}
                aria-pressed={inkColor === sw.key}
                className={`w-3.5 h-3.5 rounded-full cursor-pointer transition-all duration-150 shrink-0 ${
                  inkColor === sw.key
                    ? `ring-2 ring-offset-2 ${isDark ? "ring-white ring-offset-slate-900" : "ring-slate-900"}`
                    : "opacity-80 hover:opacity-100"
                }`}
                style={{ backgroundColor: isDark ? sw.dark : sw.light }}
              />
            ))}
          </div>

          {tool === "pen" && (
            <>
              <div className={`w-px h-4 mx-1 shrink-0 ${isDark ? "bg-slate-700" : "bg-slate-200"}`} />
              <div className="flex items-center gap-0.5 shrink-0">
                {[
                  { sz: 2.5, dot: "w-1.5 h-1.5", label: "Fine pen" },
                  { sz: 4, dot: "w-2 h-2", label: "Medium pen" },
                  { sz: 7, dot: "w-3 h-3", label: "Bold pen" },
                ].map((opt) => (
                  <button
                    key={opt.sz}
                    type="button"
                    onClick={() => setPenSize(opt.sz)}
                    title={opt.label}
                    aria-label={opt.label}
                    className={`w-5 h-5 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                      penSize === opt.sz ? "bg-slate-200 text-slate-900" : "hover:bg-slate-100 text-slate-500"
                    }`}
                  >
                    <span className={`${opt.dot} rounded-full bg-current`} />
                  </button>
                ))}
              </div>
            </>
          )}

          <div className={`w-px h-4 mx-1 shrink-0 ${isDark ? "bg-slate-700" : "bg-slate-200"}`} />

          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo"
            aria-label="Undo"
            className="p-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-35 cursor-pointer shrink-0"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo"
            aria-label="Redo"
            className="p-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-35 cursor-pointer shrink-0"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onUserAction({ op: "clear" })}
            title="Clear current page"
            aria-label="Clear current page"
            className="p-1.5 rounded-lg hover:bg-rose-50 hover:text-rose-600 cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right group pinned top-right on the exact same single row */}
        <div className="ml-auto flex flex-nowrap items-center gap-1 shrink-0">
          <div className={`hidden xl:flex items-center gap-0.5 rounded-lg p-0.5 shrink-0 ${isDark ? "bg-slate-800" : "bg-slate-100"}`}>
            {BACKGROUNDS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onUserAction({ op: "set_background", background: b.id })}
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  (currentPage?.background ?? "plain") === b.id
                    ? isDark
                      ? "bg-slate-600 text-white"
                      : "bg-white text-slate-900 shadow-xs"
                    : isDark
                      ? "text-slate-400 hover:text-white"
                      : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
          <select
            aria-label="Board background"
            value={currentPage?.background ?? "plain"}
            onChange={(e) =>
              onUserAction({
                op: "set_background",
                background: e.target.value as BoardBackground,
              })
            }
            className={`xl:hidden h-7 px-1.5 rounded-lg border text-[10px] font-bold outline-none cursor-pointer shrink-0 ${
              isDark
                ? "bg-slate-800 border-slate-700 text-slate-100"
                : "bg-slate-100 border-slate-200 text-slate-800"
            }`}
          >
            {BACKGROUNDS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setFollowAi((v) => !v)}
            title="Auto-follow AI cursor while it writes"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              followAi
                ? "bg-indigo-600 text-white"
                : isDark
                  ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            <Video className="w-3 h-3" /> Follow
          </button>

          {sketchSyncStatus !== "idle" && (
            <span
              className={`hidden 2xl:inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                sketchSyncStatus === "syncing"
                  ? "bg-amber-50 text-amber-700 border border-amber-200"
                  : "bg-emerald-50 text-emerald-700 border border-emerald-200"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  sketchSyncStatus === "syncing"
                    ? "bg-amber-500 animate-pulse"
                    : "bg-emerald-500"
                }`}
              />
              {sketchSyncStatus === "syncing" ? "Reading…" : "Synced"}
            </span>
          )}

          {onCheckWork && (
            <button
              type="button"
              onClick={() => void handleCheckWork()}
              title="Ask Synap to review your steps and circle mistakes in red ink"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isDark ? "bg-white text-slate-900 hover:bg-slate-200" : "bg-slate-900 text-white hover:bg-black"
              }`}
            >
              <ClipboardCheck className="w-3 h-3" /> Check
            </button>
          )}

          <button
            type="button"
            onClick={handleExportPng}
            title="Download whiteboard snapshot"
            aria-label="Download whiteboard snapshot"
            className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive Pan/Zoom/Draw Viewport (never overlapped by the top toolbar!) */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={(e) => {
          if (
            tool !== "select" ||
            (e.target as HTMLElement).closest("button, input, textarea, select, [data-board-ui]")
          ) {
            return;
          }
          e.preventDefault();
          const pt = clientToBoard(e.clientX, e.clientY);
          const hit = hitTestBoardItem(pt.x, pt.y);
          if (hit) {
            startEditingItem(hit);
          } else {
            textDraftCommittedRef.current = false;
            textBlurGuardRef.current = true;
            if (blurGuardTimerRef.current) clearTimeout(blurGuardTimerRef.current);
            blurGuardTimerRef.current = setTimeout(() => {
              textBlurGuardRef.current = false;
            }, 280);
            setTextDraft({
              x: Math.max(20, Math.round(pt.x)),
              y: Math.max(20, Math.round(pt.y)),
              value: "",
            });
          }
        }}
        className={`flex-1 min-h-0 w-full touch-none relative overflow-hidden ${cursorStyle}`}
      >
        {/* Transformed Logical Canvas Layer (expands dynamically for infinite vertical/horizontal scrolling) */}
        <div
          style={{
            width: canvasSize.width,
            height: canvasSize.height,
            transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`,
            transformOrigin: "0 0",
          }}
          className="absolute top-0 left-0 will-change-transform"
        >
          {/* SVG Vector Layer (Rough.js shapes, arrows, axes, plots, number lines, freehand strokes, highlights) */}
          <svg
            ref={svgRef}
            width={canvasSize.width}
            height={canvasSize.height}
            viewBox={`0 0 ${canvasSize.width} ${canvasSize.height}`}
            className="absolute inset-0 overflow-visible pointer-events-none"
          >
            {currentPage?.items.map((item) => {
              const prog = itemProgressMap.get(item.id) ?? 1;
              const { action, bounds } = item;
              const dShift =
                dragState && dragState.id === item.id
                  ? `translate(${dragState.dx} ${dragState.dy})`
                  : undefined;

              if (action.op === "shape" || action.op === "arrow" || action.op === "highlight") {
                const paths = roughPathsById.get(item.id) ?? [];
                return (
                  <g key={item.id} data-board-item-id={item.id} transform={dShift}>
                    {paths.map((p, idx) => (
                      <path
                        key={idx}
                        d={p.d}
                        stroke={p.stroke}
                        strokeWidth={p.strokeWidth ?? 2}
                        fill={p.fill ?? "none"}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pathLength={1}
                        strokeDasharray={prog < 1 ? 1 : undefined}
                        strokeDashoffset={prog < 1 ? 1 - prog : undefined}
                      />
                    ))}
                  </g>
                );
              }

              if (action.op === "freehand") {
                const d =
                  prog < 1
                    ? getSvgPathFromStroke(
                        getStroke(
                          action.points.slice(0, Math.max(2, Math.ceil(action.points.length * prog))),
                          {
                            size: action.width ?? (action.tool === "highlighter" ? 18 : 4),
                            thinning: action.tool === "highlighter" ? 0 : 0.45,
                            smoothing: 0.5,
                            streamline: 0.5,
                          }
                        )
                      )
                    : (freehandPathById.get(item.id) ?? "");
                const baseColor = resolveInkColor(
                  action.color,
                  isDark,
                  action.tool === "highlighter" ? "amber" : "ink"
                );
                return (
                  <g key={item.id} data-board-item-id={item.id} transform={dShift}>
                    <path
                      d={d}
                      fill={action.tool === "highlighter" ? `${baseColor}52` : baseColor}
                    />
                  </g>
                );
              }

              if (action.op === "axes") {
                const data = axesDataById.get(item.id);
                if (!data) return null;
                const axisInk = isDark ? "#cbd5e1" : "#334155";
                const gridInk = isDark ? "#334155" : "#e2e8f0";
                const mutedInk = isDark ? "#94a3b8" : "#64748b";
                return (
                  <g key={item.id} data-board-item-id={item.id} opacity={Math.min(1, prog * 3)} transform={dShift}>
                    {data.xTicks.map((t) => (
                      <line
                        key={`gx-${t}`}
                        x1={data.mapX(t)}
                        y1={data.y + data.padT}
                        x2={data.mapX(t)}
                        y2={data.y + data.padT + data.ph}
                        stroke={gridInk}
                        strokeWidth={1}
                      />
                    ))}
                    {data.yTicks.map((t) => (
                      <line
                        key={`gy-${t}`}
                        x1={data.x + data.padL}
                        y1={data.mapY(t)}
                        x2={data.x + data.padL + data.pw}
                        y2={data.mapY(t)}
                        stroke={gridInk}
                        strokeWidth={1}
                      />
                    ))}
                    {data.shadePath && prog > 0.45 && (
                      <path
                        d={data.shadePath.d}
                        fill={`${data.shadePath.color}28`}
                        opacity={Math.min(1, (prog - 0.45) / 0.35)}
                      />
                    )}
                    <line
                      x1={data.x + data.padL}
                      y1={data.originY}
                      x2={data.x + data.padL + data.pw}
                      y2={data.originY}
                      stroke={axisInk}
                      strokeWidth={2}
                      pathLength={1}
                      strokeDasharray={prog < 1 ? 1 : undefined}
                      strokeDashoffset={prog < 1 ? Math.max(0, 1 - prog * 2.4) : undefined}
                    />
                    <line
                      x1={data.originX}
                      y1={data.y + data.padT + data.ph}
                      x2={data.originX}
                      y2={data.y + data.padT}
                      stroke={axisInk}
                      strokeWidth={2}
                      pathLength={1}
                      strokeDasharray={prog < 1 ? 1 : undefined}
                      strokeDashoffset={prog < 1 ? Math.max(0, 1 - prog * 2.4) : undefined}
                    />
                    {data.xTicks.map((t) =>
                      t === 0 ? null : (
                        <text
                          key={`xt-${t}`}
                          x={data.mapX(t)}
                          y={data.originY + 16}
                          textAnchor="middle"
                          fontSize={11}
                          fontWeight={600}
                          fill={mutedInk}
                        >
                          {t}
                        </text>
                      )
                    )}
                    {data.yTicks.map((t) =>
                      t === 0 ? null : (
                        <text
                          key={`yt-${t}`}
                          x={data.originX - 8}
                          y={data.mapY(t) + 4}
                          textAnchor="end"
                          fontSize={11}
                          fontWeight={600}
                          fill={mutedInk}
                        >
                          {t}
                        </text>
                      )
                    )}
                    {action.xLabel && (
                      <text
                        x={data.x + data.padL + data.pw + 6}
                        y={data.originY + 4}
                        fontSize={12}
                        fontWeight={700}
                        fill={axisInk}
                      >
                        {action.xLabel}
                      </text>
                    )}
                    {action.yLabel && (
                      <text
                        x={data.originX}
                        y={data.y + data.padT - 8}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={700}
                        fill={axisInk}
                      >
                        {action.yLabel}
                      </text>
                    )}
                    {data.plotPaths.map((p, pi) => {
                      const pProg = Math.max(0, Math.min(1, (prog - 0.3) / 0.65));
                      return (
                        <path
                          key={`plot-${pi}`}
                          d={p.d}
                          fill="none"
                          stroke={p.color}
                          strokeWidth={3}
                          strokeLinecap="round"
                          strokeDasharray={p.dashed ? "7 5" : prog < 1 ? 1 : undefined}
                          pathLength={!p.dashed ? 1 : undefined}
                          strokeDashoffset={!p.dashed && prog < 1 ? 1 - pProg : undefined}
                        />
                      );
                    })}
                    {(action.points ?? []).map((pt, pi) => (
                      <g key={`pt-${pi}`} opacity={prog > 0.72 ? 1 : 0}>
                        <circle
                          cx={data.mapX(pt.x)}
                          cy={data.mapY(pt.y)}
                          r={5.5}
                          fill={resolveInkColor(pt.color, isDark, "red")}
                          stroke={isDark ? "#0f172a" : "#ffffff"}
                          strokeWidth={2}
                        />
                        {pt.label && (
                          <text
                            x={data.mapX(pt.x) + 8}
                            y={data.mapY(pt.y) - 8}
                            fontSize={12}
                            fontWeight={700}
                            fill={resolveInkColor(pt.color, isDark, "ink")}
                          >
                            {pt.label}
                          </text>
                        )}
                      </g>
                    ))}
                  </g>
                );
              }

              if (action.op === "number_line") {
                const lo = action.min ?? -5;
                const hi = action.max ?? 5;
                const step = action.step ?? (hi - lo <= 14 ? 1 : Math.ceil((hi - lo) / 10));
                const span = Math.max(1e-6, hi - lo);
                const xStart = bounds.x + 24;
                const xEnd = bounds.x + bounds.w - 24;
                const yMid = bounds.y + (action.title ? 68 : 42);
                const mapV = (v: number) => xStart + ((v - lo) / span) * (xEnd - xStart);
                const lineInk = isDark ? "#e2e8f0" : "#1e293b";
                const ticks: number[] = [];
                for (let v = lo; v <= hi + 1e-9 && ticks.length <= 24; v += step) {
                  ticks.push(Math.round(v * 100) / 100);
                }
                return (
                  <g key={item.id} data-board-item-id={item.id} transform={dShift}>
                    <line
                      x1={xStart - 10}
                      y1={yMid}
                      x2={xEnd + 10}
                      y2={yMid}
                      stroke={lineInk}
                      strokeWidth={2.4}
                      pathLength={1}
                      strokeDasharray={prog < 1 ? 1 : undefined}
                      strokeDashoffset={prog < 1 ? 1 - prog : undefined}
                    />
                    {(action.intervals ?? []).map((iv, idx) => (
                      <line
                        key={`iv-${idx}`}
                        x1={mapV(iv.from)}
                        y1={yMid}
                        x2={mapV(iv.to)}
                        y2={yMid}
                        stroke={resolveInkColor(iv.color, isDark, "indigo")}
                        strokeWidth={8}
                        strokeLinecap="round"
                        opacity={prog > 0.55 ? 0.65 : 0}
                      />
                    ))}
                    {ticks.map((t) => (
                      <g key={t} opacity={prog > 0.3 ? 1 : 0}>
                        <line x1={mapV(t)} y1={yMid - 8} x2={mapV(t)} y2={yMid + 8} stroke={lineInk} strokeWidth={1.8} />
                        <text
                          x={mapV(t)}
                          y={yMid + 26}
                          textAnchor="middle"
                          fontSize={13}
                          fontWeight={600}
                          fill={lineInk}
                        >
                          {t}
                        </text>
                      </g>
                    ))}
                    {(action.points ?? []).map((pt, pi) => {
                      const col = resolveInkColor(pt.color, isDark, "red");
                      return (
                        <g key={`nlp-${pi}`} opacity={prog > 0.7 ? 1 : 0}>
                          <circle
                            cx={mapV(pt.value)}
                            cy={yMid}
                            r={7}
                            fill={pt.open ? (isDark ? "#0f172a" : "#ffffff") : col}
                            stroke={col}
                            strokeWidth={2.5}
                          />
                          {pt.label && (
                            <text
                              x={mapV(pt.value)}
                              y={yMid - 14}
                              textAnchor="middle"
                              fontSize={12}
                              fontWeight={700}
                              fill={col}
                            >
                              {pt.label}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              }

              return null;
            })}

            {/* Live student freehand preview stroke */}
            {draftPath && (
              <path
                d={draftPath}
                fill={
                  tool === "highlighter"
                    ? `${resolveInkColor(inkColor === "ink" ? "amber" : inkColor, isDark, "amber")}55`
                    : resolveInkColor(inkColor, isDark, "ink")
                }
              />
            )}

            {/* Live student shape / arrow drag preview */}
            {shapeDraft && tool === "arrow" && (
              <line
                x1={shapeDraft.x1}
                y1={shapeDraft.y1}
                x2={shapeDraft.x2}
                y2={shapeDraft.y2}
                stroke={resolveInkColor(inkColor, isDark, "indigo")}
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            )}
            {shapeDraft && tool === "shape" && (
              <rect
                x={Math.min(shapeDraft.x1, shapeDraft.x2)}
                y={Math.min(shapeDraft.y1, shapeDraft.y2)}
                width={Math.max(8, Math.abs(shapeDraft.x2 - shapeDraft.x1))}
                height={Math.max(8, Math.abs(shapeDraft.y2 - shapeDraft.y1))}
                rx={shapeKind === "circle" ? 999 : 10}
                fill={`${resolveInkColor(inkColor, isDark, "indigo")}18`}
                stroke={resolveInkColor(inkColor, isDark, "indigo")}
                strokeWidth={2}
                strokeDasharray="6 4"
              />
            )}
          </svg>

          {/* Crisp HTML Overlay Layer (KaTeX math, handwriting text, shape labels, tables, equation steps) */}
          <div className="absolute inset-0 pointer-events-none">
            {currentPage?.items.map((item) => {
              const prog = itemProgressMap.get(item.id) ?? 1;
              const { action } = item;
              const bounds = getPreviewItemBounds(item);
              const isEditingThis = editingItemId === item.id;

              if (action.op === "title") {
                const chars = Math.max(0, Math.round(action.text.length * prog));
                const color = resolveInkColor(action.color, isDark, "ink");
                const isFollowupSection = bounds.y > 160;
                return (
                  <React.Fragment key={item.id}>
                    {isFollowupSection && (
                      <div
                        style={{
                          left: 40,
                          top: bounds.y - 36,
                          width: BOARD_WIDTH - 80,
                        }}
                        className={`absolute border-t border-dashed pointer-events-none ${
                          isDark ? "border-slate-700/90" : "border-slate-300/90"
                        }`}
                      />
                    )}
                    <div
                      data-board-item-id={item.id}
                      className="absolute font-hand font-bold leading-tight tracking-tight"
                      style={{
                        left: bounds.x,
                        top: bounds.y,
                        maxWidth: BOARD_WIDTH - bounds.x - 40,
                        color,
                        fontSize: action.size ?? 30,
                        opacity: isEditingThis ? 0.12 : 1,
                      }}
                    >
                      {action.text.slice(0, chars)}
                      <div
                        className="h-[3px] rounded-full mt-1"
                        style={{
                          width: `${Math.round(prog * 100)}%`,
                          backgroundColor: resolveInkColor(action.color, isDark, "indigo"),
                          opacity: 0.45,
                        }}
                      />
                    </div>
                  </React.Fragment>
                );
              }

              if (action.op === "text") {
                const chars = Math.max(0, Math.round(action.text.length * prog));
                const color = resolveInkColor(action.color, isDark, "ink");
                const fontCls =
                  action.font === "mono"
                    ? "font-mono"
                    : action.font === "clean"
                      ? "font-sans"
                      : "font-hand";
                return (
                  <div
                    key={item.id}
                    data-board-item-id={item.id}
                    style={{
                      left: bounds.x,
                      top: bounds.y,
                      width: bounds.w,
                      color,
                      fontSize: action.size ?? 20,
                      textAlign: action.align === "center" ? "center" : "left",
                      opacity: isEditingThis ? 0.12 : 1,
                    }}
                    className={`absolute whitespace-pre-wrap leading-snug ${fontCls}`}
                  >
                    {action.text.slice(0, chars)}
                  </div>
                );
              }

              if (action.op === "math") {
                const html = renderKatexSafe(action.latex);
                const color = resolveInkColor(action.color, isDark, "ink");
                const clipRight = Math.max(0, (1 - prog) * 100);
                return (
                  <div
                    key={item.id}
                    data-board-item-id={item.id}
                    style={{
                      left: bounds.x,
                      top: bounds.y,
                      color,
                      clipPath: `inset(-8px ${clipRight}% -8px -8px)`,
                      fontSize: `${Math.round(18 * (action.scale ?? 1.25))}px`,
                    }}
                    className={`absolute inline-flex flex-col gap-1 px-4 py-2 rounded-2xl ${
                      action.box
                        ? isDark
                          ? "border-2 border-indigo-400/60 bg-indigo-500/15"
                          : "border-2 border-indigo-500/40 bg-indigo-50/70"
                        : ""
                    }`}
                  >
                    <div dangerouslySetInnerHTML={{ __html: html }} />
                    {action.label && (
                      <span
                        className={`text-xs font-hand ${isDark ? "text-slate-300" : "text-slate-500"}`}
                      >
                        {action.label}
                      </span>
                    )}
                  </div>
                );
              }

              if (action.op === "equation_steps") {
                const color = resolveInkColor(action.color, isDark, "ink");
                const n = action.steps.length;
                return (
                  <div
                    key={item.id}
                    data-board-item-id={item.id}
                    style={{
                      left: bounds.x,
                      top: bounds.y,
                      minWidth: 220,
                      color,
                    }}
                    className="absolute flex flex-col gap-2"
                  >
                    {action.title && (
                      <div
                        className={`text-sm font-bold uppercase tracking-wider mb-1 ${
                          isDark ? "text-indigo-300" : "text-indigo-700"
                        }`}
                      >
                        {action.title}
                      </div>
                    )}
                    {action.steps.map((stepLatex, idx) => {
                      const sliceStart = idx / n;
                      const sliceEnd = (idx + 1) / n;
                      const sp = Math.max(0, Math.min(1, (prog - sliceStart) / (sliceEnd - sliceStart)));
                      const note = action.annotations?.[idx];
                      return (
                        <div
                          key={idx}
                          className="flex items-center gap-4"
                          style={{
                            opacity: sp > 0 ? 1 : 0,
                            clipPath: `inset(-6px ${(1 - sp) * 100}% -6px -4px)`,
                            fontSize: `${Math.round(17 * (action.scale ?? 1.1))}px`,
                          }}
                        >
                          <span
                            className={`text-[11px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                              isDark ? "bg-slate-800 text-slate-400" : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <div dangerouslySetInnerHTML={{ __html: renderKatexSafe(stepLatex) }} />
                          {note && (
                            <span
                              className={`text-xs font-hand px-2 py-0.5 rounded-lg shrink-0 ${
                                isDark
                                  ? "bg-amber-400/15 text-amber-200 border border-amber-400/30"
                                  : "bg-amber-50 text-amber-800 border border-amber-200"
                              }`}
                            >
                              ← {note}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              }

              if (action.op === "shape" && action.label) {
                const isContainer = containerShapeIds.has(item.id);
                return (
                  <div
                    key={`${item.id}-lbl`}
                    style={{
                      left: bounds.x + 14,
                      top: isContainer ? bounds.y + 6 : bounds.y + 12,
                      width: Math.max(40, bounds.w - 28),
                      height: isContainer ? 28 : Math.max(30, bounds.h - 24),
                      color: resolveInkColor(action.color, isDark, "ink"),
                      opacity: isEditingThis ? 0.12 : Math.max(0, (prog - 0.55) / 0.45),
                    }}
                    className={`absolute flex justify-center text-center font-hand font-bold whitespace-pre-wrap overflow-hidden px-1 ${
                      isContainer
                        ? "items-start text-[12px] tracking-wide"
                        : "items-center text-[15px] leading-snug"
                    }`}
                  >
                    {isContainer ? (
                      <span
                        className={`px-2 py-0.5 rounded-md ${
                          isDark
                            ? "bg-slate-900/90 text-slate-100"
                            : "bg-white/92 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                        }`}
                      >
                        {action.label}
                      </span>
                    ) : (
                      action.label
                    )}
                  </div>
                );
              }

              if (action.op === "arrow" && action.label) {
                const ep = resolveArrowEndpoints(action, currentPage.items);
                const mx = (ep.x1 + ep.x2) / 2;
                const my = (ep.y1 + ep.y2) / 2 + ((action.curve ?? 0) * 0.5 || -14);
                return (
                  <div
                    key={`${item.id}-lbl`}
                    style={{
                      left: mx,
                      top: my,
                      opacity: prog > 0.65 ? 1 : 0,
                      transform: "translate(-50%, -50%)",
                    }}
                    className={`absolute px-2 py-0.5 rounded-md text-xs font-hand font-bold whitespace-nowrap shadow-xs ${
                      isDark
                        ? "bg-slate-800/95 text-slate-100 border border-slate-600"
                        : "bg-white/95 text-slate-800 border border-slate-200"
                    }`}
                  >
                    {action.label}
                  </div>
                );
              }

              if (action.op === "axes" && action.title) {
                return (
                  <div
                    key={`${item.id}-title`}
                    style={{ left: bounds.x + 44, top: bounds.y + 8 }}
                    className={`absolute text-sm font-hand font-bold ${
                      isDark ? "text-slate-100" : "text-slate-900"
                    }`}
                  >
                    {action.title}
                  </div>
                );
              }

              if (action.op === "number_line" && action.title) {
                return (
                  <div
                    key={`${item.id}-nl-title`}
                    style={{ left: bounds.x + 24, top: bounds.y + 8 }}
                    className={`absolute text-base font-hand font-bold ${
                      isDark ? "text-slate-100" : "text-slate-900"
                    }`}
                  >
                    {action.title}
                  </div>
                );
              }

              if (action.op === "table") {
                const colBorder = isDark ? "border-slate-600" : "border-slate-300";
                return (
                  <div
                    key={item.id}
                    data-board-item-id={item.id}
                    style={{
                      left: bounds.x,
                      top: bounds.y,
                      width: bounds.w,
                      opacity: Math.min(1, prog * 2.5),
                    }}
                    className="absolute"
                  >
                    {action.title && (
                      <div
                        className={`text-sm font-hand font-bold mb-1.5 ${
                          isDark ? "text-slate-100" : "text-slate-900"
                        }`}
                      >
                        {action.title}
                      </div>
                    )}
                    <table
                      className={`w-full border-collapse text-sm font-hand rounded-lg overflow-hidden ${
                        isDark ? "bg-slate-900/80 text-slate-100" : "bg-white/95 text-slate-800"
                      }`}
                    >
                      <thead>
                        <tr className={isDark ? "bg-indigo-500/20" : "bg-indigo-50"}>
                          {action.headers.map((h, hi) => (
                            <th
                              key={hi}
                              className={`border ${colBorder} px-3 py-2 text-left font-bold`}
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {action.rows.map((row, ri) => {
                          const rowShow = prog >= (ri + 1) / (action.rows.length + 1);
                          return (
                            <tr
                              key={ri}
                              style={{
                                opacity: rowShow ? 1 : 0,
                                transition: prog < 1 ? "opacity 180ms" : undefined,
                              }}
                            >
                              {row.map((cell, ci) => (
                                <td key={ci} className={`border ${colBorder} px-3 py-1.5`}>
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              }

              if (action.op === "highlight" && action.label) {
                return (
                  <div
                    key={`${item.id}-hl-lbl`}
                    style={{
                      left: bounds.x + bounds.w + 8,
                      top: bounds.y + 4,
                      opacity: prog > 0.6 ? 1 : 0,
                    }}
                    className={`absolute px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap shadow-md ${
                      isDark ? "bg-rose-500 text-white" : "bg-rose-600 text-white"
                    }`}
                  >
                    {action.label}
                  </div>
                );
              }

              return null;
            })}

            {/* Selected Item Bounding Box + Resize Handle + Floating Action Bar */}
            {selectedItem && !isReplaying && !editingItemId && (() => {
              const b = getPreviewItemBounds(selectedItem);
              const canResize =
                selectedItem.action.op === "shape" ||
                selectedItem.action.op === "text" ||
                selectedItem.action.op === "axes" ||
                selectedItem.action.op === "number_line" ||
                selectedItem.action.op === "math";
              const canEdit = selectedItem.action.op !== "freehand";
              const canRecolor =
                selectedItem.action.op !== "axes" && selectedItem.action.op !== "number_line";
              const barTop = b.y > 54 ? b.y - 44 : b.y + b.h + 10;
              return (
                <div key={`sel-${selectedItem.id}`} className="pointer-events-none">
                  <div
                    style={{
                      left: b.x - 6,
                      top: b.y - 6,
                      width: b.w + 12,
                      height: b.h + 12,
                    }}
                    className="absolute rounded-xl border-2 border-indigo-500/80 bg-indigo-500/[0.03]"
                  />
                  {canResize && (
                    <button
                      type="button"
                      data-board-ui="true"
                      onPointerDown={handleResizePointerDown}
                      style={{ left: b.x + b.w + 1, top: b.y + b.h + 1 }}
                      title="Drag to resize"
                      aria-label="Resize element"
                      className="pointer-events-auto absolute w-3.5 h-3.5 rounded-full bg-white border-2 border-indigo-600 shadow cursor-nwse-resize"
                    />
                  )}
                  <div
                    data-board-ui="true"
                    style={{
                      left: Math.max(8, Math.min(BOARD_WIDTH - 270, b.x)),
                      top: Math.max(8, barTop),
                    }}
                    className="pointer-events-auto absolute z-30 flex items-center gap-1 px-2 py-1 rounded-xl bg-slate-900 text-white shadow-xl border border-white/10 text-[11px] font-semibold"
                  >
                    {canEdit && (
                      <button
                        type="button"
                        onClick={handleEditSelectedClick}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-white/15 cursor-pointer"
                        title="Edit text/content (Enter or double-click)"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCopySelectedClick}
                      className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
                      title="Copy (Cmd/Ctrl+C)"
                      aria-label="Copy element"
                    >
                      {copiedId === selectedItem.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleDuplicateSelectedClick}
                      className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
                      title="Duplicate (Cmd/Ctrl+D)"
                      aria-label="Duplicate element"
                    >
                      <CopyPlus className="w-3.5 h-3.5" />
                    </button>
                    {canRecolor && (
                      <div className="flex items-center gap-1 px-1 border-l border-white/15">
                        {INK_SWATCHES.slice(0, 5).map((sw) => (
                          <button
                            key={sw.key}
                            type="button"
                            onClick={() => recolorItem(selectedItem, sw.key)}
                            title={`Recolor ${sw.label}`}
                            className="w-3 h-3 rounded-full border border-white/40 cursor-pointer hover:scale-125 transition-transform"
                            style={{ backgroundColor: sw.light }}
                          />
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleDeleteSelectedClick}
                      className="p-1 rounded-lg hover:bg-rose-500/30 text-rose-300 cursor-pointer"
                      title="Delete (Backspace)"
                      aria-label="Delete element"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Inline Editor for Selected Element (supports native copy/cut/paste!) */}
            {editingItem && (() => {
              const a = editingItem.action;
              const b = editingItem.bounds;
              if (a.op === "title" || a.op === "text" || a.op === "shape") {
                return (
                  <textarea
                    ref={editAreaRef}
                    data-board-ui="true"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        commitItemEdit();
                      } else if (e.key === "Escape") {
                        setEditingItemId(null);
                      }
                    }}
                    onBlur={() => {
                      if (editBlurGuardRef.current) {
                        editAreaRef.current?.focus();
                        return;
                      }
                      commitItemEdit();
                    }}
                    placeholder={a.op === "shape" ? "Type inside shape…" : "Type text…"}
                    style={{
                      left: a.op === "shape" ? b.x + 12 : b.x - 4,
                      top: a.op === "shape" ? b.y + 12 : b.y - 4,
                      width: a.op === "shape" ? Math.max(100, b.w - 24) : Math.max(220, b.w + 24),
                      height: a.op === "shape" ? Math.max(54, b.h - 24) : Math.max(52, b.h + 18),
                      fontSize: a.op === "title" ? a.size ?? 28 : a.op === "shape" ? 15 : a.size ?? 20,
                      textAlign: a.op === "shape" ? "center" : "left",
                    }}
                    className="pointer-events-auto absolute z-40 px-2.5 py-1.5 rounded-xl border-2 border-indigo-500 bg-white/95 text-slate-900 font-hand shadow-xl outline-none resize select-text"
                  />
                );
              }
              return (
                <div
                  data-board-ui="true"
                  style={{
                    left: Math.max(16, Math.min(BOARD_WIDTH - 340, b.x)),
                    top: Math.max(16, Math.min(BOARD_HEIGHT - 220, b.y)),
                  }}
                  className="pointer-events-auto absolute z-40 w-80 p-3 rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col gap-2 text-slate-900 select-text"
                >
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                    <span className="capitalize">Edit {a.op.replace("_", " ")}</span>
                    <button
                      type="button"
                      onClick={() => setEditingItemId(null)}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {(a.op === "arrow" || a.op === "highlight" || a.op === "math" || a.op === "axes") && (
                    <>
                      {a.op === "axes" && (
                        <input
                          value={editExtra.title ?? ""}
                          onChange={(e) => setEditExtra({ ...editExtra, title: e.target.value })}
                          placeholder="Graph title"
                          className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-indigo-500"
                        />
                      )}
                      <input
                        autoFocus
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitItemEdit();
                          } else if (e.key === "Escape") {
                            setEditingItemId(null);
                          }
                        }}
                        placeholder={
                          a.op === "math"
                            ? "LaTeX formula"
                            : a.op === "axes"
                              ? "Functions (e.g. x^2, sin(x))"
                              : "Label text"
                        }
                        className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-indigo-500"
                      />
                    </>
                  )}
                  {a.op === "equation_steps" && (
                    <>
                      <input
                        value={editExtra.title ?? ""}
                        onChange={(e) => setEditExtra({ ...editExtra, title: e.target.value })}
                        placeholder="Title (optional)"
                        className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-indigo-500"
                      />
                      <textarea
                        autoFocus
                        rows={4}
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        placeholder="One LaTeX step per line"
                        className="p-2 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-indigo-500"
                      />
                    </>
                  )}
                  {a.op === "number_line" && (
                    <div className="space-y-2">
                      <input
                        autoFocus
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        placeholder="Number line title"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-indigo-500"
                      />
                      <div className="flex gap-2">
                        <input
                          value={editExtra.min ?? "-5"}
                          onChange={(e) => setEditExtra({ ...editExtra, min: e.target.value })}
                          placeholder="Min"
                          className="w-1/2 h-8 px-2 rounded-lg border border-slate-200 text-xs"
                        />
                        <input
                          value={editExtra.max ?? "5"}
                          onChange={(e) => setEditExtra({ ...editExtra, max: e.target.value })}
                          placeholder="Max"
                          className="w-1/2 h-8 px-2 rounded-lg border border-slate-200 text-xs"
                        />
                      </div>
                    </div>
                  )}
                  {a.op === "table" && (
                    <div className="space-y-1.5 max-h-52 overflow-auto">
                      <input
                        value={editExtra.title ?? ""}
                        onChange={(e) => setEditExtra({ ...editExtra, title: e.target.value })}
                        placeholder="Table title"
                        className="w-full h-7 px-2 rounded-lg border border-slate-200 text-xs"
                      />
                      <div className="flex gap-1">
                        {(editExtra.headers ?? []).map((h, ci) => (
                          <input
                            key={ci}
                            value={h}
                            onChange={(e) => {
                              const next = [...(editExtra.headers ?? [])];
                              next[ci] = e.target.value;
                              setEditExtra({ ...editExtra, headers: next });
                            }}
                            className="flex-1 min-w-0 h-7 px-1.5 rounded border border-indigo-200 bg-indigo-50/60 text-[11px] font-bold"
                          />
                        ))}
                      </div>
                      {(editExtra.rows ?? []).map((row, ri) => (
                        <div key={ri} className="flex gap-1">
                          {row.map((cell, ci) => (
                            <input
                              key={ci}
                              value={cell}
                              onChange={(e) => {
                                const nextRows = (editExtra.rows ?? []).map((r) => r.slice());
                                nextRows[ri][ci] = e.target.value;
                                setEditExtra({ ...editExtra, rows: nextRows });
                              }}
                              className="flex-1 min-w-0 h-7 px-1.5 rounded border border-slate-200 text-[11px]"
                            />
                          ))}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          const cols = (editExtra.headers ?? []).length || 1;
                          setEditExtra({
                            ...editExtra,
                            rows: [...(editExtra.rows ?? []), Array.from({ length: cols }, () => "")],
                          });
                        }}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                      >
                        + Add row
                      </button>
                    </div>
                  )}
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingItemId(null)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={commitItemEdit}
                      className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-semibold hover:bg-black cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Inline student text box (supports multiline paste!) */}
            {textDraft && (
              <textarea
                ref={textAreaRef}
                data-board-ui="true"
                rows={1}
                value={textDraft.value}
                onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    commitTextDraft();
                  } else if (e.key === "Escape") {
                    textDraftCommittedRef.current = true;
                    setTextDraft(null);
                  }
                }}
                onBlur={() => {
                  if (textBlurGuardRef.current) {
                    textAreaRef.current?.focus();
                    return;
                  }
                  commitTextDraft();
                }}
                placeholder="Type or paste text… (Enter to place)"
                style={{ left: textDraft.x, top: textDraft.y }}
                className="pointer-events-auto absolute z-40 px-2.5 py-1.5 rounded-xl border-2 border-indigo-500 bg-white text-slate-900 font-hand text-xl outline-none shadow-lg min-w-[230px] resize select-text"
              />
            )}
          </div>
        </div>

        {/* Clean monochrome blank-board state (no generic AI sparkle star) */}
        {(currentPage?.items.length ?? 0) === 0 && !textDraft && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-8">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center mb-3 border ${
                isDark
                  ? "bg-slate-800/80 border-slate-700 text-slate-300"
                  : "bg-slate-50 border-slate-200/90 text-slate-600"
              }`}
            >
              <PenLine className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p
              className={`text-sm font-semibold tracking-tight ${
                isDark ? "text-slate-100" : "text-slate-800"
              }`}
            >
              Whiteboard ready
            </p>
            <p
              className={`text-xs mt-1 max-w-sm leading-relaxed ${isDark ? "text-slate-400" : "text-slate-500"}`}
            >
              Ask a question to watch text, numbers, equations, graphs, and diagrams drawn live — or pick a pen above and sketch directly.
            </p>
          </div>
        )}
      </div>

      {/* Bottom Floating Bar: Pages + Step Replay Timeline + Zoom */}
      <div
        data-board-ui="true"
        className="absolute bottom-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none"
      >
        {/* Multi-page notebook controls */}
        <div className="pointer-events-auto flex items-center gap-1 px-2 py-1 rounded-2xl bg-white/92 backdrop-blur-md border border-slate-200/90 shadow-sm text-slate-700 text-[11px] font-bold">
          <button
            type="button"
            onClick={() =>
              setManualPageIdx((curr) =>
                Math.max(0, (curr ?? boardState.activePageIndex) - 1)
              )
            }
            disabled={boardState.activePageIndex <= 0}
            className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
            aria-label="Previous page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="px-1.5 tabular-nums">
            {boardState.activePageIndex + 1} / {boardState.pages.length}
          </span>
          <button
            type="button"
            onClick={() =>
              setManualPageIdx((curr) =>
                Math.min(boardState.pages.length - 1, (curr ?? boardState.activePageIndex) + 1)
              )
            }
            disabled={boardState.activePageIndex >= boardState.pages.length - 1}
            className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
            aria-label="Next page"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setManualPageIdx(null);
              onUserAction({ op: "new_page", title: `Page ${boardState.pages.length + 1}` });
            }}
            className="p-1 rounded-lg hover:bg-indigo-50 hover:text-indigo-600 cursor-pointer"
            title="New whiteboard page"
            aria-label="New whiteboard page"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Step Replay Timeline Player */}
        {envelopes.length > 0 && (
          <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-2xl bg-slate-900/92 text-white shadow-lg border border-white/10 backdrop-blur-md text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => stepReplayTo(activeCount - 1)}
              className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
              title="Step back"
              aria-label="Step back"
            >
              <Rewind className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleReplay}
              className="p-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 cursor-pointer"
              title={replayPlaying ? "Pause replay" : "Replay whiteboard steps"}
              aria-label={replayPlaying ? "Pause replay" : "Replay whiteboard steps"}
            >
              {replayPlaying ? (
                <Pause className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => stepReplayTo(activeCount + 1)}
              className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
              title="Step forward"
              aria-label="Step forward"
            >
              <FastForward className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={0}
              max={envelopes.length}
              value={activeCount}
              onChange={(e) => stepReplayTo(Number(e.target.value))}
              className="w-24 sm:w-32 accent-indigo-400 cursor-pointer"
              aria-label="Whiteboard step timeline"
            />
            <span className="tabular-nums text-[10px] text-slate-300 min-w-[38px] text-right">
              {activeCount}/{envelopes.length}
            </span>
            <button
              type="button"
              onClick={() => {
                const idx = SPEEDS.indexOf(replaySpeed as (typeof SPEEDS)[number]);
                setReplaySpeed(SPEEDS[(idx + 1) % SPEEDS.length]);
              }}
              className="px-1.5 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-mono cursor-pointer"
              title="Playback speed"
            >
              {replaySpeed}×
            </button>
            {isReplaying && (
              <button
                type="button"
                onClick={exitReplay}
                className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-[10px] font-bold cursor-pointer"
              >
                Live
              </button>
            )}
          </div>
        )}

        {/* Zoom & Scroll Section Controls */}
        <div className="pointer-events-auto relative flex items-center gap-1 px-2 py-1 rounded-2xl bg-white/92 backdrop-blur-md border border-slate-200/90 shadow-sm text-slate-700 text-[11px] font-bold">
          {chapters.length >= 2 && (
            <>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setChaptersOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg hover:bg-indigo-50 text-[10px] font-bold text-indigo-700 cursor-pointer"
                  title="Jump to a topic section"
                >
                  <Bookmark className="w-3 h-3" /> Topics ({chapters.length})
                </button>
                {chaptersOpen && (
                  <div className="absolute bottom-8 left-0 z-30 min-w-[210px] max-w-[260px] max-h-[240px] overflow-y-auto rounded-xl bg-white border border-slate-200 shadow-xl p-1.5 space-y-0.5">
                    {chapters.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => jumpToChapter(ch.bounds)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 truncate cursor-pointer"
                      >
                        <span className="font-mono text-[10px] text-slate-400 mr-1.5">
                          {ch.index}.
                        </span>
                        {ch.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="w-px h-3.5 bg-slate-200 mx-0.5" />
            </>
          )}
          {canvasSize.height > BOARD_HEIGHT + 40 && (
            <>
              <button
                type="button"
                onClick={scrollBoardToTop}
                className="px-1.5 py-0.5 rounded-lg hover:bg-slate-100 text-[10px] font-bold text-slate-600 cursor-pointer"
                title="Scroll to top section"
              >
                Top
              </button>
              <button
                type="button"
                onClick={scrollBoardToLatest}
                className="px-1.5 py-0.5 rounded-lg hover:bg-indigo-50 text-[10px] font-bold text-indigo-600 cursor-pointer"
                title="Jump to latest section"
              >
                Latest
              </button>
              <div className="w-px h-3.5 bg-slate-200 mx-0.5" />
            </>
          )}
          <button
            type="button"
            onClick={() =>
              setCamera((c) => ({ ...c, scale: Math.max(0.35, Number((c.scale - 0.15).toFixed(2))) }))
            }
            className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="tabular-nums min-w-[38px] text-center">
            {Math.round(camera.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setCamera((c) => ({ ...c, scale: Math.min(2.6, Number((c.scale + 0.15).toFixed(2))) }))
            }
            className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitCameraToBoard}
            className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
            title="Fit board to view"
            aria-label="Fit board"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
