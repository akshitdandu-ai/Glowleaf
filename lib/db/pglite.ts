// Isolated so the (large) PGlite WASM build is never pulled into the production bundle:
// it is only loaded when there is no DATABASE_URL (local dev and tests).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "./schema";

export async function createPglite(dataDir?: string) {
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  await client.waitReady;
  return drizzle(client, { schema });
}
