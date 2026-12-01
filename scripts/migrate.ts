// Applies the SQL in ./drizzle to DATABASE_URL (Supabase Transaction pooler string). Idempotent.
// getDb() runs the migrations as part of connecting, so this just connects and reports.
import { getDb } from "../lib/db";
import { rowsOf } from "../lib/db/migrate";
import { sql } from "drizzle-orm";

const db = await getDb();
const applied = rowsOf<{ tag: string }>(await db.execute(sql`select tag from app_migrations order by tag`));
console.log(`Database ready. Applied migrations: ${applied.map((r) => r.tag).join(", ") || "(none)"}`);
process.exit(0);
