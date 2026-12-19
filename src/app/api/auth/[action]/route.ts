import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  attachSessionCookie,
  clearSessionCookie,
  getAuthSession,
  hashPassword,
  makeGuestUid,
  verifyPassword,
} from "@/lib/auth";
import { query } from "@/lib/db";
import { guardApiRequestAsync, publicErrorMessage, readJsonBody } from "@/lib/security";

const RegisterSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(48),
});

const LoginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(128),
});

async function migrateGuestData(fromUid: string, toUid: string): Promise<void> {
  if (!fromUid.startsWith("guest_") || fromUid === toUid) return;
  try {
    await Promise.all([
      query(`UPDATE sessions SET owner_id = $1 WHERE owner_id = $2`, [toUid, fromUid]),
      query(`UPDATE uploads SET owner_id = $1 WHERE owner_id = $2`, [toUid, fromUid]),
      query(`UPDATE doc_chunks SET owner_id = $1 WHERE owner_id = $2`, [toUid, fromUid]),
      query(`UPDATE manim_jobs SET owner_id = $1 WHERE owner_id = $2`, [toUid, fromUid]),
      query(
        `UPDATE flashcards SET owner_id = $1
         WHERE owner_id = $2
         AND NOT EXISTS (
           SELECT 1 FROM flashcards f2 WHERE f2.owner_id = $1 AND f2.front_hash = flashcards.front_hash
         )`,
        [toUid, fromUid]
      ),
    ]);
  } catch (err) {
    console.warn("Guest data migration skipped:", err);
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ action: string }> }
) {
  const { action } = await context.params;
  if (action !== "me") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const blocked = await guardApiRequestAsync(req, {
    bucket: "auth-me",
    limit: 120,
    windowMs: 60_000,
  });
  if (blocked) return blocked;

  const session = getAuthSession(req);
  if (!session) {
    return NextResponse.json({ user: null });
  }
  return NextResponse.json({
    user: {
      uid: session.uid,
      name: session.name,
      email: session.email,
      guest: session.guest,
    },
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ action: string }> }
) {
  const { action } = await context.params;
  const blocked = await guardApiRequestAsync(req, {
    bucket: `auth-${action}`,
    limit: action === "guest" ? 60 : 20,
    windowMs: 60_000,
  });
  if (blocked) return blocked;

  if (action === "guest") {
    const existing = getAuthSession(req);
    if (existing) {
      return NextResponse.json({
        user: {
          uid: existing.uid,
          name: existing.name,
          email: existing.email,
          guest: existing.guest,
        },
      });
    }
    const guest = { uid: makeGuestUid(), name: "Student", guest: true };
    const res = NextResponse.json({ user: guest });
    attachSessionCookie(res, guest);
    return res;
  }

  if (action === "logout") {
    const res = NextResponse.json({ success: true });
    clearSessionCookie(res);
    return res;
  }

  if (action === "register") {
    const body = await readJsonBody(req);
    if (!body.ok) return body.response;
    const parsed = RegisterSchema.safeParse(body.data);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Provide a valid email, name, and password (8+ chars)." },
        { status: 400 }
      );
    }

    try {
      const email = parsed.data.email.toLowerCase();
      const existing = await query(`SELECT id FROM users WHERE email = $1 LIMIT 1`, [email]);
      if (existing.rowCount && existing.rowCount > 0) {
        return NextResponse.json(
          { error: "An account with this email already exists." },
          { status: 409 }
        );
      }

      const id = crypto.randomUUID();
      const passwordHash = await hashPassword(parsed.data.password);
      await query(
        `INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)`,
        [id, email, parsed.data.name, passwordHash]
      );
      const userId = `user_${id}`;

      const prevSession = getAuthSession(req);
      if (prevSession?.guest) {
        await migrateGuestData(prevSession.uid, userId);
      }

      const user = { uid: userId, name: parsed.data.name, email, guest: false };
      const res = NextResponse.json({ user }, { status: 201 });
      attachSessionCookie(res, user);
      return res;
    } catch (err) {
      console.error("Auth register error:", err);
      return NextResponse.json(
        { error: publicErrorMessage(err, "Registration failed") },
        { status: 500 }
      );
    }
  }

  if (action === "login") {
    const body = await readJsonBody(req);
    if (!body.ok) return body.response;
    const parsed = LoginSchema.safeParse(body.data);
    if (!parsed.success) {
      return NextResponse.json({ error: "Provide a valid email and password." }, { status: 400 });
    }

    try {
      const email = parsed.data.email.toLowerCase();
      const found = await query<{ id: string; name: string; password_hash: string }>(
        `SELECT id, name, password_hash FROM users WHERE email = $1 LIMIT 1`,
        [email]
      );
      const userRow = found.rows[0];
      if (!userRow) {
        return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
      }
      const valid = await verifyPassword(parsed.data.password, userRow.password_hash);
      if (!valid) {
        return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
      }

      const userId = `user_${userRow.id}`;
      const prevSession = getAuthSession(req);
      if (prevSession?.guest) {
        await migrateGuestData(prevSession.uid, userId);
      }

      const user = {
        uid: userId,
        name: userRow.name || "Student",
        email,
        guest: false,
      };
      const res = NextResponse.json({ user });
      attachSessionCookie(res, user);
      return res;
    } catch (err) {
      console.error("Auth login error:", err);
      return NextResponse.json(
        { error: publicErrorMessage(err, "Sign in failed") },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ error: "Not found" }, { status: 404 });
}
