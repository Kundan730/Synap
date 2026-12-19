import { NextRequest, NextResponse } from "next/server";

export const SAFE_ROOM_RE = /^[a-zA-Z0-9_\-:.]{1,64}$/;
export const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
export const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

interface SlidingWindowEntry {
  timestamps: number[];
  lastSeen: number;
}

const rateBuckets = new Map<string, SlidingWindowEntry>();
const MAX_TRACKED_KEYS = 5_000;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function pruneBuckets(now: number, maxWindowMs: number): void {
  if (rateBuckets.size <= MAX_TRACKED_KEYS) return;

  for (const [k, v] of rateBuckets) {
    if (now - v.lastSeen > maxWindowMs) {
      rateBuckets.delete(k);
    }
  }

  // Hard cap even under an active flood of unexpired spoofed keys (evict oldest lastSeen).
  if (rateBuckets.size > MAX_TRACKED_KEYS) {
    const entries = Array.from(rateBuckets.entries()).sort((a, b) => a[1].lastSeen - b[1].lastSeen);
    const dropCount = rateBuckets.size - Math.floor(MAX_TRACKED_KEYS * 0.75);
    for (let i = 0; i < dropCount; i++) {
      const key = entries[i]?.[0];
      if (key !== undefined) rateBuckets.delete(key);
    }
  }
}

/** Reset in-memory buckets (primarily for unit tests). */
export function _resetRateLimitBuckets(): void {
  rateBuckets.clear();
}

export function getClientIp(req: Pick<NextRequest, "headers">): string {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;

  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      const trustedHops = Math.max(1, Number(process.env.TRUST_PROXY_HOPS || "1") || 1);
      const idx = Math.max(0, parts.length - trustedHops);
      return parts[idx] || "local";
    }
  }

  return req.headers.get("x-real-ip")?.trim() || "local";
}

export interface RateLimitConfig {
  bucket: string;
  limit: number;
  windowMs: number;
}

/**
 * True per-key sliding-window rate limit using timestamp log.
 */
export function checkRateLimitKey(
  key: string,
  config: RateLimitConfig,
  now = Date.now()
): { ok: true; remaining: number } | { ok: false; retryAfterSec: number } {
  pruneBuckets(now, Math.max(config.windowMs, 60_000));

  const bucketKey = `${config.bucket}:${key}`;
  const cutoff = now - config.windowMs;
  const entry = rateBuckets.get(bucketKey);

  const active = entry ? entry.timestamps.filter((ts) => ts > cutoff) : [];

  if (active.length >= config.limit) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + config.windowMs - now) / 1000));
    rateBuckets.set(bucketKey, { timestamps: active, lastSeen: now });
    return { ok: false, retryAfterSec };
  }

  active.push(now);
  rateBuckets.set(bucketKey, { timestamps: active, lastSeen: now });
  return { ok: true, remaining: Math.max(0, config.limit - active.length) };
}

export function checkRateLimit(
  req: Pick<NextRequest, "headers">,
  config: RateLimitConfig
): { ok: true; remaining: number } | { ok: false; retryAfterSec: number } {
  return checkRateLimitKey(getClientIp(req), config);
}

/**
 * Optional Upstash Redis REST sliding-window check when UPSTASH_REDIS_REST_URL/TOKEN are set.
 * Falls back cleanly to in-memory sliding window when unconfigured or unreachable.
 */
export async function checkRateLimitDistributed(
  req: Pick<NextRequest, "headers">,
  config: RateLimitConfig,
  subjectKey?: string
): Promise<{ ok: true; remaining: number } | { ok: false; retryAfterSec: number }> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const id = subjectKey || getClientIp(req);

  if (!url || !token) {
    return checkRateLimitKey(id, config);
  }

  const now = Date.now();
  const minScore = now - config.windowMs;
  const redisKey = `rl:${config.bucket}:${id}`;
  const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    const res = await fetch(`${url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["ZREMRANGEBYSCORE", redisKey, "0", String(minScore)],
        ["ZCARD", redisKey],
        ["ZADD", redisKey, String(now), member],
        ["PEXPIRE", redisKey, String(config.windowMs)],
      ]),
      signal: AbortSignal.timeout(1500),
    });

    if (!res.ok) return checkRateLimitKey(id, config);
    const data = (await res.json()) as Array<{ result?: number }>;
    const currentCount = Number(data?.[1]?.result ?? 0);
    if (currentCount >= config.limit) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil(config.windowMs / 1000)) };
    }
    return { ok: true, remaining: Math.max(0, config.limit - currentCount - 1) };
  } catch {
    return checkRateLimitKey(id, config);
  }
}

function getExpectedOrigin(req: Pick<NextRequest, "headers">): string | null {
  const host = req.headers.get("host");
  if (!host) return null;
  const protoHeader = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const proto =
    protoHeader === "https" || protoHeader === "http" ? protoHeader : isLocal ? "http" : "https";
  return `${proto}://${host}`;
}

