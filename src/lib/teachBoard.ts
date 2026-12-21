import { z } from "zod";

export const BOARD_WIDTH = 1200;
export const BOARD_HEIGHT = 760;
export const BOARD_MARGIN_X = 64;
export const BOARD_MARGIN_TOP = 64;

export const BoardBackgroundEnum = z.enum(["plain", "dots", "grid", "lined", "chalkboard"]);
export type BoardBackground = z.infer<typeof BoardBackgroundEnum>;

export const InkFontEnum = z.enum(["hand", "clean", "mono"]);
export type InkFont = z.infer<typeof InkFontEnum>;

export const ShapeKindEnum = z.enum(["rect", "circle", "ellipse", "diamond", "triangle"]);
export type ShapeKind = z.infer<typeof ShapeKindEnum>;

export const HighlightStyleEnum = z.enum(["circle", "underline", "highlighter", "box", "bracket"]);
export type HighlightStyle = z.infer<typeof HighlightStyleEnum>;

const CoordOpt = z.number().finite().min(-2000).max(6000).optional();
const DimOpt = z.number().finite().min(12).max(2400).optional();
const ColorOpt = z.string().max(32).optional();
const IdOpt = z.string().max(64).optional();
const LayoutOpt = z.string().max(80).optional();

const PointTupleSchema = z.union([
  z.tuple([z.number().finite().min(-2000).max(6000), z.number().finite().min(-2000).max(6000)]),
  z.tuple([
    z.number().finite().min(-2000).max(6000),
    z.number().finite().min(-2000).max(6000),
    z.number().finite().min(0).max(1),
  ]),
]);

const PlotSpecSchema = z.object({
  expr: z.string().min(1).max(120),
  color: ColorOpt,
  label: z.string().max(48).optional(),
  dashed: z.boolean().optional(),
});

const AxisPointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  label: z.string().max(48).optional(),
  color: ColorOpt,
});

const NumberLinePointSchema = z.object({
  value: z.number().finite(),
  label: z.string().max(40).optional(),
  color: ColorOpt,
  open: z.boolean().optional(),
});

const NumberLineIntervalSchema = z.object({
  from: z.number().finite(),
  to: z.number().finite(),
  color: ColorOpt,
  fromOpen: z.boolean().optional(),
  toOpen: z.boolean().optional(),
});

export const BoardActionSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("title"),
    id: IdOpt,
    text: z.string().min(1).max(200),
    x: CoordOpt,
    y: CoordOpt,
    size: z.number().finite().min(16).max(64).optional(),
    color: ColorOpt,
    align: z.enum(["left", "center"]).optional(),
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("text"),
    id: IdOpt,
    text: z.string().min(1).max(1200),
    x: CoordOpt,
    y: CoordOpt,
    w: DimOpt,
    size: z.number().finite().min(12).max(48).optional(),
    color: ColorOpt,
    font: InkFontEnum.optional(),
    align: z.enum(["left", "center"]).optional(),
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("math"),
    id: IdOpt,
    latex: z.string().min(1).max(500),
    x: CoordOpt,
    y: CoordOpt,
    scale: z.number().finite().min(0.7).max(2.4).optional(),
    color: ColorOpt,
    box: z.boolean().optional(),
    label: z.string().max(120).optional(),
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("equation_steps"),
    id: IdOpt,
    title: z.string().max(140).optional(),
    steps: z.array(z.string().min(1).max(300)).min(1).max(10),
    annotations: z.array(z.string().max(120)).max(10).optional(),
    x: CoordOpt,
    y: CoordOpt,
    scale: z.number().finite().min(0.75).max(1.8).optional(),
    color: ColorOpt,
    alignEquals: z.boolean().optional(),
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("shape"),
    id: IdOpt,
    kind: ShapeKindEnum,
    x: CoordOpt,
    y: CoordOpt,
    w: DimOpt,
    h: DimOpt,
    label: z.string().max(180).optional(),
    color: ColorOpt,
    fill: z.string().max(32).optional(),
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("arrow"),
    id: IdOpt,
    from: z.string().max(64).optional(),
    to: z.string().max(64).optional(),
    x1: CoordOpt,
    y1: CoordOpt,
    x2: CoordOpt,
    y2: CoordOpt,
    label: z.string().max(80).optional(),
    curve: z.number().finite().min(-180).max(180).optional(),
    dashed: z.boolean().optional(),
    color: ColorOpt,
  }),
  z.object({
    op: z.literal("axes"),
    id: IdOpt,
    x: CoordOpt,
    y: CoordOpt,
    w: DimOpt,
    h: DimOpt,
    xMin: z.number().finite().optional(),
    xMax: z.number().finite().optional(),
    yMin: z.number().finite().optional(),
    yMax: z.number().finite().optional(),
    xLabel: z.string().max(32).optional(),
    yLabel: z.string().max(32).optional(),
    title: z.string().max(100).optional(),
    plots: z.array(PlotSpecSchema).max(6).optional(),
    points: z.array(AxisPointSchema).max(16).optional(),
    shade: z
      .object({
        expr: z.string().min(1).max(120),
        xFrom: z.number().finite(),
        xTo: z.number().finite(),
        color: ColorOpt,
      })
      .optional(),
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("number_line"),
    id: IdOpt,
    x: CoordOpt,
    y: CoordOpt,
    w: DimOpt,
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    step: z.number().finite().positive().optional(),
    title: z.string().max(100).optional(),
    points: z.array(NumberLinePointSchema).max(12).optional(),
    intervals: z.array(NumberLineIntervalSchema).max(8).optional(),
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("table"),
    id: IdOpt,
    x: CoordOpt,
    y: CoordOpt,
    headers: z.array(z.string().max(60)).min(1).max(8),
    rows: z.array(z.array(z.string().max(80)).max(8)).max(12),
    title: z.string().max(100).optional(),
    color: ColorOpt,
    layout: LayoutOpt,
  }),
  z.object({
    op: z.literal("freehand"),
    id: IdOpt,
    points: z.array(PointTupleSchema).min(2).max(600),
    color: ColorOpt,
    width: z.number().finite().min(1).max(40).optional(),
    tool: z.enum(["pen", "highlighter", "marker"]).optional(),
  }),
  z.object({
    op: z.literal("highlight"),
    id: IdOpt,
    targetId: z.string().max(64).optional(),
    x: CoordOpt,
    y: CoordOpt,
    w: DimOpt,
    h: DimOpt,
    style: HighlightStyleEnum.optional(),
    color: ColorOpt,
    label: z.string().max(120).optional(),
  }),
  z.object({
    op: z.literal("erase"),
    ids: z.array(z.string().max(64)).min(1).max(40),
  }),
  z.object({
    op: z.literal("clear"),
  }),
  z.object({
    op: z.literal("new_page"),
    title: z.string().max(100).optional(),
    background: BoardBackgroundEnum.optional(),
  }),
  z.object({
    op: z.literal("set_background"),
    background: BoardBackgroundEnum,
  }),
  z.object({
    op: z.literal("focus"),
    targetId: z.string().max(64).optional(),
    x: CoordOpt,
    y: CoordOpt,
    w: DimOpt,
    h: DimOpt,
    label: z.string().max(100).optional(),
  }),
]);

