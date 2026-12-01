import { AppError, badRequest } from "@/lib/api/errors";
import { handle, json, notAllowed, preflight, readBody } from "@/lib/api/http";
import { config } from "@/lib/config";
import { advanceTime, requireCampaign } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const POST = handle(async (req, p) => {
  if (!config.testMode()) throw new AppError(403, "advance-time is only available when TEST_MODE=true.", "test_mode_disabled");
  await requireCampaign(p.id);
  const body = await readBody(req);
  const raw = body.minutes;
  const minutes = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0 || minutes > 525_600) {
    throw badRequest('"minutes" must be a number between 0 and 525600.', "invalid_minutes");
  }
  return json({ ok: true, campaign_id: p.id, ...(await advanceTime(p.id, minutes)) });
});
export const OPTIONS = preflight;
export const GET = notAllowed(["POST"]);
export const PUT = notAllowed(["POST"]);
export const PATCH = notAllowed(["POST"]);
export const DELETE = notAllowed(["POST"]);
