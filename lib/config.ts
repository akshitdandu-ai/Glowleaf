/** All env is read lazily (at call time) so tests can change it and nothing is frozen at import. */
function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export const config = {
  reminderAfterMin: () => int("REMINDER_AFTER_MIN", 30),
  noResponseAfterReminderMin: () => int("NO_RESPONSE_AFTER_REMINDER_MIN", 30),
  campaignDeadlineMin: () => int("CAMPAIGN_DEADLINE_MIN", 120),
  testMode: () => (process.env.TEST_MODE ?? "").trim().toLowerCase() === "true",
  emailMode: (): "simulated" | "resend" =>
    (process.env.EMAIL_MODE ?? "simulated").trim().toLowerCase() === "resend" ? "resend" : "simulated",
  anthropicModel: () => process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-5-5",
  anthropicKey: () => process.env.ANTHROPIC_API_KEY?.trim() || "",
  resendKey: () => process.env.RESEND_API_KEY?.trim() || "",
  emailFrom: () => process.env.EMAIL_FROM?.trim() || "Glowleaf Skincare <onboarding@resend.dev>",
  databaseUrl: () => process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim() || "",
};