export type BoardAction = z.infer<typeof BoardActionSchema>;

/**
 * Flat, OpenAPI/Gemini-Live-safe tool parameter schema (zero oneOf/anyOf/tuples/const).
 * Gemini Live's BidiGenerateContentSetup rejects discriminated unions and tuple schemas
 * with WebSocket code 1007. Inside tool execution, pass each item through
 * `normalizeBoardToolAction()` which maps back to the strict `BoardActionSchema`.
 */
export const BoardActionToolItemSchema = z.object({
  op: z
    .enum([
      "title",
      "text",
      "math",
      "equation_steps",
      "shape",
      "arrow",
      "axes",
      "number_line",
      "table",
      "freehand",
      "highlight",
      "erase",
      "clear",
      "new_page",
      "set_background",
      "focus",
    ])
    .describe("Drawing operation type."),
  id: z.string().optional().describe("Short unique ID for linking arrows, layout anchors, highlights, or edits."),
  text: z.string().optional().describe("Heading or body text (for title/text ops)."),
  latex: z.string().optional().describe("LaTeX formula (for math op)."),
  title: z.string().optional().describe("Optional title (for equation_steps, axes, number_line, table, new_page)."),
  steps: z.array(z.string()).optional().describe("Ordered LaTeX steps (for equation_steps)."),
  annotations: z.array(z.string()).optional().describe("Optional short margin notes aligned with steps."),
  kind: ShapeKindEnum.optional().describe("Shape type (for shape op)."),
  label: z.string().optional().describe("Label text inside shape, on arrow, on highlight, or focus caption."),
  x: z.number().optional(),
  y: z.number().optional(),
  w: z.number().optional(),
  h: z.number().optional(),
  x1: z.number().optional(),
  y1: z.number().optional(),
  x2: z.number().optional(),
  y2: z.number().optional(),
  from: z.string().optional().describe("Source item ID (for arrow op)."),
  to: z.string().optional().describe("Target item ID (for arrow op)."),
  curve: z.number().optional().describe("Arrow bend amount in px (-180 to 180)."),
  dashed: z.boolean().optional(),
  size: z.number().optional().describe("Font size in px (for title/text)."),
  scale: z.number().optional().describe("Math scale factor (0.7 to 2.4)."),
  box: z.boolean().optional().describe("Draw subtle border around math formula."),
  font: InkFontEnum.optional(),
  align: z.enum(["left", "center"]).optional(),
  color: z.string().optional().describe("Ink color name (ink, indigo, blue, red, green, amber, purple, teal, gray) or #hex."),
  fill: z.string().optional().describe("Shape fill color name or 'none'."),
  layout: z.string().optional().describe("Auto-layout anchor: 'next_line', 'below:<id>', or 'right_of:<id>'."),
  xMin: z.number().optional(),
  xMax: z.number().optional(),
  yMin: z.number().optional(),
  yMax: z.number().optional(),
  xLabel: z.string().optional(),
  yLabel: z.string().optional(),
  plots: z
    .array(
      z.object({
        expr: z.string(),
        color: z.string().optional(),
        label: z.string().optional(),
        dashed: z.boolean().optional(),
      })
    )
    .optional()
    .describe("Function expressions to plot on axes, e.g. [{ expr: 'x^2 - 2', color: 'indigo' }]."),
  points: z
    .array(
      z.object({
        x: z.number().optional(),
        y: z.number().optional(),
        p: z.number().optional(),
        value: z.number().optional(),
        label: z.string().optional(),
        color: z.string().optional(),
        open: z.boolean().optional(),
      })
    )
    .optional()
    .describe("Points for freehand ({x,y,p?}), axes ({x,y,label?}), or number_line ({value,label?,open?})."),
  shadeExpr: z.string().optional().describe("Expression to shade under curve (for axes)."),
  shadeFrom: z.number().optional(),
  shadeTo: z.number().optional(),
  shadeColor: z.string().optional(),
  min: z.number().optional().describe("Number line minimum."),
  max: z.number().optional().describe("Number line maximum."),
  step: z.number().optional().describe("Number line tick step."),
  intervals: z
    .array(
      z.object({
        from: z.number(),
        to: z.number(),
        color: z.string().optional(),
        fromOpen: z.boolean().optional(),
        toOpen: z.boolean().optional(),
      })
    )
    .optional(),
  headers: z.array(z.string()).optional().describe("Table header cells."),
  rows: z.array(z.array(z.string())).optional().describe("Table body rows."),
  width: z.number().optional().describe("Stroke width for freehand."),
  tool: z.enum(["pen", "highlighter", "marker"]).optional(),
  targetId: z.string().optional().describe("Target item ID (for highlight or focus)."),
  style: HighlightStyleEnum.optional().describe("Highlight style (circle, underline, highlighter, box, bracket)."),
  ids: z.array(z.string()).optional().describe("Item IDs to erase (for erase op)."),
  background: BoardBackgroundEnum.optional().describe("Board surface (plain, dots, grid, lined, chalkboard)."),
});

export type BoardActionToolItem = z.infer<typeof BoardActionToolItemSchema>;

export function unescapeBoardNewlines(s: string): string {
  return s.replace(/\\r\\n|\\n/g, "\n");
}

