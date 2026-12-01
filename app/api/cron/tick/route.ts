import { handle, json, preflight } from "@/lib/api/http";
import { tickAll } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Vercel Cron calls GET. Idempotent, so it is safe to leave open (the app has no auth by design).
const run = handle(async () => json({ ok: true, ...(await tickAll()) }));
export const GET = run;
export const POST = run;
export const OPTIONS = preflight;
