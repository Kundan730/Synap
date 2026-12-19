# Synap

> Real-time multimodal AI tutor with a live interactive whiteboard. Speak naturally, share your screen or front camera, upload PDFs for live retrieval, and work inside a split code editor, math graphs, geometry constructions, Manim animations, simulations, and spaced-repetition flashcards.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│                         BROWSER (Next.js 16)                         │
│  ┌──────────────────────────────┐  ┌──────────────────────────────┐  │
│  │     Live AI Whiteboard       │  │ Chat / Notes / Summary /     │  │
│  │  (9 modes + laser pointer +  │  │ Files + Study Pack Export    │  │
│  │   self-healing auto-fix)     │  │                              │  │
│  └──────────────────────────────┘  └──────────────────────────────┘  │
└───────────────────┬────────────────────────────────┬─────────────────┘
                    │ WebRTC audio +                 │ Same-origin HTTP
                    │ binary vision stream           │ + signed HttpOnly
                    │ (synap.vision.bin, 1 FPS)      │   session cookie
                    ▼                                ▼
         ┌──────────────────────┐        ┌──────────────────────────┐
         │  LiveKit Voice Agent │        │    Next.js API Routes    │
         │      (agent.ts)      │        │  /api/auth/[action]      │
         │                      │        │  /api/livekit            │
         │  gemini-4-live       │        │  /api/visualize (SSE)    │
         │  native audio +      │◀──────▶│  /api/manim (+ BYTEA)    │
         │  realtimeInput.video │  data/ │  /api/upload + /api/rag  │
         │  + 15 agent tools    │ stream │  /api/memory             │
         └──────────────────────┘        │  /api/flashcards         │
                                         │  /api/notes + /api/vision│
                                         │  /api/session(s)         │
                                         └────────────┬─────────────┘
                                                      ▼
                                         Neon Lakebase Postgres
                                           + Modal (Manim MP4)
                                           + Optional Upstash Redis
```

---

## Key Features

### Real-time voice & vision
- **Native audio voice tutor** powered by `gemini-4-live` over LiveKit WebRTC (`v1beta`), with interruption handling and `thinkingLevel: MINIMAL` by default.
- **Direct local-only screen sharing & camera feed**: frames stay out of WebRTC video tracks and stream as diff-gated binary JPEG chunks (`synap.vision.bin`, `1 FPS` cap) directly into `gemini-4-live`'s `sendRealtimeInput({ video })`.
- **Dynamic reasoning (`deep_reason`)**: offloads hard proofs, debugging, and architecture trade-offs without blocking the live call.

### Live AI whiteboard (9 modes + HUD)
| Mode | Engine |
|---|---|
| Code | Native split-pane editor (scrollable textarea + synchronized line gutter + draggable divider) with instant sandboxed `iframe` output for React, HTML, JavaScript, TypeScript, and Vue |
| Mermaid | Flowcharts, state machines, sequence & ER diagrams (`securityLevel: "strict"`) |
| Desmos | Interactive algebra & calculus graphing (`NEXT_PUBLIC_DESMOS_API_KEY` override supported) |
| GeoGebra | 2D/3D geometry constructions with automatic resize handling |
| Manim | 3Blue1Brown-style MP4 animations rendered on Modal, stored in Postgres `BYTEA` (`/api/manim/video/[id]` with HTTP `Range`) with async job polling |
| HTML Applets | Sandboxed `iframe` (`sandbox="allow-scripts"` + strict CSP + CDN allowlist) with `postMessage` runtime error capture |
| YouTube | Privacy-enhanced `youtube-nocookie.com` embeds with strict 11-char ID validation |
| Drawing Board | Tldraw freehand sketching inspectable by the tutor |
| Quiz | MCQ with explanation, bounds-checked grading, and one-click flashcard save |

Plus:
- **Self-healing canvas**: runtime errors from `HTMLAppletRenderer` or `CodeSandbox` trigger debounced auto-fixes (up to 2 attempts per generation).
- **Live laser pointer & HUD callouts**: `annotate_whiteboard` supports `pointer: { xPct, yPct, label, target, line }` overlays.
- **Study Pack export**: download Markdown (`.md`) or print/save as PDF.

### Memory, RAG & Spaced Repetition
- **Zero-friction private workspaces**: signed HMAC-SHA256 `HttpOnly` cookie (`synap_session`). Guests automatically receive an isolated workspace; signing in or registering migrates guest data into the account.
- **Database**: Neon Lakebase Postgres (`src/lib/db.ts`, `DATABASE_URL`). Schema initializes idempotently on first use across 9 tables (`users`, `sessions`, `uploads`, `doc_chunks`, `viz_cache`, `manim_videos`, `manim_jobs`, `flashcards`, `learner_profiles`).
- **Cross-session learner memory** (`/api/memory`): preferred teaching style, mastered concepts, and auto-tracked weak spots from missed quizzes.
- **Chunked PDF RAG** (`/api/upload` + `/api/rag`): PDF magic-byte check, page/timeout caps, overlapping chunks in `doc_chunks` with optional `gemini-embedding-001` vectors and BM25 + RRF ranking (`search_document` agent tool).
- **SM-2 Spaced Repetition** (`/api/flashcards`): save from quizzes, voice chat (`save_flashcard`), or auto-generate from notes; review due cards on `/dashboard` and view retention on `/analytics`.

---

## Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Environment variables (`.env.local`)
```bash
# Required — Gemini
GEMINI_API_KEY=

# Required — LiveKit Cloud
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
NEXT_PUBLIC_LIVEKIT_URL=wss://your-project.livekit.cloud

# Required — Neon Lakebase Postgres
DATABASE_URL=postgresql://...
DATABASE_URL_UNPOOLED=postgresql://...

# Recommended — Session cookie signing secret (32+ random bytes in production)
SESSION_SECRET=

# Optional — Modal Manim worker
MODAL_MANIM_URL=
MODAL_MANIM_TOKEN=

# Optional — Distributed rate limiting (Upstash Redis REST)
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=

# Optional — Tuning & overrides
GEMINI_LIVE_MODEL=gemini-4-live
GEMINI_LIVE_VOICE=Puck
GEMINI_LIVE_THINKING_LEVEL=MINIMAL
GEMINI_LIVE_PROACTIVITY=false
GEMINI_LIVE_AFFECTIVE=false
GEMINI_MODEL=gemini-2.5-flash
GEMINI_CODE_MODEL=gemini-2.5-flash
GEMINI_MANIM_MODEL=gemini-2.5-flash
GEMINI_REASONING_MODEL=gemini-2.5-flash
GEMINI_EMBED_MODEL=gemini-embedding-001
ALLOWED_ORIGINS=
TRUST_PROXY_HOPS=1
NEXT_PUBLIC_DESMOS_API_KEY=
LIVEKIT_DISABLE_BVC=false
AGENT_IDLE_PROCESSES=1
```

### 3. Run & verify
```bash
npm run dev        # Next.js + LiveKit voice agent
npm test           # Unit tests (node:test via tsx)
npx tsc --noEmit   # TypeScript check
npm run lint       # ESLint
npm run build      # Production build
```

---

## License

MIT.
