import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import type { PgDatabase } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { config } from "../config";
import { runMigrations } from "./migrate";
import { sanitizeDatabaseUrl } from "./url";
import * as schema from "./schema";

export type Db = PgDatabase<any, typeof schema>;

export class DatabaseUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

const g = globalThis as unknown as { __glowleafDb?: Promise<Db> };

async function open(): Promise<Db> {
  const url = config.databaseUrl();
  let db: Db;
  if (url) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    if (/@db\.[a-z0-9]+\.supabase\.co/i.test(url) || /:5432\//.test(url) && /supabase/i.test(url)) {
      console.warn(
        "[db] DATABASE_URL looks like a Supabase DIRECT connection. On Vercel serverless use the Transaction pooler string (host *.pooler.supabase.com, port 6543).",
      );
    }
    // Supabase Transaction pooler (Supavisor, port 6543): no session state and no prepared statements.
    // Everything this app needs (row locks, advisory xact locks) lives inside a single transaction, which is safe here.
    const client = postgres(sanitizeDatabaseUrl(url), {
      ssl: local ? false : "require",
      prepare: false,
      max: 3, // small per-instance pool: each serverless instance handles few concurrent requests
      idle_timeout: 20,
      connect_timeout: 15,
    });
    db = drizzlePg(client, { schema }) as unknown as Db;
  } else if (process.env.NODE_ENV === "production") {
    // Serverless instances are stateless: an embedded database would silently lose data between invocations.
    throw new DatabaseUnavailableError("DATABASE_URL is not configured on the server.");
  } else {
    // Local dev / tests only (this branch is compiled out of production builds, so PGlite never ships to Vercel).
    // In-memory unless PGLITE_DIR is set.
    const mod = await import("./pglite");
    db = (await mod.createPglite(process.env.PGLITE_DIR || undefined)) as unknown as Db;
  }
  try {
    await runMigrations(db);
  } catch (e) {
    throw new DatabaseUnavailableError(`Could not prepare the database: ${(e as Error).message}`);
  }
  return db;
}

/** Lazy singleton. A failed connection is not cached, so the next request retries. */
export function getDb(): Promise<Db> {
  if (!g.__glowleafDb) {
    g.__glowleafDb = open().catch((e) => {
      g.__glowleafDb = undefined;
      throw e instanceof DatabaseUnavailableError ? e : new DatabaseUnavailableError(`Database unreachable: ${(e as Error).message}`);
    });
  }
  return g.__glowleafDb;
}

/** Test helper: drop the cached connection. */
export function resetDbForTests() {
  g.__glowleafDb = undefined;
}

export { schema };
