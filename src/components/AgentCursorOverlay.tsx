"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  buildHumanArcControlPoints,
  computeBezierPoint,
  computeTravelDurationMs,
  easeInOutCubic,
  type CursorCommand,
  type CursorTool,
  type Point2D,
} from "@/lib/cursor";

export interface CursorTipState {
  /** Coordinates relative to the whiteboard stage container (px). */
  x: number;
  y: number;
  tool?: CursorTool;
  label?: string;
  active: boolean;
  click?: boolean;
}

export interface AgentCursorOverlayHandle {
  /** Imperatively drive the cursor at 60fps (zero parent React re-renders). */
  setDirectTip: (tip: CursorTipState) => void;
  /** Smoothly animate cursor to a semantic DOM anchor or percentage command. */
  moveTo: (cmd: CursorCommand) => void;
  hide: () => void;
}

interface AgentCursorOverlayProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
  command: CursorCommand | null;
}

function MacPointerSvg() {
  // Classic macOS arrow cursor — tip hotspot sits at exact (3, 2).
  return (
    <svg
      width="22"
      height="26"
      viewBox="0 0 22 26"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="block"
      style={{
        transform: "translate(-3px, -2px)",
        filter: "drop-shadow(0 2px 4px rgba(15, 23, 42, 0.28))",
      }}
    >
      <path
        d="M3 2L3 20.6L7.35 16.45L10.35 23.2L13.15 21.95L10.2 15.3L16.35 15.3L3 2Z"
        fill="#0f172a"
        stroke="#ffffff"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PenNibSvg({ accent = "#4f46e5" }: { accent?: string }) {
  // Sleek precision pen cursor — nib tip sits at exact (2, 22).
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="block"
      style={{
        transform: "translate(-2px, -22px)",
        filter: "drop-shadow(0 3px 6px rgba(15, 23, 42, 0.24))",
      }}
    >
      <path
        d="M3 21L6.5 20.1L19.4 7.2C20.2 6.4 20.2 5.1 19.4 4.3L19.2 4.1C18.4 3.3 17.1 3.3 16.3 4.1L3.4 17L3 21Z"
        fill="#0f172a"
        stroke="#ffffff"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M14.2 6.2L17.3 9.3" stroke={accent} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="3" cy="21" r="1.4" fill={accent} />
    </svg>
  );
}

function EraserSvg() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 22 22"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="block"
      style={{
        transform: "translate(-8px, -14px)",
        filter: "drop-shadow(0 2px 5px rgba(15, 23, 42, 0.22))",
      }}
    >
      <rect
        x="3"
        y="6"
        width="16"
        height="10"
        rx="3"
        transform="rotate(-32 11 11)"
        fill="#f43f5e"
        stroke="#ffffff"
        strokeWidth="1.6"
      />
      <path
        d="M6.5 14L10.5 17.5"
        stroke="#ffffff"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  );
}