export function isSameOrigin(req: Pick<NextRequest, "headers" | "method">): boolean {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const origin = req.headers.get("origin");
  const isSafe = SAFE_METHODS.has(req.method.toUpperCase());

  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!origin) {
    if (isSafe) return true;
    // State-changing browser requests send Origin or Sec-Fetch-Site: same-origin.
    // Permit Referer matching expected origin as fallback, or explicit same-origin fetch header.
    const referer = req.headers.get("referer");
    if (referer) {
      try {
        const refOrigin = new URL(referer).origin;
        if (allowed.includes(refOrigin)) return true;
        const expected = getExpectedOrigin(req);
        return Boolean(expected && refOrigin === expected);
      } catch {
        return false;
      }
    }
    return secFetchSite === "same-origin";
  }

  if (allowed.includes(origin)) return true;

  const expected = getExpectedOrigin(req);
  if (!expected) return false;

  try {
    return new URL(origin).origin === expected;
  } catch {
    return false;
  }
}

/**
 * Enforces strict same-origin browser calls and per-IP sliding-window rate limits.
 * Returns a NextResponse on rejection, or null when allowed.
 */
export function guardApiRequest(
  req: NextRequest,
  rateLimit: RateLimitConfig
): NextResponse | null {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Cross-origin request blocked" }, { status: 403 });
  }

  const rl = checkRateLimit(req, rateLimit);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please slow down." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSec) },
      }
    );
  }

  return null;
}

export async function guardApiRequestAsync(
  req: NextRequest,
  rateLimit: RateLimitConfig,
  subjectKey?: string
): Promise<NextResponse | null> {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Cross-origin request blocked" }, { status: 403 });
  }

  const rl = await checkRateLimitDistributed(req, rateLimit, subjectKey);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please slow down." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSec) },
      }
    );
  }

  return null;
}

export async function readJsonBody<T = Record<string, unknown>>(
  req: NextRequest
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  try {
    const data = (await req.json()) as T;
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Expected JSON object body" }, { status: 400 }),
      };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }),
    };
  }
}

export function publicErrorMessage(err: unknown, fallback = "Internal server error"): string {
  const raw = err instanceof Error ? err.message : "";
  // Never expose raw internal DB hostnames / SRV records even in local dev UI modals.
  if (/querySrv|ENOTFOUND|EAI_AGAIN/i.test(raw)) {
    return "Cannot reach the database (DNS lookup failed). Check your DATABASE_URL and network connection.";
  }
  if (/cooldown active|ECONNREFUSED|ECONNRESET|Connection terminated/i.test(raw)) {
    return "Database is temporarily offline. Please try again in a moment.";
  }
  if (process.env.NODE_ENV !== "production" && raw) {
    return raw.slice(0, 240);
  }
  return fallback;
}

export function sanitizeFilename(name: string, maxLen = 120): string {
  const base = name.split(/[/\\]/).pop() || "document.pdf";
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").trim();
  return (cleaned || "document.pdf").slice(0, maxLen);
}

export function isSafeRoom(room: unknown): room is string {
  return typeof room === "string" && SAFE_ROOM_RE.test(room);
}

export function isSafeYouTubeId(id: unknown): id is string {
  return typeof id === "string" && YOUTUBE_ID_RE.test(id);
}

export const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export function isSafeId(id: unknown): id is string {
  return typeof id === "string" && SAFE_ID_RE.test(id);
}

export function isSafeObjectId(id: unknown): id is string {
  return typeof id === "string" && (OBJECT_ID_RE.test(id) || SAFE_ID_RE.test(id));
}