export function normalizeBoardToolAction(raw: BoardActionToolItem): BoardAction | null {
  const cleanStr = (v?: string) => (typeof v === "string" ? unescapeBoardNewlines(v) : v);
  let candidate: Record<string, unknown>;
  switch (raw.op) {
    case "freehand": {
      const pts = (raw.points ?? [])
        .filter((pt) => typeof pt.x === "number" && typeof pt.y === "number")
        .map((pt) =>
          typeof pt.p === "number"
            ? ([pt.x!, pt.y!, Math.max(0, Math.min(1, pt.p))] as [number, number, number])
            : ([pt.x!, pt.y!] as [number, number])
        );
      candidate = {
        op: "freehand",
        id: raw.id,
        points: pts,
        color: raw.color,
        width: raw.width,
        tool: raw.tool,
      };
      break;
    }
    case "axes": {
      const pts = (raw.points ?? [])
        .filter((pt) => typeof pt.x === "number" && typeof pt.y === "number")
        .map((pt) => ({ x: pt.x!, y: pt.y!, label: cleanStr(pt.label), color: pt.color }));
      candidate = {
        op: "axes",
        id: raw.id,
        x: raw.x,
        y: raw.y,
        w: raw.w,
        h: raw.h,
        xMin: raw.xMin,
        xMax: raw.xMax,
        yMin: raw.yMin,
        yMax: raw.yMax,
        xLabel: raw.xLabel,
        yLabel: raw.yLabel,
        title: cleanStr(raw.title),
        plots: raw.plots,
        points: pts.length ? pts : undefined,
        shade:
          raw.shadeExpr && typeof raw.shadeFrom === "number" && typeof raw.shadeTo === "number"
            ? {
                expr: raw.shadeExpr,
                xFrom: raw.shadeFrom,
                xTo: raw.shadeTo,
                color: raw.shadeColor,
              }
            : undefined,
        layout: raw.layout,
      };
      break;
    }
    case "number_line": {
      const pts = (raw.points ?? [])
        .filter((pt) => typeof pt.value === "number")
        .map((pt) => ({
          value: pt.value!,
          label: cleanStr(pt.label),
          color: pt.color,
          open: pt.open,
        }));
      candidate = {
        op: "number_line",
        id: raw.id,
        x: raw.x,
        y: raw.y,
        w: raw.w,
        min: raw.min,
        max: raw.max,
        step: raw.step,
        title: cleanStr(raw.title),
        points: pts.length ? pts : undefined,
        intervals: raw.intervals,
        layout: raw.layout,
      };
      break;
    }
    case "shape":
      candidate = { ...raw, kind: raw.kind ?? "rect", label: cleanStr(raw.label) };
      break;
    case "title":
    case "text":
      candidate = { ...raw, text: cleanStr(raw.text) };
      break;
    case "arrow":
    case "highlight":
      candidate = { ...raw, label: cleanStr(raw.label) };
      break;
    case "set_background":
      candidate = { op: "set_background", background: raw.background ?? "plain" };
      break;
    default:
      candidate = { ...raw };
  }

  const parsed = BoardActionSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export interface BoardActionEnvelope {
  id: string;
  action: BoardAction;
  author: "ai" | "user";
  createdAt: number;
  spokenNote?: string;
}

export interface BoardBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoardItem {
  id: string;
  action: Exclude<
    BoardAction,
    { op: "erase" } | { op: "clear" } | { op: "new_page" } | { op: "set_background" } | { op: "focus" }
  >;
  bounds: BoardBounds;
  author: "ai" | "user";
  createdAt: number;
  /** Monotonic sequence for deterministic rendering order and animation triggers. */
  seq: number;
}

export interface BoardPage {
  id: string;
  title: string;
  background: BoardBackground;
  items: BoardItem[];
  flowY: number;
  /** Vertical origin offset applied to explicit AI coordinates in the active topic section (prevents cross-topic overlap). */
  sectionOffsetY?: number;
  /** Sequence number where the active topic section began. */
  sectionStartSeq?: number;
  /** Raw `y` of the current section's first explicit diagram shape (used to anchor siblings cleanly). */
  sectionAnchorRawY?: number | null;
}

export interface TeachBoardState {
  pages: BoardPage[];
  activePageIndex: number;
  focusTarget: { bounds: BoardBounds; label?: string; seq: number } | null;
  nextSeq: number;
}

const LIGHT_INK_MAP: Record<string, string> = {
  ink: "#0f172a",
  black: "#0f172a",
  slate: "#334155",
  blue: "#2563eb",
  indigo: "#4f46e5",
  red: "#dc2626",
  rose: "#e11d48",
  green: "#059669",
  emerald: "#059669",
  amber: "#d97706",
  orange: "#ea580c",
  purple: "#7c3aed",
  violet: "#7c3aed",
  teal: "#0d9488",
  cyan: "#0284c7",
  gray: "#64748b",
  grey: "#64748b",
  muted: "#64748b",
  yellow: "#eab308",
  white: "#f8fafc",
};

const DARK_INK_MAP: Record<string, string> = {
  ink: "#f1f5f9",
  black: "#f1f5f9",
  slate: "#cbd5e1",
  blue: "#60a5fa",
  indigo: "#a5b4fc",
  red: "#f87171",
  rose: "#fb7185",
  green: "#34d399",
  emerald: "#34d399",
  amber: "#fbbf24",
  orange: "#fb923c",
  purple: "#c4b5fd",
  violet: "#c4b5fd",
  teal: "#2dd4bf",
  cyan: "#38bdf8",
  gray: "#94a3b8",
  grey: "#94a3b8",
  muted: "#94a3b8",
  yellow: "#fde047",
  white: "#f8fafc",
};

const SAFE_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;

export function resolveInkColor(color: string | undefined, isDark: boolean, fallback = "ink"): string {
  const map = isDark ? DARK_INK_MAP : LIGHT_INK_MAP;
  if (!color || !color.trim()) return map[fallback] || map.ink;
  const trimmed = color.trim().toLowerCase();
  if (trimmed in map) return map[trimmed];
  if (SAFE_HEX_RE.test(trimmed)) return trimmed;
  return map[fallback] || map.ink;
}

export function resolveFillColor(fill: string | undefined, isDark: boolean): string {
  if (!fill || fill === "none" || fill === "transparent") return "none";
  const base = resolveInkColor(fill, isDark, "indigo");
  return isDark ? `${base}2e` : `${base}18`;
}

export function createEmptyBoardState(
  background: BoardBackground = "plain",
  title = "Page 1"
): TeachBoardState {
  return {
    pages: [
      {
        id: "page-1",
        title,
        background,
        items: [],
        flowY: BOARD_MARGIN_TOP,
        sectionOffsetY: 0,
        sectionStartSeq: 1,
        sectionAnchorRawY: null,
      },
    ],
    activePageIndex: 0,
    focusTarget: null,
    nextSeq: 1,
  };
}

function estimateTextBlock(text: string, fontSize: number, maxW: number): { w: number; h: number } {
  const charW = fontSize * 0.56;
  const lineH = fontSize * 1.48;
  const rawLines = text.split("\n");
  let lines = 0;
  let widest = 0;
  const maxChars = Math.max(12, Math.floor(maxW / charW));
  for (const rl of rawLines) {
    if (rl.length === 0) {
      lines += 1;
      continue;
    }
    const wrapped = Math.ceil(rl.length / maxChars);
    lines += wrapped;
    widest = Math.max(widest, Math.min(rl.length, maxChars) * charW);
  }
  return {
    w: Math.max(80, Math.min(maxW, Math.ceil(widest + 20))),
    h: Math.max(lineH + 8, Math.ceil(lines * lineH + 12)),
  };
}

function parseLayoutAnchor(
  layout: string | undefined,
  page: BoardPage
): { x?: number; y?: number } | null {
  if (!layout) return null;
  const t = layout.trim();
  if (t === "next_line") {
    return { x: BOARD_MARGIN_X, y: page.flowY };
  }
  const belowMatch = t.match(/^below:(.+)$/);
  if (belowMatch) {
    const ref = page.items.find((it) => it.id === belowMatch[1].trim());
    if (ref) return { x: ref.bounds.x, y: ref.bounds.y + ref.bounds.h + 26 };
  }
  const rightMatch = t.match(/^right_of:(.+)$/);
  if (rightMatch) {
    const ref = page.items.find((it) => it.id === rightMatch[1].trim());
    if (ref) return { x: ref.bounds.x + ref.bounds.w + 48, y: ref.bounds.y };
  }
  return null;
}

function computePointsBounds(points: Array<[number, number] | [number, number, number]>): BoardBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt[0] < minX) minX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] > maxY) maxY = pt[1];
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 40, h: 40 };
  return {
    x: minX,
    y: minY,
    w: Math.max(20, maxX - minX),
    h: Math.max(20, maxY - minY),
  };
}

