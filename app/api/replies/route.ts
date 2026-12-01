import { badRequest, notFound } from "@/lib/api/errors";
import { handle, json, notAllowed, parseReplyPayload, preflight, readBody } from "@/lib/api/http";
import { applyReply, findCampaignForInvite } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Inbound-email style: { subject: "Re: [INV-001] ...", body: "..." } (or an explicit invite_id).
 * Invite IDs repeat across uploads, so the campaign is the optional "campaign_id"; without it the
 * most recent campaign that holds an OPEN invitation with that ID is used.
 */
export const POST = handle(async (req) => {
  const payload = parseReplyPayload(await readBody(req));
  const campaignId = payload.campaign_id ?? (await findCampaignForInvite(payload.invite_id));
  if (!campaignId) throw notFound(`No campaign contains an invitation "${payload.invite_id}".`, "invite_not_found");
  if (!payload.body) throw badRequest("Missing body.", "missing_body");
  return json({ ok: true, campaign_id: campaignId, ...(await applyReply(campaignId, payload)) });
});
export const OPTIONS = preflight;
export const GET = notAllowed(["POST"]);
export const PUT = notAllowed(["POST"]);
export const PATCH = notAllowed(["POST"]);
export const DELETE = notAllowed(["POST"]);
