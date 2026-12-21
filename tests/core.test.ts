import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  _resetRateLimitBuckets,
  checkRateLimitKey,
  isSameOrigin,
  publicErrorMessage,
  sanitizeFilename,
} from "../src/lib/security";
import {
  createSessionToken,
  hashPassword,
  verifyPassword,
  verifySessionToken,
} from "../src/lib/auth";
import { computeStudyAnalytics, formatLocalDateKey } from "../src/lib/analytics";
import { wrapAppletHtml } from "../src/lib/appletWrap";
import { summarizeCodeDiff } from "../src/lib/diff";
import { buildStudyPackMarkdown, buildStudyPackPrintableHtml } from "../src/lib/export";
import { extractStudyCardBullets } from "../src/lib/studyCard";
import { prevalidateManimCode } from "../src/lib/manimValidate";
import { isPlausibleMermaidSyntax, sanitizeMermaidCode } from "../src/lib/mermaidSanitize";
import { chunkText, rankChunksHybrid, rankChunksLexical } from "../src/lib/rag";
import { normalizeCardFrontHash, reviewCard } from "../src/lib/sm2";
import {
  coalesceChatMessages,
  dedupeTranscriptTurns,
  isEchoOrDuplicateUserTurn,
} from "../src/lib/transcript";
import {
  BoardActionSchema,
  BoardActionToolItemSchema,
  applyBoardAction,
  cloneBoardAction,
  compileMathExpr,
  createEmptyBoardState,
  extractBoardChapters,
  getItemCopyText,
  normalizeBoardToolAction,
  replayBoardActions,
  resolveArrowEndpoints,
  resolveInkColor,
  summarizeBoardForAgent,
  translateBoardAction,
  unescapeBoardNewlines,
} from "../src/lib/teachBoard";
import {
  buildHumanArcControlPoints,
  computeBezierPoint,
  computeTravelDurationMs,
  easeInOutCubic,
} from "../src/lib/cursor";
import { stripStructuredMarkup } from "../src/lib/sanitizeText";
import {
  extractYouTubeId,
  isValidYouTubeId,
  parseYtInitialDataSearch,
} from "../src/lib/youtube";

describe("security", () => {
  it("enforces sliding-window rate limits cleanly", () => {
    _resetRateLimitBuckets();
    const cfg = { bucket: "test", limit: 2, windowMs: 1000 };
    assert.equal(checkRateLimitKey("ip1", cfg, 1000).ok, true);
    assert.equal(checkRateLimitKey("ip1", cfg, 1200).ok, true);
    const blocked = checkRateLimitKey("ip1", cfg, 1300);
    assert.equal(blocked.ok, false);
    // After oldest timestamp (1000) exits window (2001 > 1000 + 1000), request passes again.
    assert.equal(checkRateLimitKey("ip1", cfg, 2001).ok, true);
  });

  it("enforces strict same-origin and blocks cross-site/missing origin on POST", () => {
    const makeReq = (method: string, headers: Record<string, string>) => ({
      method,
      headers: new Headers(headers),
    });

    assert.equal(
      isSameOrigin(makeReq("POST", { host: "localhost:3000", origin: "http://localhost:3000" })),
      true
    );
    assert.equal(
      isSameOrigin(makeReq("POST", { host: "localhost:3000", origin: "https://evil.example" })),
      false
    );
    assert.equal(
      isSameOrigin(makeReq("POST", { host: "localhost:3000", "sec-fetch-site": "same-site" })),
      false
    );
    assert.equal(isSameOrigin(makeReq("POST", { host: "localhost:3000" })), false);
    assert.equal(isSameOrigin(makeReq("GET", { host: "localhost:3000" })), true);
  });

  it("sanitizes path traversal and unsafe filename characters", () => {
    assert.equal(sanitizeFilename("../../secret<script>.pdf"), "secret_script_.pdf");
  });

  it("hides internal MongoDB SRV hostnames in publicErrorMessage", () => {
    const msg = publicErrorMessage(
      new Error("querySrv ENOTFOUND _mongodb._tcp.cluster0.example.mongodb.net")
    );
    assert.doesNotMatch(msg, /cluster0\.example\.mongodb\.net/);
    assert.match(msg, /DNS lookup failed/i);
  });
});

