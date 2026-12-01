import { handle, json, notAllowed, parseReplyPayload, preflight, readBody } from "@/lib/api/http";
import { applyReply } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const POST = handle(async (req, p) => {
  const payload = parseReplyPayload(await readBody(req));
  return json({ ok: true, ...(await applyReply(p.id, payload)) });
});
export const OPTIONS = preflight;
export const GET = notAllowed(["POST"]);
export const PUT = notAllowed(["POST"]);
export const PATCH = notAllowed(["POST"]);
export const DELETE = notAllowed(["POST"]);