export function getShapeAnchorPoint(from: BoardBounds, to: BoardBounds): { x: number; y: number } {
  const fx = from.x + from.w / 2;
  const fy = from.y + from.h / 2;
  const tx = to.x + to.w / 2;
  const ty = to.y + to.h / 2;
  const dx = tx - fx;
  const dy = ty - fy;
  if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) return { x: fx, y: fy };
  const hw = from.w / 2 + 6;
  const hh = from.h / 2 + 6;
  const scaleX = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity;
  const scaleY = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity;
  const s = Math.min(scaleX, scaleY);
  return { x: fx + dx * s, y: fy + dy * s };
}

export function resolveArrowEndpoints(
  action: Extract<BoardAction, { op: "arrow" }>,
  items: BoardItem[]
): { x1: number; y1: number; x2: number; y2: number } {
  const fromItem = action.from ? items.find((i) => i.id === action.from) : undefined;
  const toItem = action.to ? items.find((i) => i.id === action.to) : undefined;

  if (fromItem && toItem) {
    const start = getShapeAnchorPoint(fromItem.bounds, toItem.bounds);
    const end = getShapeAnchorPoint(toItem.bounds, fromItem.bounds);
    return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  }
  const x2 =
    action.x2 ?? (toItem ? toItem.bounds.x + toItem.bounds.w / 2 : (action.x1 ?? 160) + 140);
  const y2 = action.y2 ?? (toItem ? toItem.bounds.y + toItem.bounds.h / 2 : action.y1 ?? 160);
  const targetStub: BoardBounds = toItem ? toItem.bounds : { x: x2, y: y2, w: 0, h: 0 };
  if (fromItem) {
    const start = getShapeAnchorPoint(fromItem.bounds, targetStub);
    return { x1: start.x, y1: start.y, x2, y2 };
  }
  const x1 = action.x1 ?? 160;
  const y1 = action.y1 ?? 160;
  if (toItem) {
    const end = getShapeAnchorPoint(toItem.bounds, { x: x1, y: y1, w: 0, h: 0 });
    return { x1, y1, x2: end.x, y2: end.y };
  }
  return { x1, y1, x2, y2 };
}

export function computeActionBounds(
  action: Exclude<
    BoardAction,
    { op: "erase" } | { op: "clear" } | { op: "new_page" } | { op: "set_background" } | { op: "focus" }
  >,
  page: BoardPage
): BoardBounds {
  const anchor = "layout" in action ? parseLayoutAnchor(action.layout, page) : null;
  const autoX = anchor?.x ?? BOARD_MARGIN_X;
  const autoY = anchor?.y ?? page.flowY;

  switch (action.op) {
    case "title": {
      const size = action.size ?? 30;
      const est = estimateTextBlock(action.text, size, BOARD_WIDTH - BOARD_MARGIN_X * 2);
      const x = action.x ?? (action.align === "center" ? Math.max(BOARD_MARGIN_X, (BOARD_WIDTH - est.w) / 2) : autoX);
      const y = action.y ?? autoY;
      return { x, y, w: est.w, h: est.h };
    }
    case "text": {
      const size = action.size ?? 20;
      const maxW = action.w ?? Math.min(720, BOARD_WIDTH - autoX - BOARD_MARGIN_X);
      const est = estimateTextBlock(action.text, size, Math.max(160, maxW));
      const x = action.x ?? (action.align === "center" ? Math.max(BOARD_MARGIN_X, (BOARD_WIDTH - est.w) / 2) : autoX);
      const y = action.y ?? autoY;
      return { x, y, w: action.w ?? est.w, h: est.h };
    }
    case "math": {
      const scale = action.scale ?? 1.25;
      const estW = Math.min(920, Math.max(140, action.latex.length * 14 * scale + 48));
      const estH = Math.ceil(56 * scale + (action.label ? 28 : 0));
      return { x: action.x ?? autoX, y: action.y ?? autoY, w: estW, h: estH };
    }
    case "equation_steps": {
      const scale = action.scale ?? 1.1;
      const widest = Math.max(...action.steps.map((s) => s.length));
      const annExtra = action.annotations?.some(Boolean) ? 240 : 0;
      const w = Math.min(980, Math.max(260, widest * 13 * scale + annExtra + 64));
      const rowH = Math.ceil(54 * scale);
      const titleH = action.title ? 40 : 0;
      const h = titleH + action.steps.length * rowH + 24;
      return { x: action.x ?? autoX, y: action.y ?? autoY, w, h };
    }
    case "shape": {
      const w = action.w ?? (action.kind === "circle" ? 130 : 200);
      const h = action.h ?? (action.kind === "circle" ? w : 96);
      return { x: action.x ?? autoX, y: action.y ?? autoY, w, h };
    }
    case "arrow": {
      const ep = resolveArrowEndpoints(action, page.items);
      return {
        x: Math.min(ep.x1, ep.x2) - 10,
        y: Math.min(ep.y1, ep.y2) - 10,
        w: Math.max(20, Math.abs(ep.x2 - ep.x1) + 20),
        h: Math.max(20, Math.abs(ep.y2 - ep.y1) + 20),
      };
    }
    case "axes": {
      const w = action.w ?? 460;
      const h = action.h ?? 310;
      return { x: action.x ?? autoX, y: action.y ?? autoY, w, h };
    }
    case "number_line": {
      const w = action.w ?? 640;
      const h = action.title ? 128 : 96;
      return { x: action.x ?? autoX, y: action.y ?? autoY, w, h };
    }
    case "table": {
      const cols = action.headers.length;
      const w = Math.min(980, Math.max(260, cols * 140));
      const h = (action.title ? 34 : 0) + (action.rows.length + 1) * 42 + 12;
      return { x: action.x ?? autoX, y: action.y ?? autoY, w, h };
    }
    case "freehand": {
      return computePointsBounds(action.points);
    }
    case "highlight": {
      if (action.targetId) {
        const ref = page.items.find((it) => it.id === action.targetId);
        if (ref) {
          return {
            x: ref.bounds.x - 12,
            y: ref.bounds.y - 10,
            w: ref.bounds.w + 24,
            h: ref.bounds.h + 20,
          };
        }
      }
      return {
        x: action.x ?? 100,
        y: action.y ?? 100,
        w: action.w ?? 180,
        h: action.h ?? 64,
      };
    }
  }
}

