import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

declare global {
  var _pgPool: Pool | undefined;
  var _pgSchemaPromise: Promise<void> | undefined;
  var _pgDownUntil: number | undefined;
}

const FAILURE_COOLDOWN_MS = 10_000;

function getConnectionString(): string {
  const url =
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING;
  if (!url) {
    throw new Error("DATABASE_URL is not configured — link a Neon project or add it to .env.local");
  }
  return url;
}

function getPool(): Pool {
  if (global._pgDownUntil && Date.now() < global._pgDownUntil) {
    throw new Error("Database temporarily unreachable (cooldown active)");
  }

  const connectionString = getConnectionString();
  if (!global._pgPool) {
    const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/i.test(connectionString);
    global._pgPool = new Pool({
      connectionString,
      max: 12,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 5_000,
      ssl: isLocal ? false : { rejectUnauthorized: true },
    });
    global._pgPool.on("error", (err) => {
      console.warn("Postgres pool idle client error:", err.message);
    });
  }

  return global._pgPool;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    room TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    topic TEXT NOT NULL,
    upload_id TEXT,
    view_mode TEXT NOT NULL DEFAULT 'mermaid',
    used_modes JSONB NOT NULL DEFAULT '["mermaid"]'::jsonb,
    message_count INT NOT NULL DEFAULT 0,
    state JSONB NOT NULL DEFAULT '{}'::jsonb,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_owner_updated ON sessions (owner_id, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions (updated_at DESC)`,
  `ALTER TABLE sessions ADD COLUMN IF NOT EXISTS thumbnail TEXT`,
  `ALTER TABLE sessions ADD COLUMN IF NOT EXISTS share_token TEXT`,
  `ALTER TABLE sessions ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_share_token ON sessions (share_token) WHERE share_token IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    size_bytes INT NOT NULL,
    pages INT,
    title TEXT NOT NULL,
    concepts JSONB NOT NULL DEFAULT '[]'::jsonb,
    text TEXT NOT NULL,
    truncated BOOLEAN NOT NULL DEFAULT FALSE,
    chunk_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_uploads_owner_created ON uploads (owner_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS doc_chunks (
    upload_id TEXT NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    chunk_index INT NOT NULL,
    owner_id TEXT NOT NULL,
    title TEXT,
    text TEXT NOT NULL,
    embedding JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (upload_id, chunk_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_doc_chunks_owner_upload ON doc_chunks (owner_id, upload_id)`,
  `CREATE TABLE IF NOT EXISTS viz_cache (
    key TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_viz_cache_created ON viz_cache (created_at)`,
  `CREATE TABLE IF NOT EXISTS manim_videos (
    id TEXT PRIMARY KEY,
    owner_id TEXT,
    content_type TEXT NOT NULL DEFAULT 'video/mp4',
    size_bytes INT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS manim_jobs (
    job_id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    topic TEXT NOT NULL,
    status TEXT NOT NULL,
    video_url TEXT,
    cached BOOLEAN NOT NULL DEFAULT FALSE,
    size_bytes INT,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_manim_jobs_owner_created ON manim_jobs (owner_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS flashcards (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    front_hash TEXT NOT NULL,
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT 'General Learning',
    room TEXT,
    interval_days INT NOT NULL DEFAULT 0,
    ease_factor DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    repetitions INT NOT NULL DEFAULT 0,
    lapses INT NOT NULL DEFAULT 0,
    due_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_id, front_hash)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_flashcards_owner_due ON flashcards (owner_id, due_at ASC)`,
  `CREATE TABLE IF NOT EXISTS learner_profiles (
    owner_id TEXT PRIMARY KEY,
    preferred_style TEXT NOT NULL DEFAULT 'visual',
    mastered_concepts JSONB NOT NULL DEFAULT '[]'::jsonb,
    weak_spots JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
];

async function initSchema(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    for (const stmt of SCHEMA_STATEMENTS) {
      await client.query(stmt);
    }
  } finally {
    client.release();
  }
}

export async function ensureDb(): Promise<Pool> {
  const pool = getPool();
  if (!global._pgSchemaPromise) {
    global._pgSchemaPromise = initSchema(pool).catch((err) => {
      global._pgSchemaPromise = undefined;
      global._pgDownUntil = Date.now() + FAILURE_COOLDOWN_MS;
      throw err;
    });
  }
  await global._pgSchemaPromise;
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const pool = await ensureDb();
  try {
    return await pool.query<T>(text, params);
  } catch (err) {
    if (isDbUnavailableError(err)) {
      global._pgDownUntil = Date.now() + FAILURE_COOLDOWN_MS;
    }
    throw err;
  }
}

export async function queryFast<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  timeoutMs = 1200
): Promise<QueryResult<T> | null> {
  const hasUrl = Boolean(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.DATABASE_URL_UNPOOLED ||
      process.env.POSTGRES_URL_NON_POOLING
  );
  if (!hasUrl) return null;
  if (global._pgDownUntil && Date.now() < global._pgDownUntil) return null;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      query<T>(text, params),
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

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = await ensureDb();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function isDbUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /ENOTFOUND|EAI_AGAIN|ETIMEOUT|ECONNREFUSED|ECONNRESET|Connection terminated|cooldown active|DATABASE_URL|timeout/i.test(
    msg
  );
}

export function formatDbError(err: unknown, fallback = "Database is currently unreachable."): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) {
    return "Cannot reach the Postgres database (DNS lookup failed). Check your DATABASE_URL and network.";
  }
  if (/cooldown active|ECONNREFUSED|ECONNRESET|ETIMEOUT|Connection terminated|timeout/i.test(msg)) {
    return "Database is temporarily offline. Please try again in a moment.";
  }
  if (/DATABASE_URL/i.test(msg)) {
    return "Database connection is not configured (missing DATABASE_URL).";
  }
  return fallback;
}
