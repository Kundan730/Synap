import { NextRequest, NextResponse } from "next/server";
import { DataPacket_Kind, RoomServiceClient } from "livekit-server-sdk";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { queryFast } from "@/lib/db";
import {
  guardApiRequestAsync,
  isSafeRoom,
  publicErrorMessage,
  readJsonBody,
} from "@/lib/security";

const RelayBodySchema = z.discriminatedUnion("type", [
  z.object({
    room: z.string().min(1).max(64),
    type: z.literal("USER_TEXT"),
    id: z.string().max(80).optional(),
    text: z.string().min(1).max(12_000),
  }),
  z.object({
    room: z.string().min(1).max(64),
    type: z.literal("WHITEBOARD_SYNC"),
    payload: z.record(z.string(), z.unknown()),
  }),
]);

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "livekit-send", limit: 90, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyRes = await readJsonBody<unknown>(req);
  if (!bodyRes.ok) return bodyRes.response;

  const parsed = RelayBodySchema.safeParse(bodyRes.data);
  if (!parsed.success || !isSafeRoom(parsed.data.room)) {
    return NextResponse.json({ error: "Invalid relay payload" }, { status: 400 });
  }

  const { room } = parsed.data;

  // Enforce room ownership if a saved session exists for this room.
  const ownerRes = await queryFast<{ owner_id: string }>(
    `SELECT owner_id FROM sessions WHERE room = $1 LIMIT 1`,
    [room],
    700
  );
  const existingOwner = ownerRes?.rows[0]?.owner_id;
  if (existingOwner && existingOwner !== auth.session.uid) {
    return NextResponse.json({ error: "Forbidden room" }, { status: 403 });
  }

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
  if (!apiKey || !apiSecret || !wsUrl) {
    return NextResponse.json({ error: "LiveKit server env vars not set" }, { status: 500 });
  }

  const wirePayload =
    parsed.data.type === "USER_TEXT"
      ? { type: "USER_TEXT", id: parsed.data.id, text: parsed.data.text }
      : { type: "WHITEBOARD_SYNC", ...parsed.data.payload };

  const bytes = new TextEncoder().encode(JSON.stringify(wirePayload));
  if (bytes.byteLength > 32_000) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  try {
    const httpHost = wsUrl.replace("wss://", "https://").replace("ws://", "http://");
    const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
    await roomService.sendData(room, bytes, DataPacket_Kind.RELIABLE, {
      topic: "synap.relay",
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("LiveKit sendData relay error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to relay message to live room") },
      { status: 502 }
    );
  }
}