describe("auth", () => {
  it("signs, verifies, and rejects tampered or expired tokens", () => {
    const token = createSessionToken({ uid: "u123", name: "Ada", guest: false }, 60);
    const verified = verifySessionToken(token);
    assert.equal(verified?.uid, "u123");
    assert.equal(verified?.name, "Ada");

    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    assert.equal(verifySessionToken(tampered), null);

    const expired = createSessionToken({ uid: "u123", name: "Ada", guest: false }, -5);
    assert.equal(verifySessionToken(expired), null);
  });

  it("hashes and verifies passwords with scrypt", async () => {
    const hash = await hashPassword("correct horse battery staple");
    assert.equal(await verifyPassword("correct horse battery staple", hash), true);
    assert.equal(await verifyPassword("wrong password", hash), false);
  });
});

describe("diff", () => {
  it("reports line-level LCS additions and removals without shifting", () => {
    const prev = "const a = 1;\nconst b = 2;\nconst c = 3;";
    const next = "const a = 1;\nconst x = 9;\nconst b = 2;\nconst c = 3;";
    const summary = summarizeCodeDiff(prev, next);
    assert.match(summary, /const x = 9;/);
    assert.doesNotMatch(summary, /-\s*const b = 2;/);
  });
});

describe("appletWrap", () => {
  it("preserves $-tokens, injects CSP, allows only trusted CDNs, and survives </script> literals", () => {
    const raw = `<!DOCTYPE html><html><head>
      <meta http-equiv="Content-Security-Policy" content="default-src *">
      <script src="https://evil.example/steal.js"></script>
      <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
    </head><body><script>const p = "$&$1"; console.log("ok", p);</script></body></html>`;

    const res = wrapAppletHtml(raw);
    assert.equal(res.cdnCount, 1);
    assert.equal(res.blockedCdnCount, 1);
    assert.equal(res.scriptCount, 1);
    assert.match(res.html, /default-src 'none'/);
    assert.doesNotMatch(res.html, /evil\.example/);
    assert.match(res.html, /\$&\$1/);
    assert.match(res.html, /synap-applet/);
    assert.match(res.html, /RUNTIME_ERROR/);
  });
});

describe("manimValidate", () => {
  it("accepts clean Manim scene even with unbalanced delimiters inside comments/strings", () => {
    const good = `
from manim import *
class Scene(Scene):
    def construct(self):
        # note: unbalanced ( in comment
        t = Text("hello ) world")
        self.play(Write(t))
        self.play(FadeOut(t))
        self.wait(1)
`;
    assert.equal(prevalidateManimCode(good), null);
  });

  it("blocks forbidden imports and calls", () => {
    const bad = `
import os
from manim import *
class Scene(Scene):
    def construct(self):
        os.system("id")
        self.play(Write(Text("hi")))
        self.play(Wait(1))
        self.wait(1)
`;
    const check = prevalidateManimCode(bad);
    assert.ok(typeof check === "string" && /Disallowed import|Forbidden/i.test(check));
  });
});

describe("mermaidSanitize", () => {
  it("quotes special characters in flowchart labels and detects diagram headers", () => {
    const raw = `\`\`\`mermaid\nflowchart LR\nA[Input (x)] -->|Error (e)| B[Output]\n\`\`\``;
    const clean = sanitizeMermaidCode(raw);
    assert.match(clean, /A\["Input \(x\)"\]/);
    assert.match(clean, /\|"Error \(e\)"\|/);
    assert.equal(isPlausibleMermaidSyntax(clean), true);
    assert.equal(isPlausibleMermaidSyntax("Hello world not a diagram"), false);
  });
});

