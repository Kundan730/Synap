import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { guardApiRequestAsync, publicErrorMessage, readJsonBody } from "@/lib/security";

const ProfilePatchSchema = z.object({
  preferredStyle: z.enum(["concise", "visual", "socratic", "deep"]).optional(),
  addMastered: z.string().trim().min(1).max(80).optional(),
  addWeakSpot: z.string().trim().min(1).max(80).optional(),
  removeWeakSpot: z.string().trim().min(1).max(80).optional(),
});

interface ProfileRow {
  owner_id: string;
  preferred_style: "concise" | "visual" | "socratic" | "deep";
  mastered_concepts: string[];
  weak_spots: string[];
}

function toDto(row?: ProfileRow, fallbackOwnerId?: string) {
  return {
    ownerId: row?.owner_id ?? fallbackOwnerId ?? "",
    preferredStyle: row?.preferred_style ?? "visual",
    masteredConcepts: Array.isArray(row?.mastered_concepts) ? row.mastered_concepts : [],
    weakSpots: Array.isArray(row?.weak_spots) ? row.weak_spots : [],
  };
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "memory-get", limit: 60, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  try {
    const res = await query<ProfileRow>(
      `SELECT owner_id, preferred_style, mastered_concepts, weak_spots
       FROM learner_profiles WHERE owner_id = $1 LIMIT 1`,
      [auth.session.uid]
    );
    return NextResponse.json({ profile: toDto(res.rows[0], auth.session.uid) });
  } catch (err) {
    console.error("Memory GET error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to load learner profile") },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "memory-patch", limit: 40, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody(req);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = ProfilePatchSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid profile update" }, { status: 400 });
  }

  try {
    const existingRes = await query<ProfileRow>(
      `SELECT owner_id, preferred_style, mastered_concepts, weak_spots
       FROM learner_profiles WHERE owner_id = $1 LIMIT 1`,
      [auth.session.uid]
    );
    const curr = toDto(existingRes.rows[0], auth.session.uid);

    const preferredStyle = parsed.data.preferredStyle ?? curr.preferredStyle;
    const masteredSet = new Set(curr.masteredConcepts);
    if (parsed.data.addMastered) masteredSet.add(parsed.data.addMastered);
    const weakSet = new Set(curr.weakSpots);
    if (parsed.data.addWeakSpot) weakSet.add(parsed.data.addWeakSpot);
    if (parsed.data.removeWeakSpot) weakSet.delete(parsed.data.removeWeakSpot);

    const mastered = Array.from(masteredSet).slice(-40);
    const weak = Array.from(weakSet).slice(-40);

    const up = await query<ProfileRow>(
      `INSERT INTO learner_profiles (owner_id, preferred_style, mastered_concepts, weak_spots, created_at, updated_at)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, NOW(), NOW())
       ON CONFLICT (owner_id) DO UPDATE SET
         preferred_style = EXCLUDED.preferred_style,
         mastered_concepts = EXCLUDED.mastered_concepts,
         weak_spots = EXCLUDED.weak_spots,
         updated_at = NOW()
       RETURNING owner_id, preferred_style, mastered_concepts, weak_spots`,
      [auth.session.uid, preferredStyle, JSON.stringify(mastered), JSON.stringify(weak)]
    );

    return NextResponse.json({ profile: toDto(up.rows[0], auth.session.uid) });
  } catch (err) {
    console.error("Memory PATCH error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to update learner profile") },
      { status: 500 }
    );
  }
}