function hasExplicitY(action: BoardAction): boolean {
  return "y" in action && typeof action.y === "number";
}

export function applyBoardAction(
  state: TeachBoardState,
  action: BoardAction,
  meta: { id?: string; author?: "ai" | "user"; createdAt?: number } = {}
): TeachBoardState {
  const author = meta.author ?? "ai";
  const createdAt = meta.createdAt ?? 0;
  const pages = state.pages.slice();
  const pageIdx = Math.min(Math.max(0, state.activePageIndex), Math.max(0, pages.length - 1));
  const current = pages[pageIdx] ?? {
    id: "page-1",
    title: "Page 1",
    background: "plain" as BoardBackground,
    items: [],
    flowY: BOARD_MARGIN_TOP,
  };

  if (action.op === "new_page") {
    const nextPage: BoardPage = {
      id: `page-${pages.length + 1}-${state.nextSeq}`,
      title: action.title?.trim() || `Page ${pages.length + 1}`,
      background: action.background ?? current.background,
      items: [],
      flowY: BOARD_MARGIN_TOP,
      sectionOffsetY: 0,
      sectionStartSeq: state.nextSeq + 1,
      sectionAnchorRawY: null,
    };
    return {
      pages: [...pages, nextPage],
      activePageIndex: pages.length,
      focusTarget: null,
      nextSeq: state.nextSeq + 1,
    };
  }

  if (action.op === "set_background") {
    pages[pageIdx] = { ...current, background: action.background };
    return { ...state, pages, nextSeq: state.nextSeq + 1 };
  }

  if (action.op === "clear") {
    pages[pageIdx] = {
      ...current,
      items: [],
      flowY: BOARD_MARGIN_TOP,
      sectionOffsetY: 0,
      sectionStartSeq: state.nextSeq + 1,
      sectionAnchorRawY: null,
    };
    return { ...state, pages, focusTarget: null, nextSeq: state.nextSeq + 1 };
  }

  if (action.op === "erase") {
    const idSet = new Set(action.ids);
    const remaining = current.items.filter((it) => !idSet.has(it.id));
    pages[pageIdx] = { ...current, items: remaining };
    return { ...state, pages, nextSeq: state.nextSeq + 1 };
  }

  if (action.op === "focus") {
    let bounds: BoardBounds | null = null;
    if (action.targetId) {
      const ref = current.items.find((it) => it.id === action.targetId);
      if (ref) bounds = ref.bounds;
    } else if (typeof action.x === "number" && typeof action.y === "number") {
      bounds = { x: action.x, y: action.y, w: action.w ?? 260, h: action.h ?? 160 };
    }
    return {
      ...state,
      focusTarget: bounds ? { bounds, label: action.label, seq: state.nextSeq } : null,
      nextSeq: state.nextSeq + 1,
    };
  }

  const rawCleanAction =
    action.op === "title" || action.op === "text"
      ? { ...action, text: unescapeBoardNewlines(action.text) }
      : (action.op === "shape" || action.op === "arrow" || action.op === "highlight") && action.label
        ? { ...action, label: unescapeBoardNewlines(action.label) }
        : action;
  const itemId =
    ("id" in rawCleanAction && rawCleanAction.id?.trim()) ||
    meta.id ||
    `${rawCleanAction.op}-${state.nextSeq}`;

  // Replace existing item when agent or user reuses the same explicit id (clean in-place edits).
  // Preserve original `seq` so Rough.js hatch seeds do not jitter on drag/edit, and keep `flowY`.
  const existingIdx = current.items.findIndex((it) => it.id === itemId);
  if (existingIdx >= 0) {
    const bounds = computeActionBounds(rawCleanAction, current);
    const nextItems = current.items.slice();
    nextItems[existingIdx] = {
      id: itemId,
      action: rawCleanAction,
      bounds,
      author,
      createdAt,
      seq: current.items[existingIdx].seq,
    };
    pages[pageIdx] = {
      ...current,
      items: nextItems,
    };
    return {
      pages,
      activePageIndex: pageIdx,
      focusTarget: state.focusTarget,
      nextSeq: state.nextSeq,
    };
  }

  // Collision-free multi-topic sectioning for AI drawings:
  // When the AI starts a new `title` on a non-empty page, start a clean vertical section below ALL previous items.
  // Subsequent explicit coordinates in that section shift cleanly by `sectionOffsetY` so new diagrams
  // (even when the LLM emits hardcoded `y: 180`!) NEVER pile on top of earlier topics like Dijkstra!
  let nextSectionOffsetY = current.sectionOffsetY ?? 0;
  let nextSectionStartSeq = current.sectionStartSeq ?? 1;
  let nextSectionAnchorRawY = current.sectionAnchorRawY ?? null;
  let effectivePageFlowY = current.flowY;
  let cleanAction = rawCleanAction;

  const pageMaxBottom = current.items.reduce(
    (max, it) => Math.max(max, it.bounds.y + it.bounds.h),
    BOARD_MARGIN_TOP
  );
  const existingBoundsBeforeSection = (startSeq: number) =>
    current.items.filter((it) => it.seq < startSeq).map((it) => it.bounds);

  const rectsOverlap = (a: BoardBounds, b: BoardBounds, pad = 16) =>
    a.x < b.x + b.w + pad &&
    a.x + a.w + pad > b.x &&
    a.y < b.y + b.h + pad &&
    a.y + a.h + pad > b.y;

  if (author === "ai" && cleanAction.op === "title" && current.items.length > 0) {
    // Only start a new section when the title isn't literally stacked right above an empty section.
    const hasDrawingsInCurr = current.items.some((it) => it.seq >= nextSectionStartSeq);
    if (hasDrawingsInCurr) {
      const sectionTop = Math.round(pageMaxBottom + 88);
      nextSectionStartSeq = state.nextSeq;
      nextSectionOffsetY = sectionTop - BOARD_MARGIN_TOP;
      nextSectionAnchorRawY = null;
      effectivePageFlowY = sectionTop;
      cleanAction = {
        ...cleanAction,
        x: cleanAction.x ?? BOARD_MARGIN_X,
        y: sectionTop,
        layout: undefined,
      };
    }
  } else if (
    author === "ai" &&
    cleanAction.op !== "arrow" &&
    cleanAction.op !== "highlight" &&
    cleanAction.op !== "freehand" &&
    !("layout" in cleanAction && cleanAction.layout)
  ) {
    if (hasExplicitY(cleanAction) && "y" in cleanAction && typeof cleanAction.y === "number") {
      // Shift explicit coordinates into the active section's vertical band.
      const shiftedY = cleanAction.y + nextSectionOffsetY;
      const candidateAction = { ...cleanAction, y: shiftedY };
      const candidateBounds = computeActionBounds(candidateAction, {
        ...current,
        flowY: effectivePageFlowY,
      });
      const prevSectionBounds = existingBoundsBeforeSection(nextSectionStartSeq);
      const hitsPrevSection = prevSectionBounds.some((rb) => rectsOverlap(candidateBounds, rb, 18));

      // Also guard against same-page collision with earlier unrelated topics when no title was emitted first.
      const hitsTitleInCurr = current.items.some(
        (it) =>
          it.seq >= nextSectionStartSeq &&
          it.action.op === "title" &&
          rectsOverlap(candidateBounds, it.bounds, 10)
      );

      if (hitsPrevSection) {
        const anchor = nextSectionAnchorRawY ?? cleanAction.y;
        const delta = Math.max(0, Math.round(pageMaxBottom + 88 - anchor));
        nextSectionOffsetY = Math.max(nextSectionOffsetY, delta);
        nextSectionAnchorRawY = anchor;
        cleanAction = { ...cleanAction, y: cleanAction.y + nextSectionOffsetY };
      } else if (hitsTitleInCurr) {
        const titleBottom = current.items
          .filter((it) => it.seq >= nextSectionStartSeq && it.action.op === "title")
          .reduce((m, it) => Math.max(m, it.bounds.y + it.bounds.h), effectivePageFlowY);
        const shiftPastTitle = Math.max(0, Math.round(titleBottom + 28 - shiftedY));
        nextSectionOffsetY += shiftPastTitle;
        cleanAction = { ...cleanAction, y: cleanAction.y + nextSectionOffsetY };
      } else {
        if (nextSectionAnchorRawY === null) nextSectionAnchorRawY = cleanAction.y;
        cleanAction = candidateAction;
      }
    }
  } else if (
    author === "ai" &&
    cleanAction.op === "arrow" &&
    !cleanAction.from &&
    !cleanAction.to &&
    typeof cleanAction.y1 === "number" &&
    typeof cleanAction.y2 === "number" &&
    nextSectionOffsetY > 0
  ) {
    cleanAction = {
      ...cleanAction,
      y1: cleanAction.y1 + nextSectionOffsetY,
      y2: cleanAction.y2 + nextSectionOffsetY,
    };
  } else if (
    author === "ai" &&
    cleanAction.op === "freehand" &&
    nextSectionOffsetY > 0
  ) {
    cleanAction = {
      ...cleanAction,
      points: cleanAction.points.map((pt) =>
        pt.length === 3
          ? ([pt[0], pt[1] + nextSectionOffsetY, pt[2]] as [number, number, number])
          : ([pt[0], pt[1] + nextSectionOffsetY] as [number, number])
      ),
    };
  }

  const bounds = computeActionBounds(cleanAction, {
    ...current,
    flowY: effectivePageFlowY,
  });
  const newItem: BoardItem = {
    id: itemId,
    action: cleanAction,
    bounds,
    author,
    createdAt,
    seq: state.nextSeq,
  };

  const nextItems = current.items.slice();
  nextItems.push(newItem);

  // Smarter nested container fit:
  // When an AI shape clearly sits inside/over a larger earlier AI container shape in the same section
  // (e.g. a "Cat" circle poking slightly out of a "Steel Chamber" box), expand the container outward
  // with clean padding so the inner shape sits inside instead of slicing across the border.
  if (author === "ai" && newItem.action.op === "shape") {
    const inner = newItem.bounds;
    const innerArea = inner.w * inner.h;
    const innerCx = inner.x + inner.w / 2;
    const innerCy = inner.y + inner.h / 2;
    const pad = 18;
    const topLabelPad = 36;

    for (let i = 0; i < nextItems.length - 1; i++) {
      const candidate = nextItems[i];
      if (candidate.seq < nextSectionStartSeq) continue;
      if (candidate.action.op !== "shape") continue;
      const outer = candidate.bounds;
      const outerArea = outer.w * outer.h;
      if (outerArea <= innerArea * 1.15) continue;

      const ox1 = Math.max(outer.x, inner.x);
      const oy1 = Math.max(outer.y, inner.y);
      const ox2 = Math.min(outer.x + outer.w, inner.x + inner.w);
      const oy2 = Math.min(outer.y + outer.h, inner.y + inner.h);
      const overlapArea = ox2 > ox1 && oy2 > oy1 ? (ox2 - ox1) * (oy2 - oy1) : 0;
      const centerInside =
        innerCx >= outer.x && innerCx <= outer.x + outer.w && innerCy >= outer.y && innerCy <= outer.y + outer.h;
      if (!centerInside && overlapArea < innerArea * 0.35) continue;

      // Only expand if the inner shape actually pokes past any edge (never distort already-nested concentric layers!).
      const reqLeft = Math.min(outer.x, inner.x - pad);
      const reqTop = Math.min(outer.y, inner.y - (candidate.action.label ? topLabelPad : pad));
      const reqRight = Math.max(outer.x + outer.w, inner.x + inner.w + pad);
      const reqBottom = Math.max(outer.y + outer.h, inner.y + inner.h + pad);
      if (
        reqLeft < outer.x ||
        reqTop < outer.y ||
        reqRight > outer.x + outer.w ||
        reqBottom > outer.y + outer.h
      ) {
        const nextW = Math.round(reqRight - reqLeft);
        const nextH = Math.round(reqBottom - reqTop);
        const nextX = Math.round(reqLeft);
        const nextY = Math.round(reqTop);
        const updatedAction: BoardAction = {
          ...candidate.action,
          x: nextX,
          y: nextY,
          w: nextW,
          h: nextH,
        };
        nextItems[i] = {
          ...candidate,
          action: updatedAction,
          bounds: { x: nextX, y: nextY, w: nextW, h: nextH },
        };
      }
      break;
    }
  }

  // Advance auto-layout cursor for non-overlay elements so consecutive items stack cleanly.
  let nextFlowY = effectivePageFlowY;
  if (cleanAction.op !== "arrow" && cleanAction.op !== "highlight" && cleanAction.op !== "freehand") {
    const candidate = bounds.y + bounds.h + 26;
    if (!hasExplicitY(cleanAction) || candidate > nextFlowY) {
      nextFlowY = Math.max(nextFlowY, candidate);
    }
  }

  pages[pageIdx] = {
    ...current,
    items: nextItems,
    flowY: nextFlowY,
    sectionOffsetY: nextSectionOffsetY,
    sectionStartSeq: nextSectionStartSeq,
    sectionAnchorRawY: nextSectionAnchorRawY,
  };

  return {
    pages,
    activePageIndex: pageIdx,
    focusTarget: state.focusTarget,
    nextSeq: state.nextSeq + 1,
  };
}