describe("rag", () => {
  it("chunks text with overlap and ranks relevant passages first", () => {
    const long = Array.from({ length: 10 }, (_, i) =>
      i === 6
        ? "Eigenvalues satisfy Av = lambda v and govern linear transformation scaling."
        : `Paragraph ${i} discusses unrelated gardening soil compost watering schedules and seeds.`
    ).join("\n\n");

    const chunks = chunkText(long, 300, 50).map((text, chunkIndex) => ({
      chunkIndex,
      text,
      embedding: chunkIndex === 1 ? [0, 1] : [1, 0],
    }));
    assert.ok(chunks.length >= 2);
    const lex = rankChunksLexical("eigenvalues linear transformation", chunks, 2);
    assert.match(lex[0]?.chunk.text ?? "", /Eigenvalues/);

    const hyb = rankChunksHybrid("gardening", chunks, [0, 1], 2);
    assert.ok(hyb.length > 0);
  });
});

describe("sm2", () => {
  it("schedules spaced-repetition intervals and resets on lapse", () => {
    const base = { intervalDays: 0, easeFactor: 2.5, repetitions: 0, lapses: 0 };
    const r1 = reviewCard(base, 4, new Date("2026-01-01T00:00:00Z"));
    assert.equal(r1.repetitions, 1);
    assert.equal(r1.intervalDays, 1);

    const r2 = reviewCard(r1, 4, new Date("2026-01-02T00:00:00Z"));
    assert.equal(r2.repetitions, 2);
    assert.equal(r2.intervalDays, 6);

    const lapse = reviewCard(r2, 0, new Date("2026-01-08T00:00:00Z"));
    assert.equal(lapse.repetitions, 0);
    assert.equal(lapse.lapses, 1);

    assert.equal(normalizeCardFrontHash("  Hello   World "), normalizeCardFrontHash("hello world"));
  });
});

describe("analytics", () => {
  it("keeps streak alive from yesterday, tracks multi-mode usage, and computes retention", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0);
    const y1 = new Date(2026, 5, 9, 10, 0, 0);
    const y2 = new Date(2026, 5, 8, 10, 0, 0);
    assert.equal(formatLocalDateKey(now), "2026-06-10");

    const res = computeStudyAnalytics(
      [
        { room: "r1", viewMode: "code", usedModes: ["code", "desmos"], messageCount: 12, updatedAt: y1 },
        { room: "r2", viewMode: "mermaid", usedModes: ["mermaid", "code"], messageCount: 8, updatedAt: y2 },
      ],
      [
        { dueAt: y1, repetitions: 3, lapses: 1 },
        { dueAt: new Date(2026, 5, 20), repetitions: 1, lapses: 0 },
      ],
      now
    );

    assert.equal(res.streakDays, 2);
    assert.equal(res.modeBreakdown[0]?.mode, "code");
    assert.equal(res.flashcardStats.dueNow, 1);
    assert.equal(res.flashcardStats.mastered, 1);
    assert.equal(res.flashcardStats.retentionPct, 80);
  });
});

