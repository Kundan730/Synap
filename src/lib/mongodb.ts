import { Db, GridFSBucket, MongoClient } from "mongodb";

declare global {
  var _mongoClientPromise: Promise<MongoClient> | undefined;
  var _mongoIndexesPromise: Promise<void> | undefined;
  var _mongoDownUntil: number | undefined;
}

const DB_NAME = process.env.MONGODB_DB || "pratyax";
const FAILURE_COOLDOWN_MS = 15_000;

function getClientPromise(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error("MONGODB_URI is not set — add it to .env.local");
  }

  if (global._mongoDownUntil && Date.now() < global._mongoDownUntil) {
    return Promise.reject(new Error("MongoDB temporarily unreachable (cooldown active)"));
  }

  if (!global._mongoClientPromise) {
    const client = new MongoClient(uri, {
      maxPoolSize: 20,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 3_500,
      connectTimeoutMS: 3_500,
    });
    global._mongoClientPromise = client.connect().catch((err) => {
      global._mongoClientPromise = undefined;
      global._mongoDownUntil = Date.now() + FAILURE_COOLDOWN_MS;
      throw err;
    });
  }

  return global._mongoClientPromise;
}

async function ensureIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection("users").createIndex({ email: 1 }, { unique: true }),
    db.collection("sessions").createIndex({ room: 1 }, { unique: true }),
    db.collection("sessions").createIndex({ ownerId: 1, updatedAt: -1 }),
    db.collection("sessions").createIndex({ updatedAt: -1 }),
    db.collection("uploads").createIndex({ ownerId: 1, createdAt: -1 }),
    db.collection("doc_chunks").createIndex({ uploadId: 1, chunkIndex: 1 }, { unique: true }),
    db.collection("doc_chunks").createIndex({ ownerId: 1, uploadId: 1 }),
    db.collection("viz_cache").createIndex({ key: 1 }, { unique: true }),
    db.collection("viz_cache").createIndex({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 }),
    db.collection("manim_jobs").createIndex({ jobId: 1 }, { unique: true }),
    db.collection("manim_jobs").createIndex({ ownerId: 1, createdAt: -1 }),
    db.collection("manim_jobs").createIndex({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 }),
    db.collection("flashcards").createIndex({ ownerId: 1, dueAt: 1 }),
    db.collection("flashcards").createIndex({ ownerId: 1, frontHash: 1 }, { unique: true }),
    db.collection("learner_profiles").createIndex({ ownerId: 1 }, { unique: true }),
    db.collection("repos").createIndex({ ownerId: 1, repoKey: 1 }, { unique: true }),
  ]);
}

export async function getDb(): Promise<Db> {
  const client = await getClientPromise();
  const db = client.db(DB_NAME);

  if (!global._mongoIndexesPromise) {
    global._mongoIndexesPromise = ensureIndexes(db).catch((err) => {
      console.warn("MongoDB index creation failed; will retry on next request:", err);
      global._mongoIndexesPromise = undefined;
      throw err;
    });
  }
  await global._mongoIndexesPromise;

  return db;
}

/**
 * Fast non-blocking DB accessor for optional caching so unreachable DB never stalls AI calls.
 */
export async function getDbFast(timeoutMs = 500): Promise<Db | null> {
  if (!process.env.MONGODB_URI) return null;
  if (global._mongoDownUntil && Date.now() < global._mongoDownUntil) return null;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      getDb(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function isDbUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /querySrv|ENOTFOUND|EAI_AGAIN|ETIMEOUT|ECONNREFUSED|MongoServerSelectionError|MongoNetworkError|cooldown active|MONGODB_URI/i.test(
    msg
  );
}

export function formatDbError(err: unknown, fallback = "Database is currently unreachable."): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/querySrv|ENOTFOUND|EAI_AGAIN/i.test(msg)) {
    return "Cannot reach MongoDB (DNS lookup failed). Your Atlas cluster may be paused or your network may block SRV lookups.";
  }
  if (/cooldown active|ECONNREFUSED|ETIMEOUT|MongoServerSelectionError|MongoNetworkError/i.test(msg)) {
    return "Database is temporarily offline. Check your MongoDB Atlas status and try again.";
  }
  if (/MONGODB_URI/i.test(msg)) {
    return "Database connection is not configured (missing MONGODB_URI).";
  }
  return fallback;
}

export function getGridFSBucket(db: Db, bucketName = "manim_videos"): GridFSBucket {
  return new GridFSBucket(db, { bucketName });
}
