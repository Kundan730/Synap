import { NextRequest, NextResponse } from "next/server";
import {
  AccessToken,
  RoomAgentDispatch,
  RoomConfiguration,
  RoomServiceClient,
} from "livekit-server-sdk";
import { requireAuth } from "@/lib/auth";
import { queryFast } from "@/lib/db";
import { guardApiRequestAsync, isSafeId, isSafeRoom } from "@/lib/security";

const AGENT_NAME = "synap-tutor";

function buildRoomConfig(metadata: string): RoomConfiguration {
  return new RoomConfiguration({
    emptyTimeout: 300,
    maxParticipants: 5,
    agents: [
      new RoomAgentDispatch({
        agentName: AGENT_NAME,
        metadata,
      }),
    ],
  });
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "livekit-token", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const room = req.nextUrl.searchParams.get("room");
  const rawUsername = req.nextUrl.searchParams.get("username")?.trim() || auth.session.name;
  const topic = req.nextUrl.searchParams.get("topic")?.trim().slice(0, 160) || "";
  const goal = req.nextUrl.searchParams.get("goal")?.trim().slice(0, 180) || "";
  const uploadId = req.nextUrl.searchParams.get("uploadId")?.trim() || "";
  const rejoin = req.nextUrl.searchParams.get("rejoin") === "true";
  const checkExisting = req.nextUrl.searchParams.get("checkExisting") === "true";

  if (!isSafeRoom(room)) {
    return NextResponse.json({ error: 'Invalid or missing "room" parameter' }, { status: 400 });
  }
  if (!rawUsername || rawUsername.length > 48) {
    return NextResponse.json({ error: 'Invalid or missing "username" parameter' }, { status: 400 });
  }

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;

  if (!apiKey || !apiSecret || !wsUrl) {
    return NextResponse.json(
      { error: "LiveKit Server Environment Variables not set" },
      { status: 500 }
    );
  }

  // Enforce room ownership if a saved session already belongs to another user.
  let resolvedUploadId = isSafeId(uploadId) ? uploadId : "";
  if (rejoin || checkExisting) {
    const res = await queryFast<{ owner_id: string; upload_id: string | null }>(
      `SELECT owner_id, upload_id FROM sessions WHERE room = $1 LIMIT 1`,
      [room],
      700
    );
    const existing = res?.rows[0];
    if (existing?.owner_id && existing.owner_id !== auth.session.uid) {
      return NextResponse.json({ error: "Forbidden room" }, { status: 403 });
    }
    if (!resolvedUploadId && existing?.upload_id && isSafeId(existing.upload_id)) {
      resolvedUploadId = existing.upload_id;
    }
  }

  const dispatchMetadata = JSON.stringify({
    ownerId: auth.session.uid,
    ...(topic ? { topic } : {}),
    ...(goal ? { goal } : {}),
    ...(resolvedUploadId ? { uploadId: resolvedUploadId } : {}),
  });

  try {
    let shouldAttachRoomConfig = true;

    if (rejoin || checkExisting) {
      const httpHost = wsUrl.replace("wss://", "https://").replace("ws://", "http://");
      const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
      try {
        const rooms = await roomService.listRooms([room]);
        if (rooms.length > 0) {
          shouldAttachRoomConfig = false;
        }
      } catch {
        // Fall back to attaching roomConfig so the join succeeds.
      }
    }

    const identitySuffix = Math.random().toString(36).slice(2, 7);
    const safeIdentity = `${rawUsername.replace(/[^a-zA-Z0-9_-]/g, "_")}-${identitySuffix}`;

    const at = new AccessToken(apiKey, apiSecret, {
      identity: safeIdentity,
      name: rawUsername,
      ttl: "2h",
    });

    at.addGrant({
      roomJoin: true,
      room,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    if (shouldAttachRoomConfig) {
      at.roomConfig = buildRoomConfig(dispatchMetadata);
    }

    const token = await at.toJwt();
    return NextResponse.json({ token, uploadId: resolvedUploadId || null });
  } catch (error: unknown) {
    console.error("Error generating LiveKit token:", error);
    return NextResponse.json({ error: "Failed to generate token" }, { status: 500 });
  }
}
