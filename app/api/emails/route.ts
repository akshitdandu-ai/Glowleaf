import { handle, json, notAllowed, preflight } from "@/lib/api/http";
import { getAllEmails } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const GET = handle(async () => {
  const emails = await getAllEmails();
  return json({ ok: true, count: emails.length, emails });
});
export const OPTIONS = preflight;
export const POST = notAllowed(["GET"]);
export const PUT = notAllowed(["GET"]);
export const PATCH = notAllowed(["GET"]);
export const DELETE = notAllowed(["GET"]);