export type DrawableBoardAction = Exclude<
  BoardAction,
  { op: "erase" } | { op: "clear" } | { op: "new_page" } | { op: "set_background" } | { op: "focus" }
>;

/**
 * Translate any board item by (dx, dy) in logical coordinates, preserving its ID
 * so linked arrows stay attached to moved shapes.
 */
export function translateBoardAction(
  item: BoardItem,
  dx: number,
  dy: number,
  allItems: BoardItem[] = []
): DrawableBoardAction {
  const rx = (v: number) => Math.max(-1800, Math.min(5800, Math.round(v)));
  const a = item.action;
  switch (a.op) {
    case "freehand": {
      const movedPts = a.points.map((pt) =>
        pt.length === 3
          ? ([rx(pt[0] + dx), rx(pt[1] + dy), pt[2]] as [number, number, number])
          : ([rx(pt[0] + dx), rx(pt[1] + dy)] as [number, number])
      );
      return { ...a, id: item.id, points: movedPts };
    }
    case "arrow": {
      const ep = resolveArrowEndpoints(a, allItems);
      return {
        ...a,
        id: item.id,
        from: undefined,
        to: undefined,
        x1: rx(ep.x1 + dx),
        y1: rx(ep.y1 + dy),
        x2: rx(ep.x2 + dx),
        y2: rx(ep.y2 + dy),
      };
    }
    case "highlight": {
      return {
        ...a,
        id: item.id,
        targetId: undefined,
        x: rx(item.bounds.x + dx),
        y: rx(item.bounds.y + dy),
        w: Math.max(12, Math.round(item.bounds.w)),
        h: Math.max(12, Math.round(item.bounds.h)),
      };
    }
    case "title":
    case "text":
    case "math":
    case "equation_steps":
    case "shape":
    case "axes":
    case "number_line":
    case "table": {
      return {
        ...a,
        id: item.id,
        x: rx(item.bounds.x + dx),
        y: rx(item.bounds.y + dy),
        layout: undefined,
      };
    }
  }
}

