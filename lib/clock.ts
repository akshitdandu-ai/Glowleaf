import type { CampaignRow } from "./db/schema";

/**
 * Injectable clock. Real wall-clock time plus a per-campaign offset that
 * POST /api/campaigns/:id/advance-time (TEST_MODE) moves forward.
 */
export function campaignNow(c: Pick<CampaignRow, "clock_offset_min">, real: Date = new Date()): Date {
  return new Date(real.getTime() + c.clock_offset_min * 60_000);
}

export const addMinutes = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);
