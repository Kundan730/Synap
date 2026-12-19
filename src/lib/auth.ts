import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE_NAME = "synap_session";
const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
const SCRYPT_KEYLEN = 64;

export interface AuthSession {
  uid: string;
  name: string;
  email?: string;
  guest: boolean;
  exp: number;
}

declare global {
  var _synapWarnedSecret: boolean | undefined;
  var _synapEphemeralSecret: Buffer | undefined;
}

function getSigningKey(): Buffer {
  const explicit = process.env.SESSION_SECRET || process.env.AUTH_SECRET;
  if (explicit && explicit.length >= 16) {
    return crypto.createHash("sha256").update(explicit).digest();
  }

  // Deterministic derivation in local dev so Next.js route workers stay consistent across reloads.
  const devSeed = process.env.LIVEKIT_API_SECRET || process.env.GEMINI_API_KEY;
  if (devSeed && process.env.NODE_ENV !== "production") {
    return crypto
      .createHmac("sha256", "synap-dev-session-kdf-v1")
      .update(devSeed)
      .digest();
  }

  if (!global._synapWarnedSecret) {
    global._synapWarnedSecret = true;
    console.warn(
      "⚠️ SESSION_SECRET is not configured — using ephemeral in-memory signing key. Set SESSION_SECRET in production."
    );
  }
  if (!global._synapEphemeralSecret) {
    global._synapEphemeralSecret = crypto.randomBytes(32);
  }
  return global._synapEphemeralSecret;
}

function b64urlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function b64urlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

export function createSessionToken(
  session: Omit<AuthSession, "exp">,
  ttlSec = SESSION_TTL_SEC
): string {
  const payload: AuthSession = {
    uid: session.uid,
    name: session.name.slice(0, 48),
    ...(session.email ? { email: session.email } : {}),
    guest: Boolean(session.guest),
    exp: Math.floor(Date.now() / 1000) + ttlSec,
  };
  const body = b64urlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", getSigningKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): AuthSession | null {
  if (!token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;

  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (sig.includes(".")) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningKey())
    .update(body)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(b64urlDecode(body).toString("utf8")) as Partial<AuthSession>;
    if (
      typeof parsed.uid !== "string" ||
      !parsed.uid ||
      typeof parsed.name !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      uid: parsed.uid,
      name: parsed.name,
      email: typeof parsed.email === "string" ? parsed.email : undefined,
      guest: Boolean(parsed.guest),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function getAuthSession(req: NextRequest): AuthSession | null {
  const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(cookie);
}

export function requireAuth(
  req: NextRequest
): { ok: true; session: AuthSession } | { ok: false; response: NextResponse } {
  const session = getAuthSession(req);
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required. Please refresh or sign in." },
        { status: 401 }
      ),
    };
  }
  return { ok: true, session };
}

export function attachSessionCookie(res: NextResponse, session: Omit<AuthSession, "exp">): void {
  const token = createSessionToken(session);
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SEC,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export function makeGuestUid(): string {
  return `guest_${crypto.randomBytes(12).toString("hex")}`;
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("hex");
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, derived) => {
      if (err) reject(err);
      else resolve(`${salt}:${derived.toString("hex")}`);
    });
  });
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  return new Promise((resolve) => {
    const sep = stored.indexOf(":");
    if (sep <= 0) {
      resolve(false);
      return;
    }
    const salt = stored.slice(0, sep);
    const hex = stored.slice(sep + 1);
    const expected = Buffer.from(hex, "hex");
    if (expected.length !== SCRYPT_KEYLEN) {
      resolve(false);
      return;
    }
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, derived) => {
      if (err || derived.length !== expected.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derived, expected));
    });
  });
}
