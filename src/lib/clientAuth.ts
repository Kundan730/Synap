"use client";

export interface ClientAuthUser {
  uid: string;
  name: string;
  email?: string;
  guest: boolean;
}

let inflightSessionPromise: Promise<ClientAuthUser | null> | null = null;

/**
 * Ensures the browser holds a signed HttpOnly workspace session cookie (auto-creating
 * an isolated guest workspace when unauthenticated so the app works with zero login wall).
 */
export function ensureAuthSession(): Promise<ClientAuthUser | null> {
  if (inflightSessionPromise) return inflightSessionPromise;

  inflightSessionPromise = (async () => {
    try {
      const meRes = await fetch("/api/auth/me", { credentials: "same-origin" });
      if (meRes.ok) {
        const data = (await meRes.json()) as { user?: ClientAuthUser | null };
        if (data.user) return data.user;
      }
      const guestRes = await fetch("/api/auth/guest", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!guestRes.ok) return null;
      const guestData = (await guestRes.json()) as { user?: ClientAuthUser | null };
      return guestData.user ?? null;
    } catch {
      return null;
    } finally {
      inflightSessionPromise = null;
    }
  })();

  return inflightSessionPromise;
}

export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  await ensureAuthSession();
  return fetch(input, { credentials: "same-origin", ...init });
}