/**
 * Duplicate a board item with a new explicit ID, shifted by (dx, dy).
 */
export function cloneBoardAction(
  item: BoardItem,
  newId: string,
  dx = 28,
  dy = 28,
  allItems: BoardItem[] = []
): DrawableBoardAction {
  const moved = translateBoardAction(item, dx, dy, allItems);
  return { ...moved, id: newId };
}

/**
 * Extract readable plain text for system clipboard copy (`Cmd/Ctrl+C`).
 */
export function getItemCopyText(item: BoardItem): string {
  const a = item.action;
  switch (a.op) {
    case "title":
    case "text":
      return a.text;
    case "math":
      return a.latex;
    case "equation_steps":
      return [a.title, ...a.steps].filter(Boolean).join("\n");
    case "shape":
      return a.label || a.kind;
    case "arrow":
      return a.label || "->";
    case "axes":
      return [a.title, ...(a.plots ?? []).map((p) => p.expr)].filter(Boolean).join("\n");
    case "number_line":
      return a.title || `[${a.min ?? -5}, ${a.max ?? 5}]`;
    case "table":
      return [a.headers.join("\t"), ...a.rows.map((r) => r.join("\t"))].join("\n");
    case "highlight":
      return a.label || "";
    case "freehand":
      return "";
  }
}

export interface BoardChapter {
  id: string;
  title: string;
  index: number;
  bounds: BoardBounds;
}

/** Extracts topic chapters in reading order from `title` elements on a whiteboard page. */
export function extractBoardChapters(page: BoardPage | undefined): BoardChapter[] {
  if (!page) return [];
  const chapters: BoardChapter[] = [];
  for (const item of page.items) {
    if (item.action.op === "title" && item.action.text.trim()) {
      chapters.push({
        id: item.id,
        title: item.action.text.trim(),
        index: chapters.length + 1,
        bounds: item.bounds,
      });
    }
  }
  return chapters
    .sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x)
    .map((c, idx) => ({ ...c, index: idx + 1 }));
}

export function replayBoardActions(
  envelopes: BoardActionEnvelope[],
  upToCount?: number,
  initialBackground: BoardBackground = "plain"
): TeachBoardState {
  const limit =
    typeof upToCount === "number"
      ? Math.max(0, Math.min(envelopes.length, upToCount))
      : envelopes.length;
  let state = createEmptyBoardState(initialBackground);
  for (let i = 0; i < limit; i++) {
    const env = envelopes[i];
    if (!env) continue;
    state = applyBoardAction(state, env.action, {
      id: env.id,
      author: env.author,
      createdAt: env.createdAt,
    });
  }
  return state;
}

