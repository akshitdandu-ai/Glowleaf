import { handle, json, notAllowed, preflight } from "@/lib/api/http";
import { getCampaignView } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = handle(async (_req, p) => json({ ok: true, ...(await getCampaignView(p.id)) }));
export const OPTIONS = preflight;
export const POST = notAllowed(["GET"]);
export const PUT = notAllowed(["GET"]);
export const PATCH = notAllowed(["GET"]);
export const DELETE = notAllowed(["GET"]);