function resolveDomAnchorPoint(
  stage: HTMLElement,
  cmd: CursorCommand
): Point2D | null {
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return null;

  const toLocal = (rect: DOMRect, fx = 0.5, fy = 0.5): Point2D => ({
    x: Math.max(16, Math.min(stageRect.width - 16, rect.left - stageRect.left + rect.width * fx)),
    y: Math.max(16, Math.min(stageRect.height - 16, rect.top - stageRect.top + rect.height * fy)),
  });

  if (cmd.targetId) {
    const escaped = CSS.escape ? CSS.escape(cmd.targetId) : cmd.targetId.replace(/"/g, '\\"');
    const el = stage.querySelector<HTMLElement>(`[data-board-item-id="${escaped}"]`);
    if (el) return toLocal(el.getBoundingClientRect(), 0.5, 0.5);
  }

  if (typeof cmd.line === "number" && cmd.line > 0) {
    const lineEl = stage.querySelector<HTMLElement>(`[data-code-line="${cmd.line}"]`);
    if (lineEl) return toLocal(lineEl.getBoundingClientRect(), 0.28, 0.5);
  }

  if (typeof cmd.optionIndex === "number" && cmd.optionIndex >= 0) {
    const optEl = stage.querySelector<HTMLElement>(`[data-quiz-option="${cmd.optionIndex}"]`);
    if (optEl) return toLocal(optEl.getBoundingClientRect(), 0.85, 0.5);
  }

  if (cmd.targetNode && cmd.targetNode.trim()) {
    const needle = cmd.targetNode.trim().toLowerCase();
    const candidates = stage.querySelectorAll<SVGGElement>(
      "svg g.node, svg g.actor, svg g.cluster, svg g.stateGroup"
    );
    for (const g of candidates) {
      const id = (g.id || "").toLowerCase();
      const text = (g.textContent || "").trim().toLowerCase();
      if (id.includes(needle) || text === needle || (needle.length >= 3 && text.includes(needle))) {
        return toLocal(g.getBoundingClientRect(), 0.5, 0.5);
      }
    }
  }

  if (typeof cmd.clientX === "number" && typeof cmd.clientY === "number") {
    return {
      x: Math.max(12, Math.min(stageRect.width - 12, cmd.clientX - stageRect.left)),
      y: Math.max(12, Math.min(stageRect.height - 12, cmd.clientY - stageRect.top)),
    };
  }

  if (typeof cmd.xPct === "number" && typeof cmd.yPct === "number") {
    return {
      x: (Math.min(96, Math.max(4, cmd.xPct)) / 100) * stageRect.width,
      y: (Math.min(94, Math.max(6, cmd.yPct)) / 100) * stageRect.height,
    };
  }

  return null;
}

const MAX_TRAIL_POINTS = 14;

const AgentCursorOverlay = forwardRef<AgentCursorOverlayHandle, AgentCursorOverlayProps>(
  function AgentCursorOverlay({ stageRef, command }, ref) {
    const cursorElRef = useRef<HTMLDivElement>(null);
    const trailPathRef = useRef<SVGPathElement>(null);
    const rippleElRef = useRef<HTMLDivElement>(null);

    const posRef = useRef<Point2D>({ x: 140, y: 140 });
    const trailRef = useRef<Point2D[]>([]);
    const rafRef = useRef<number | null>(null);
    const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const rippleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const mountedOnceRef = useRef(false);

    const [visible, setVisible] = useState(false);
    const [tool, setTool] = useState<CursorTool>("pointer");
    const [label, setLabel] = useState<string>("");

    const reducedMotionRef = useRef(false);
    useEffect(() => {
      if (typeof window !== "undefined" && window.matchMedia) {
        reducedMotionRef.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      }
    }, []);

    const writePositionToDom = useCallback((pt: Point2D, recordTrail = true) => {
      posRef.current = pt;
      if (cursorElRef.current) {
        cursorElRef.current.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0)`;
      }
      if (recordTrail && trailPathRef.current) {
        const list = trailRef.current;
        const last = list[list.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 3) {
          list.push(pt);
          if (list.length > MAX_TRAIL_POINTS) list.shift();
          if (list.length >= 2) {
            const d = list
              .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(" ");
            trailPathRef.current.setAttribute("d", d);
            trailPathRef.current.style.opacity = "0.28";
          }
        }
      }
    }, []);

    const fadeTrailSoon = useCallback(() => {
      if (trailPathRef.current) {
        trailPathRef.current.style.opacity = "0";
      }
      trailRef.current = [];
    }, []);

    const triggerRipple = useCallback((pt: Point2D) => {
      const el = rippleElRef.current;
      if (!el) return;
      el.style.left = `${pt.x.toFixed(1)}px`;
      el.style.top = `${pt.y.toFixed(1)}px`;
      el.classList.remove("synap-cursor-ripple-active");
      void el.offsetWidth;
      el.classList.add("synap-cursor-ripple-active");
      if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
      rippleTimerRef.current = setTimeout(() => {
        el.classList.remove("synap-cursor-ripple-active");
      }, 650);
    }, []);

    const scheduleAutoHide = useCallback(
      (delayMs = 1800) => {
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
        idleTimerRef.current = setTimeout(() => {
          fadeTrailSoon();
          setVisible(false);
          setLabel("");
        }, delayMs);
      },
      [fadeTrailSoon]
    );

    const stopMotion = useCallback(() => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    }, []);

    const hide = useCallback(() => {
      stopMotion();
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      fadeTrailSoon();
      setVisible(false);
      setLabel("");
    }, [stopMotion, fadeTrailSoon]);

    const moveTo = useCallback(
      (cmd: CursorCommand) => {
        if (cmd.hide) {
          hide();
          return;
        }
        const stage = stageRef.current;
        if (!stage) return;
        const target = resolveDomAnchorPoint(stage, cmd);
        if (!target) return;

        if (cmd.tool) setTool(cmd.tool);
        setLabel(typeof cmd.label === "string" ? cmd.label : "");
        setVisible(true);
        stopMotion();

        const stageRect = stage.getBoundingClientRect();
        if (!mountedOnceRef.current) {
          mountedOnceRef.current = true;
          posRef.current = { x: stageRect.width * 0.5, y: stageRect.height * 0.85 };
        }

        if (reducedMotionRef.current) {
          writePositionToDom(target, false);
          if (cmd.click) triggerRipple(target);
          scheduleAutoHide(2400);
          return;
        }

        const from = { ...posRef.current };
        const { c1, c2 } = buildHumanArcControlPoints(from, target);
        const duration = computeTravelDurationMs(from, target, cmd.durationMs);
        let startAt: number | null = null;

        const tick = (now: number) => {
          if (startAt === null) startAt = now;
          const rawT = Math.min(1, (now - startAt) / duration);
          const eased = easeInOutCubic(rawT);
          const pt = computeBezierPoint(from, c1, c2, target, eased);
          writePositionToDom(pt, true);
          if (rawT < 1) {
            rafRef.current = requestAnimationFrame(tick);
          } else {
            rafRef.current = null;
            if (cmd.click) triggerRipple(target);
            setTimeout(() => {
              if (rafRef.current === null && trailPathRef.current) {
                trailPathRef.current.style.opacity = "0";
                trailRef.current = [];
              }
            }, 220);
            scheduleAutoHide(2000);
          }
        };

        rafRef.current = requestAnimationFrame(tick);
      },
      [stageRef, hide, stopMotion, writePositionToDom, triggerRipple, scheduleAutoHide]
    );

    const setDirectTip = useCallback(
      (tip: CursorTipState) => {
        if (!tip.active) {
          scheduleAutoHide(1300);
          return;
        }
        stopMotion();
        mountedOnceRef.current = true;
        if (tip.tool) setTool(tip.tool);
        setLabel(typeof tip.label === "string" ? tip.label : "");
        setVisible(true);
        writePositionToDom({ x: tip.x, y: tip.y }, true);
        if (tip.click) triggerRipple({ x: tip.x, y: tip.y });
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      },
      [stopMotion, writePositionToDom, triggerRipple, scheduleAutoHide]
    );

    useImperativeHandle(ref, () => ({ setDirectTip, moveTo, hide }), [
      setDirectTip,
      moveTo,
      hide,
    ]);

    useEffect(() => {
      if (!command) return;
      const t = requestAnimationFrame(() => moveTo(command));
      return () => cancelAnimationFrame(t);
    }, [command, moveTo]);

    useEffect(() => {
      return () => {
        stopMotion();
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
        if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
      };
    }, [stopMotion]);

    const showLabel = Boolean(label && label.trim());

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden z-[35]"
      >
        {/* Subtle ink-free motion trail */}
        <svg className="absolute inset-0 w-full h-full overflow-visible">
          <defs>
            <linearGradient id="synap-cursor-trail-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#0f172a" stopOpacity="0" />
              <stop offset="100%" stopColor="#0f172a" stopOpacity="0.45" />
            </linearGradient>
          </defs>
          <path
            ref={trailPathRef}
            fill="none"
            stroke="url(#synap-cursor-trail-grad)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ opacity: 0, transition: "opacity 240ms ease-out" }}
          />
        </svg>

        {/* Crisp click ripple */}
        <div
          ref={rippleElRef}
          className="synap-cursor-ripple absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border border-slate-900/60 bg-slate-900/5 opacity-0 pointer-events-none"
        />

        {/* Authentic macOS pointer / precision pen nib */}
        <div
          ref={cursorElRef}
          className={`absolute top-0 left-0 will-change-transform transition-opacity duration-200 ${
            visible ? "opacity-100" : "opacity-0"
          }`}
          style={{ transform: "translate3d(140px, 140px, 0)" }}
        >
          <div className="relative">
            {tool === "pen" ? (
              <PenNibSvg accent="#4f46e5" />
            ) : tool === "highlighter" ? (
              <PenNibSvg accent="#eab308" />
            ) : tool === "eraser" ? (
              <EraserSvg />
            ) : (
              <MacPointerSvg />
            )}

            {showLabel && (
              <div
                className="absolute left-3.5 top-4 px-2 py-0.5 rounded-md bg-slate-900/90 text-white text-[10px] font-medium tracking-tight shadow-md border border-white/10 backdrop-blur-md whitespace-nowrap max-w-[160px] truncate"
              >
                {label}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);

export default AgentCursorOverlay;
