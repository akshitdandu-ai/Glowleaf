import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { Db } from "./index";

/**
 * Tiny migration runner over the drizzle-kit generated SQL in ./drizzle.
 * Runs inside ONE transaction guarded by a transaction-level advisory lock, so it is safe when
 * several cold serverless instances start at once and works through Supabase's Transaction pooler (port 6543), where session-level locks are not available.
 */
export async function runMigrations(db: Db, dir = path.join(process.cwd(), "drizzle")): Promise<number> {
  const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  let applied = 0;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(727274)`);
    await tx.execute(sql`create table if not exists app_migrations (tag text primary key, applied_at timestamptz not null default now())`);
    const done = new Set(rowsOf<{ tag: string }>(await tx.execute(sql`select tag from app_migrations`)).map((r) => r.tag));
    for (const { tag } of journal.entries) {
      if (done.has(tag)) continue;
      const text = fs.readFileSync(path.join(dir, `${tag}.sql`), "utf8");
      for (const stmt of text.split("--> statement-breakpoint")) {
        if (stmt.trim()) await tx.execute(sql.raw(stmt));
      }
      await tx.execute(sql`insert into app_migrations (tag) values (${tag})`);
      applied++;
    }
  });
  return applied;
}

/** postgres-js returns an array, PGlite returns { rows } - normalise. */
export function rowsOf<T = Record<string, unknown>>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  const r = res as { rows?: T[] };
  return r?.rows ?? [];
}
