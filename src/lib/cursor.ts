export type CursorTool =
  | "pointer"
  | "pen"
  | "highlighter"
  | "eraser"
  | "typing"
  | "wrench"
  | "magnifier";

export interface CursorCommand {
  /** Normalized viewport percentages (0–100) relative to the whiteboard stage. */
  xPct?: number;
  yPct?: number;
  /** Exact screen-relative pixel coordinates override (e.g., from board stroke-tip or DOM anchor). */
  clientX?: number;
  clientY?: number;
  /** Semantic anchor target resolved against the live DOM. */
  targetId?: string;
  targetNode?: string;
  line?: number;
  optionIndex?: number;
  tool?: CursorTool;
  label?: string;
  click?: boolean;
  durationMs?: number;
  hide?: boolean;
  /** Monotonic trigger token so repeated moves to the same spot replay cleanly. */
  nonce?: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export function easeInOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

/**
 * Generates two cubic-Bezier control points that produce a gentle, natural human-like
 * arc between `from` and `to` rather than a robotic straight line.
 */
export function buildHumanArcControlPoints(
  from: Point2D,
  to: Point2D
): { c1: Point2D; c2: Point2D } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) {
    return { c1: from, c2: to };
  }
  const nx = -dy / dist;
  const ny = dx / dist;
  // Bow slightly perpendicular to the motion, capped so long moves stay elegant.
  const bow = Math.min(54, Math.max(10, dist * 0.14)) * (dx >= 0 ? -1 : 1);
  return {
    c1: {
      x: from.x + dx * 0.3 + nx * bow,
      y: from.y + dy * 0.3 + ny * bow,
    },
    c2: {
      x: from.x + dx * 0.72 + nx * (bow * 0.45),
      y: from.y + dy * 0.72 + ny * (bow * 0.45),
    },
  };
}

export function computeBezierPoint(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

export function computeTravelDurationMs(from: Point2D, to: Point2D, overrideMs?: number): number {
  if (typeof overrideMs === "number" && overrideMs > 0) {
    return Math.max(80, Math.min(2000, overrideMs));
  }
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  return Math.round(Math.max(220, Math.min(820, 180 + dist * 0.72)));
}
