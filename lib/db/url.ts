/**
 * Supabase's pooled connection strings can carry query parameters that are meant for the pooler / other
 * tools (e.g. `supa=base-pooler.x`, `pgbouncer=true`). postgres-js forwards unknown parameters to the
 * server as startup options, which Postgres rejects, so drop them. TLS is forced separately.
 */
export function sanitizeDatabaseUrl(raw: string): string {
  try {
    const u = new URL(raw);
    for (const key of ["supa", "pgbouncer", "sslmode", "sslcert", "sslkey", "sslrootcert", "schema", "connection_limit", "pool_timeout"]) {
      u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return raw;
  }
}
