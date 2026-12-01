import { handle, json, notAllowed, preflight } from "@/lib/api/http";
import { getEmails } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = handle(async (_req, p) => {
  const emails = await getEmails(p.id);
  return json({ ok: true, campaign_id: p.id, count: emails.length, emails });
});
export const OPTIONS = preflight;
export const POST = notAllowed(["GET"]);
export const PUT = notAllowed(["GET"]);
export const PATCH = notAllowed(["GET"]);
export const DELETE = notAllowed(["GET"]);
