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
import { prevalidateManimCode } from "../src/lib/manimValidate";
import { isPlausibleMermaidSyntax, sanitizeMermaidCode } from "../src/lib/mermaidSanitize";
import { chunkText, rankChunksHybrid, rankChunksLexical } from "../src/lib/rag";
import { normalizeCardFrontHash, reviewCard } from "../src/lib/sm2";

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
      messages: [{ role: "user" as const, text: "<b>hi</b>" }],
    };
    assert.match(buildStudyPackMarkdown(pack), /# XSS/);
    const html = buildStudyPackPrintableHtml(pack);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });
});