describe("export", () => {
  it("builds markdown study packs and escapes HTML in printable view", () => {
    const pack = {
      topic: "XSS <script>alert(1)</script>",
      room: "room-1",
      notesMd: "- Point A",
      teachSummary: "Page 1: quadratic derivation",
      teachSnapshotDataUrl: "javascript:alert(1)",
      messages: [{ role: "user" as const, text: "<b>hi</b>" }],
    };
    assert.match(buildStudyPackMarkdown(pack), /# XSS/);
    assert.match(buildStudyPackMarkdown(pack), /Plain Whiteboard/);
    const html = buildStudyPackPrintableHtml(pack);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /javascript:alert/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });
});

describe("teachBoard", () => {
  it("validates semantic actions, stacks non-overlapping layouts, and links arrows by ID", () => {
    const parsed = BoardActionSchema.safeParse({ op: "title", id: "t1", text: "Quadratic Formula" });
    assert.equal(parsed.success, true);

    const bad = BoardActionSchema.safeParse({ op: "unknown_op", x: 10 });
    assert.equal(bad.success, false);

    let st = createEmptyBoardState("plain");
    st = applyBoardAction(st, { op: "shape", id: "boxA", kind: "rect", x: 100, y: 120, w: 160, h: 80, label: "Input" });
    st = applyBoardAction(st, {
      op: "shape",
      id: "boxB",
      kind: "rect",
      layout: "right_of:boxA",
      w: 160,
      h: 80,
      label: "Output",
    });
    st = applyBoardAction(st, { op: "arrow", id: "a1", from: "boxA", to: "boxB", label: "transform" });

    const page = st.pages[0];
    assert.equal(page.items.length, 3);
    assert.ok(page.items[1].bounds.x > page.items[0].bounds.x + page.items[0].bounds.w);

    const ep = resolveArrowEndpoints(
      { op: "arrow", from: "boxA", to: "boxB" },
      page.items
    );
    assert.ok(ep.x2 > ep.x1);

    const summary = summarizeBoardForAgent(st);
    assert.match(summary, /boxA/);
    assert.match(summary, /boxB/);
    assert.match(summary, /arrow boxA -> boxB/);
  });

  it("replays multi-page timelines deterministically and supports erase/clear/chalkboard ink", () => {
    const envs = [
      { id: "e1", author: "ai" as const, createdAt: 1, action: { op: "title" as const, id: "t1", text: "Step 1" } },
      { id: "e2", author: "ai" as const, createdAt: 2, action: { op: "math" as const, id: "m1", latex: "x^2 = 9" } },
      { id: "e3", author: "ai" as const, createdAt: 3, action: { op: "erase" as const, ids: ["t1"] } },
      { id: "e4", author: "ai" as const, createdAt: 4, action: { op: "new_page" as const, title: "Practice", background: "chalkboard" as const } },
    ];
    const at2 = replayBoardActions(envs, 2);
    assert.equal(at2.pages[0].items.length, 2);
    const at3 = replayBoardActions(envs, 3);
    assert.equal(at3.pages[0].items.length, 1);
    assert.equal(at3.pages[0].items[0].id, "m1");
    const at4 = replayBoardActions(envs, 4);
    assert.equal(at4.pages.length, 2);
    assert.equal(at4.activePageIndex, 1);
    assert.equal(at4.pages[1].background, "chalkboard");
    assert.equal(resolveInkColor("ink", true), "#f1f5f9");
    assert.equal(resolveInkColor("bad-color;url(x)", false), "#0f172a");
  });

  it("evaluates math expressions safely without eval and rejects malicious input", () => {
    const quad = compileMathExpr("y = 2x^2 - 3x + 1");
    assert.ok(quad);
    assert.equal(quad(2), 3);

    const trig = compileMathExpr("2sin(pi/2)");
    assert.ok(trig);
    assert.ok(Math.abs((trig(0) ?? 0) - 2) < 1e-9);

    const pow = compileMathExpr("2^3^2");
    assert.ok(pow);
    assert.equal(pow(0), 512);

    assert.equal(compileMathExpr("process.exit(1)"), null);
    assert.equal(compileMathExpr("constructor()"), null);
  });

  it("exposes a flat Gemini-Live-compatible tool schema (zero oneOf/anyOf/tuples) and normalizes cleanly", () => {
    const jsonSchema = JSON.stringify(
      BoardActionToolItemSchema.toJSONSchema()
    );
    assert.doesNotMatch(jsonSchema, /"oneOf"/);
    assert.doesNotMatch(jsonSchema, /"anyOf"/);
    assert.doesNotMatch(jsonSchema, /"prefixItems"/);

    const freehand = normalizeBoardToolAction({
      op: "freehand",
      points: [
        { x: 10, y: 20, p: 0.5 },
        { x: 40, y: 50 },
      ],
      color: "blue",
    });
    assert.ok(freehand && freehand.op === "freehand");
    assert.deepEqual(freehand.points, [
      [10, 20, 0.5],
      [40, 50],
    ]);

    const axes = normalizeBoardToolAction({
      op: "axes",
      plots: [{ expr: "x^2", color: "indigo" }],
      points: [{ x: 1, y: 1, label: "(1,1)" }],
      shadeExpr: "x^2",
      shadeFrom: 0,
      shadeTo: 2,
    });
    assert.ok(axes && axes.op === "axes");
    assert.equal(axes.shade?.expr, "x^2");
    assert.equal(axes.points?.[0]?.label, "(1,1)");
  });

  it("supports interactive move, in-place edit preserving seq/flowY, duplicate, and copy text", () => {
    let state = createEmptyBoardState("plain");
    state = applyBoardAction(
      state,
      { op: "shape", id: "box1", kind: "rect", x: 100, y: 100, w: 180, h: 90, label: "Input" },
      { author: "ai", createdAt: 1 }
    );
    const initialSeq = state.pages[0].items[0].seq;
    const initialFlowY = state.pages[0].flowY;
    const moved = translateBoardAction(state.pages[0].items[0], 50, 40, state.pages[0].items);
    state = applyBoardAction(state, moved, { author: "user", createdAt: 2 });
    assert.equal(state.pages[0].items.length, 1);
    assert.equal(state.pages[0].items[0].bounds.x, 150);
    assert.equal(state.pages[0].items[0].bounds.y, 140);
    assert.equal(state.pages[0].items[0].seq, initialSeq);
    assert.equal(state.pages[0].flowY, initialFlowY);

    assert.equal(getItemCopyText(state.pages[0].items[0]), "Input");
    const cloned = cloneBoardAction(state.pages[0].items[0], "box2", 30, 30, state.pages[0].items);
    state = applyBoardAction(state, cloned, { author: "user", createdAt: 3 });
    assert.equal(state.pages[0].items.length, 2);
    assert.equal(state.pages[0].items[1].id, "box2");
    assert.equal(state.pages[0].items[1].bounds.x, 180);

    // Escaped literal \\n from Gemini JSON tool calls unescapes cleanly into real newlines.
    assert.equal(unescapeBoardNewlines("Phase 1\\n(Window down)"), "Phase 1\n(Window down)");
    const norm = normalizeBoardToolAction({
      op: "shape",
      id: "s1",
      kind: "rect",
      label: "1. Capturing Phase\\n(Window down)",
    });
    assert.ok(norm && norm.op === "shape");
    assert.equal(norm.label, "1. Capturing Phase\n(Window down)");
  });

  it("places a second topic (title + hardcoded y shapes) strictly below the first topic with zero overlap", () => {
    let state = createEmptyBoardState("plain");
    // Topic 1: Dijkstra graph occupying y = 64..420
    state = applyBoardAction(
      state,
      { op: "title", id: "t1", text: "Dijkstra Algorithm", x: 64, y: 64 },
      { author: "ai", createdAt: 1 }
    );
    state = applyBoardAction(
      state,
      { op: "shape", id: "nodeA", kind: "circle", x: 100, y: 200, w: 120, h: 120, label: "A (0)" },
      { author: "ai", createdAt: 2 }
    );
    state = applyBoardAction(
      state,
      { op: "shape", id: "nodeB", kind: "circle", x: 320, y: 300, w: 120, h: 120, label: "B (4)" },
      { author: "ai", createdAt: 3 }
    );
    const topic1Bottom = Math.max(...state.pages[0].items.map((it) => it.bounds.y + it.bounds.h));

    // Topic 2: CSS Box Model starts with a new title and sends HARDCODED y: 180 / y: 220!
    state = applyBoardAction(
      state,
      { op: "title", id: "t2", text: "CSS Box Model", x: 64, y: 64 },
      { author: "ai", createdAt: 4 }
    );
    state = applyBoardAction(
      state,
      { op: "shape", id: "margin", kind: "rect", x: 200, y: 180, w: 360, h: 240, label: "Margin" },
      { author: "ai", createdAt: 5 }
    );
    state = applyBoardAction(
      state,
      { op: "shape", id: "border", kind: "rect", x: 240, y: 220, w: 280, h: 160, label: "Border" },
      { author: "ai", createdAt: 6 }
    );

    const t2 = state.pages[0].items.find((it) => it.id === "t2")!;
    const margin = state.pages[0].items.find((it) => it.id === "margin")!;
    const border = state.pages[0].items.find((it) => it.id === "border")!;

    assert.ok(t2.bounds.y >= topic1Bottom + 80, `Expected t2 (${t2.bounds.y}) below topic1Bottom (${topic1Bottom})`);
    assert.ok(margin.bounds.y >= t2.bounds.y + t2.bounds.h, `Expected margin (${margin.bounds.y}) below t2`);
    // Nested concentric spacing must stay strictly preserved (40px offset between margin and border)!
    assert.equal(border.bounds.y - margin.bounds.y, 40);
  });
});

describe("cursor", () => {
  it("computes smooth human-like Bezier trajectories and durations", () => {
    const from = { x: 0, y: 0 };
    const to = { x: 400, y: 200 };
    const { c1, c2 } = buildHumanArcControlPoints(from, to);
    const start = computeBezierPoint(from, c1, c2, to, 0);
    const mid = computeBezierPoint(from, c1, c2, to, 0.5);
    const end = computeBezierPoint(from, c1, c2, to, 1);
    assert.equal(start.x, 0);
    assert.equal(start.y, 0);
    assert.equal(end.x, 400);
    assert.equal(end.y, 200);
    assert.ok(mid.x > 100 && mid.x < 300);
    assert.equal(easeInOutCubic(0), 0);
    assert.equal(easeInOutCubic(1), 1);
    assert.ok(computeTravelDurationMs(from, to) >= 220);
  });
});

describe("sanitizeText", () => {
  it("strips leaked LMDX/Steps/diagram code blocks while preserving prose and LaTeX math", () => {
    const raw =
      'Let us explore this.\n<LMDX>### ⚛️ Quantum Entanglement\n<Steps>\n<Step title="Linked Particles">\n$E = mc^2$\n```mermaid\nflowchart LR\nA-->B\n```\n</Step></Steps></LMDX>';
    const clean = stripStructuredMarkup(raw);
    assert.doesNotMatch(clean, /<LMDX|<Steps|<Step|flowchart LR|###/);
    assert.match(clean, /Let us explore this/);
    assert.match(clean, /Linked Particles/);
    assert.match(clean, /\$E = mc\^2\$/);
  });
});

describe("youtube", () => {
  it("extracts valid 11-character IDs across YouTube URL shapes and rejects invalid input", () => {
    assert.equal(extractYouTubeId("spUNpyF58BY"), "spUNpyF58BY");
    assert.equal(extractYouTubeId("https://www.youtube.com/watch?v=spUNpyF58BY&t=12s"), "spUNpyF58BY");
    assert.equal(extractYouTubeId("https://youtu.be/r6sGWTCMz2k?si=abc"), "r6sGWTCMz2k");
    assert.equal(extractYouTubeId("https://www.youtube.com/embed/MBnnXbOM5S4"), "MBnnXbOM5S4");
    assert.equal(extractYouTubeId("https://www.youtube.com/shorts/abcdefghijk"), "abcdefghijk");
    assert.equal(extractYouTubeId("https://www.youtube.com/live/1234567890_"), "1234567890_");
    assert.equal(extractYouTubeId("https://m.youtube.com/watch?v=spUNpyF58BY"), "spUNpyF58BY");
    assert.equal(extractYouTubeId("3Blue1Brown Fourier transform"), "");
    assert.equal(extractYouTubeId("https://example.com/watch?v=spUNpyF58BY"), "");
    assert.equal(isValidYouTubeId("spUNpyF58BY"), true);
    assert.equal(isValidYouTubeId("short"), false);
  });

  it("parses ytInitialData search HTML safely, handles semicolons in titles, and filters upcoming/invalid items", () => {
    const mockData = {
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      {
                        videoRenderer: {
                          videoId: "spUNpyF58BY",
                          title: { runs: [{ text: "Fourier; Visual Intro" }] },
                          ownerText: { runs: [{ text: "3Blue1Brown" }] },
                          lengthText: { simpleText: "20:56" },
                        },
                      },
                      {
                        videoRenderer: {
                          videoId: "spUNpyF58BY",
                          title: { runs: [{ text: "Duplicate should be skipped" }] },
                        },
                      },
                      {
                        videoRenderer: {
                          videoId: "bad-id",
                          title: { runs: [{ text: "Invalid ID" }] },
                        },
                      },
                      {
                        videoRenderer: {
                          videoId: "r6sGWTCMz2k",
                          upcomingEventData: { startTime: "9999999999" },
                          title: { runs: [{ text: "Upcoming Premiere" }] },
                        },
                      },
                      {
                        videoRenderer: {
                          videoId: "MBnnXbOM5S4",
                          title: { simpleText: "Heisenberg Uncertainty" },
                          longBylineText: { runs: [{ text: "3Blue1Brown" }] },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    };
    const html = `<html><script>var ytInitialData = ${JSON.stringify(mockData)};</script></html>`;
    const results = parseYtInitialDataSearch(html, 5);
    assert.equal(results.length, 2);
    assert.deepEqual(results[0], {
      videoId: "spUNpyF58BY",
      title: "Fourier; Visual Intro",
      channel: "3Blue1Brown",
      duration: "20:56",
      thumbnail: "https://i.ytimg.com/vi/spUNpyF58BY/mqdefault.jpg",
    });
    assert.equal(results[1].videoId, "MBnnXbOM5S4");
    assert.equal(results[1].channel, "3Blue1Brown");
    assert.equal(results[1].duration, undefined);
    assert.deepEqual(parseYtInitialDataSearch("<html>no data</html>"), []);
  });
});

describe("transcript deduplication and echo suppression", () => {
  it("deduplicates dual LiveKit legacy/stream SG_ IDs for the same AI utterance", () => {
    const stream = [
      {
        id: "SG_stream_1",
        text: "I sketched your portrait capturing your glasses and hair.",
        final: true,
        createdAt: 1000,
      },
    ];
    const legacy = [
      {
        id: "SG_legacy_1",
        text: "I sketched your portrait capturing your glasses and hair",
        final: true,
        createdAt: 1200,
      },
      {
        id: "SG_legacy_2",
        text: "What topic should we explore next?",
        final: true,
        createdAt: 9000,
      },
    ];
    const merged = dedupeTranscriptTurns(stream, legacy);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, "SG_stream_1");
    assert.equal(merged[1].id, "SG_legacy_2");
  });

  it("drops echoed AI speech and duplicate typed messages on the user stream while preserving short replies", () => {
    const agentTurns = [
      {
        id: "a1",
        text: "We can jump back into quantum concepts or move on to another topic whenever you're ready.",
        final: true,
        createdAt: 10_000,
      },
    ];
    const typed = [
      {
        id: "u-typed-1",
        role: "user" as const,
        text: "Explain Schrödinger's cat",
        time: "07:04 PM",
        createdAt: 5_000,
      },
    ];
    assert.equal(
      isEchoOrDuplicateUserTurn(
        {
          id: "u1",
          text: "We can jump back into quantum concepts or move on to another topic whenever you're ready",
          final: true,
          createdAt: 12_000,
        },
        agentTurns,
        typed
      ),
      true
    );
    assert.equal(
      isEchoOrDuplicateUserTurn(
        { id: "u2", text: "Explain Schrödinger's cat", final: true, createdAt: 6_000 },
        agentTurns,
        typed
      ),
      true
    );
    assert.equal(
      isEchoOrDuplicateUserTurn(
        { id: "u3", text: "yes", final: true, createdAt: 13_000 },
        agentTurns,
        typed
      ),
      false
    );
    assert.equal(
      isEchoOrDuplicateUserTurn(
        { id: "u4", text: "Are you trying to draw me?", final: true, createdAt: 14_000 },
        agentTurns,
        typed
      ),
      false
    );
  });

  it("replaces overlapping incomplete AI fragments instead of stuttering them together", () => {
    const coalesced = coalesceChatMessages([
      {
        id: "a1",
        role: "ai",
        text: "That captures your likeness and features",
        time: "07:04 PM",
        createdAt: 1000,
      },
      {
        id: "a2",
        role: "ai",
        text: "That captures your likeness and features much better.",
        time: "07:04 PM",
        createdAt: 2000,
      },
    ]);
    assert.equal(coalesced.length, 1);
    assert.equal(coalesced[0].text, "That captures your likeness and features much better.");
  });
});

describe("export scoping, chapters, nested fit, and study card bullets", () => {
  it("renders scoped notes PDF HTML with KaTeX math and multi-page whiteboard images", () => {
    const html = buildStudyPackPrintableHtml({
      topic: "Quantum Intro",
      room: "room-1",
      scope: "notes",
      notesMd: "### Wave\n- Energy: $E = hf$\n- Momentum: $p = h / \\lambda$",
      summaryMd: "Should not appear in notes-only scope",
      teachPages: [
        { title: "Page 1", dataUrl: "data:image/jpeg;base64,AAAA" },
        { title: "Page 2", dataUrl: "data:image/png;base64,BBBB" },
      ],
    });
    assert.ok(html.includes("Session Notes"));
    assert.ok(html.includes("katex"));
    assert.ok(html.includes("Whiteboard Pages (2)"));
    assert.ok(!html.includes("Should not appear in notes-only scope"));
  });

  it("extracts topic chapters and expands container shapes so nested items stay inside", () => {
    let state = createEmptyBoardState("plain");
    state = applyBoardAction(
      state,
      { op: "title", text: "Topic A" },
      { author: "ai", createdAt: 1 }
    );
    state = applyBoardAction(
      state,
      { op: "shape", kind: "rect", id: "chamber", x: 200, y: 180, w: 320, h: 120, label: "Steel Chamber" },
      { author: "ai", createdAt: 2 }
    );
    // Circle centered near bottom edge of chamber, poking out past y=300
    state = applyBoardAction(
      state,
      { op: "shape", kind: "circle", id: "cat", x: 280, y: 240, w: 120, h: 120, label: "Cat" },
      { author: "ai", createdAt: 3 }
    );
    state = applyBoardAction(
      state,
      { op: "title", text: "Topic B" },
      { author: "ai", createdAt: 4 }
    );
    const page = state.pages[0];
    const chamber = page.items.find((it) => it.id === "chamber");
    const cat = page.items.find((it) => it.id === "cat");
    assert.ok(chamber && cat);
    assert.ok(
      chamber.bounds.y + chamber.bounds.h >= cat.bounds.y + cat.bounds.h + 18,
      "Expected Steel Chamber to expand around Cat with padding"
    );
    const chapters = extractBoardChapters(page);
    assert.equal(chapters.length, 2);
    assert.equal(chapters[0].title, "Topic A");
    assert.equal(chapters[1].title, "Topic B");
    assert.equal(chapters[1].index, 2);
  });

  it("extracts clean bullet takeaways for visual study card PNGs", () => {
    const bullets = extractStudyCardBullets(
      "# Notes\n- **Superposition**: alive and dead until observed.\n- Use `$E = mc^2$` for mass-energy equivalence."
    );
    assert.equal(bullets.length, 2);
    assert.equal(bullets[0], "Superposition: alive and dead until observed.");
    assert.equal(bullets[1], "Use E = mc^2 for mass-energy equivalence.");
  });
});
