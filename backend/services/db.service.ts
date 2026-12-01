import pg from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.warn("[db] DATABASE_URL is not set - authentication endpoints will fail.");
}

/*
 * The database is Neon (serverless Postgres). Two things make opening a connection slow:
 *   - after a few idle minutes Neon suspends the compute, and the next connection waits
 *     for it to start (several seconds);
 *   - every new connection does TCP + TLS + SCRAM auth over a long round trip (~1.5s here).
 * A 10s connect timeout was too tight for a cold start, so requests failed with
 * "Connection terminated due to connection timeout". The timeout is now generous, and a
 * connection that fails while being opened is retried once (nothing was sent yet, so a
 * retry is always safe).
 */
export const pool = new pg.Pool({
  connectionString,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 30_000,
  // Detects connections silently dropped by NATs / the Neon proxy instead of hanging on them.
  keepAlive: true,
});

pool.on("error", (error) => console.error("[db] idle client error:", error.message));

// Errors raised while a connection is being opened (cold start, network blip, proxy reset).
export const isConnectionError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: string }).code;
  return (
    /connection timeout|Connection terminated|timeout exceeded when trying to connect/i.test(error.message) ||
    ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "57P01", "57P03"].includes(code ?? "")
  );
};

// pool.connect() with one retry on connection errors.
export async function connect(): Promise<pg.PoolClient> {
  try {
    return await pool.connect();
  } catch (error) {
    if (!isConnectionError(error)) throw error;
    console.warn(`[db] connect failed (${(error as Error).message}), retrying`);
    return pool.connect();
  }
}

// Runs one statement on a pooled connection. Only opening the connection is retried,
// never the statement itself, so writes are not applied twice.
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  const client = await connect();
  try {
    return await client.query<T>(text, params);
  } finally {
    client.release();
  }
}

// Creates the auth, OAuth and chat-history tables if missing. Every statement is a no-op on an existing
// database: "User" was created earlier through Prisma.
export async function ensureAuthSchema(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "User" (
      "id"            TEXT PRIMARY KEY,
      "name"          TEXT,
      "email"         TEXT NOT NULL,
      "emailVerified" TIMESTAMP(3),
      "image"         TEXT,
      "password"      TEXT,
      "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt"     TIMESTAMP(3) NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User" ("email");

    CREATE TABLE IF NOT EXISTS "RefreshToken" (
      "id"         TEXT PRIMARY KEY,
      "userId"     TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
      "tokenHash"  TEXT NOT NULL UNIQUE,
      "familyId"   TEXT NOT NULL,
      "expiresAt"  TIMESTAMPTZ NOT NULL,
      "revokedAt"  TIMESTAMPTZ,
      "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
      "userAgent"  TEXT
    );
    CREATE INDEX IF NOT EXISTS "RefreshToken_userId_idx" ON "RefreshToken" ("userId");
    CREATE INDEX IF NOT EXISTS "RefreshToken_familyId_idx" ON "RefreshToken" ("familyId");

    CREATE TABLE IF NOT EXISTS "OAuthAccount" (
      "provider"          TEXT NOT NULL CHECK ("provider" IN ('google', 'github')),
      "providerAccountId" TEXT NOT NULL,
      "userId"            TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
      "createdAt"         TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY ("provider", "providerAccountId")
    );
    CREATE INDEX IF NOT EXISTS "OAuthAccount_userId_idx" ON "OAuthAccount" ("userId");

    CREATE TABLE IF NOT EXISTS "ChatMessage" (
      "id"        BIGSERIAL PRIMARY KEY,
      "userId"    TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
      "owner"     TEXT NOT NULL,
      "repo"      TEXT NOT NULL,
      "role"      TEXT NOT NULL CHECK ("role" IN ('user', 'assistant')),
      "content"   TEXT NOT NULL,
      "meta"      JSONB,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS "ChatMessage_thread_idx" ON "ChatMessage" ("userId", "owner", "repo", "id");
  `);
}