export function summarizeBoardForAgent(state: TeachBoardState): string {
  const page = state.pages[state.activePageIndex];
  if (!page) return "Plain whiteboard is empty.";
  const lines: string[] = [
    `Page ${state.activePageIndex + 1}/${state.pages.length} ("${page.title}", background: ${page.background}, next auto y≈${Math.round(page.flowY)})`,
  ];
  if (page.items.length === 0) {
    lines.push("No items on this page yet.");
    return lines.join("\n");
  }
  const items = page.items.slice(-36);
  for (const it of items) {
    const b = it.bounds;
    const pos = `(${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)})`;
    const who = it.author === "user" ? "[STUDENT]" : "[AI]";
    switch (it.action.op) {
      case "title":
      case "text":
        lines.push(`- ${it.id} ${who} ${it.action.op} ${pos}: "${it.action.text.slice(0, 80)}"`);
        break;
      case "math":
        lines.push(`- ${it.id} ${who} math ${pos}: ${it.action.latex.slice(0, 80)}`);
        break;
      case "equation_steps":
        lines.push(
          `- ${it.id} ${who} equation_steps ${pos}: ${it.action.steps.length} steps (${it.action.steps[0]?.slice(0, 40)} …)`
        );
        break;
      case "shape":
        lines.push(
          `- ${it.id} ${who} ${it.action.kind} ${pos}${it.action.label ? `: "${it.action.label.slice(0, 50)}"` : ""}`
        );
        break;
      case "arrow":
        lines.push(
          `- ${it.id} ${who} arrow ${it.action.from || "?"} -> ${it.action.to || "?"}${it.action.label ? ` ("${it.action.label}")` : ""}`
        );
        break;
      case "axes":
        lines.push(
          `- ${it.id} ${who} axes ${pos}: plots=${it.action.plots?.map((p) => p.expr).join(", ") || "none"}`
        );
        break;
      case "number_line":
        lines.push(
          `- ${it.id} ${who} number_line ${pos}: [${it.action.min ?? -5}, ${it.action.max ?? 5}]`
        );
        break;
      case "table":
        lines.push(
          `- ${it.id} ${who} table ${pos}: headers=${it.action.headers.join("|")} (${it.action.rows.length} rows)`
        );
        break;
      case "freehand":
        lines.push(`- ${it.id} ${who} ${it.action.tool || "pen"} stroke ${pos}`);
        break;
      case "highlight":
        lines.push(
          `- ${it.id} ${who} highlight(${it.action.style || "circle"}) on ${it.action.targetId || pos}${it.action.label ? `: "${it.action.label}"` : ""}`
        );
        break;
    }
  }
  if (page.items.length > items.length) {
    lines.push(`... (${page.items.length - items.length} earlier item(s) omitted)`);
  }
  return lines.join("\n");
}

/* ============================================================================
 * Safe Recursive-Descent Math Expression Evaluator (zero eval / zero Function)
 * Supports: + - * / ^, unary +/-, parens, implicit mul (2x, 2sin(x)), x, pi, e,
 *           sin cos tan asin acos atan sqrt abs log ln exp floor ceil round
 * ========================================================================== */

type Token =
  | { type: "num"; value: number }
  | { type: "ident"; value: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" };

const MATH_FUNCS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  log: (v) => Math.log10(v),
  ln: Math.log,
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};

function tokenizeMath(raw: string): Token[] | null {
  const s = raw.replace(/π/g, "pi").replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  const out: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let dots = 0;
      while (j < s.length && /[0-9.]/.test(s[j])) {
        if (s[j] === ".") dots += 1;
        if (dots > 1) return null;
        j += 1;
      }
      const num = Number(s.slice(i, j));
      if (!Number.isFinite(num)) return null;
      out.push({ type: "num", value: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-zA-Z]/.test(s[j])) j += 1;
      out.push({ type: "ident", value: s.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^") {
      out.push({ type: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "(") {
      out.push({ type: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      out.push({ type: "rparen" });
      i += 1;
      continue;
    }
    return null;
  }

  // Insert implicit multiplication tokens for `2x`, `2(x+1)`, `)x`, `)(`, `x(x+1)` (but not `sin(x)`).
  const expanded: Token[] = [];
  for (let idx = 0; idx < out.length; idx++) {
    const curr = out[idx];
    const prev = expanded[expanded.length - 1];
    if (prev) {
      const prevEndsValue =
        prev.type === "num" ||
        prev.type === "rparen" ||
        (prev.type === "ident" && !(prev.value in MATH_FUNCS));
      const currStartsValue = curr.type === "num" || curr.type === "ident" || curr.type === "lparen";
      if (prevEndsValue && currStartsValue) {
        expanded.push({ type: "op", value: "*" });
      }
    }
    expanded.push(curr);
  }
  return expanded;
}

export function compileMathExpr(rawExpr: string): ((x: number) => number | null) | null {
  const cleaned = rawExpr.trim().replace(/^y\s*=\s*/i, "").replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, "");
  if (!cleaned || cleaned.length > 120) return null;
  const tokens = tokenizeMath(cleaned);
  if (!tokens || tokens.length === 0) return null;

  // Reject unknown identifiers or empty parentheses up front so bad expressions fail at compile time.
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === "ident") {
      if (tok.value !== "x" && tok.value !== "pi" && tok.value !== "e" && !(tok.value in MATH_FUNCS)) {
        return null;
      }
      if (tok.value in MATH_FUNCS && tokens[i + 1]?.type !== "lparen") {
        return null;
      }
    }
    if (tok.type === "lparen" && tokens[i + 1]?.type === "rparen") {
      return null;
    }
  }

  return (xVal: number): number | null => {
    let pos = 0;

    const parseAdd = (): number => {
      let left = parseMul();
      while (pos < tokens.length) {
        const tok = tokens[pos];
        if (tok.type === "op" && (tok.value === "+" || tok.value === "-")) {
          pos += 1;
          const right = parseMul();
          left = tok.value === "+" ? left + right : left - right;
        } else {
          break;
        }
      }
      return left;
    };

    const parseMul = (): number => {
      let left = parseUnary();
      while (pos < tokens.length) {
        const tok = tokens[pos];
        if (tok.type === "op" && (tok.value === "*" || tok.value === "/")) {
          pos += 1;
          const right = parseUnary();
          left = tok.value === "*" ? left * right : left / right;
        } else {
          break;
        }
      }
      return left;
    };

    const parseUnary = (): number => {
      const tok = tokens[pos];
      if (tok && tok.type === "op" && (tok.value === "+" || tok.value === "-")) {
        pos += 1;
        const val = parseUnary();
        return tok.value === "-" ? -val : val;
      }
      return parsePower();
    };

    const parsePower = (): number => {
      const base = parsePrimary();
      const tok = tokens[pos];
      if (tok && tok.type === "op" && tok.value === "^") {
        pos += 1;
        const exp = parseUnary(); // right-associative, supports 2^-x
        return Math.pow(base, exp);
      }
      return base;
    };

    const parsePrimary = (): number => {
      const tok = tokens[pos];
      if (!tok) return NaN;
      if (tok.type === "num") {
        pos += 1;
        return tok.value;
      }
      if (tok.type === "ident") {
        pos += 1;
        if (tok.value === "x") return xVal;
        if (tok.value === "pi") return Math.PI;
        if (tok.value === "e") return Math.E;
        const fn = MATH_FUNCS[tok.value];
        if (fn && tokens[pos]?.type === "lparen") {
          pos += 1;
          const arg = parseAdd();
          if (tokens[pos]?.type !== "rparen") return NaN;
          pos += 1;
          return fn(arg);
        }
        return NaN;
      }
      if (tok.type === "lparen") {
        pos += 1;
        const val = parseAdd();
        if (tokens[pos]?.type !== "rparen") return NaN;
        pos += 1;
        return val;
      }
      return NaN;
    };

    const result = parseAdd();
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return result;
  };
}
