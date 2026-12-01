import { config } from "../config";

export interface OutboundMessage {
  to: string;
  subject: string;
  body: string;
}

/** Real delivery channel. The outbox table is ALWAYS written; the provider only adds real delivery. */
export interface EmailProvider {
  readonly name: "simulated" | "resend";
  send(msg: OutboundMessage): Promise<{ id?: string }>;
}

/** Default: nothing leaves the system; the outbox row IS the email. */
export const simulatedProvider: EmailProvider = {
  name: "simulated",
  async send() {
    return {};
  },
};

export const resendProvider: EmailProvider = {
  name: "resend",
  async send(msg) {
    const key = config.resendKey();
    if (!key) throw new Error("EMAIL_MODE=resend but RESEND_API_KEY is not set");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        signal: ctrl.signal,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from: config.emailFrom(), to: [msg.to], subject: msg.subject, text: msg.body }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok) throw new Error(`Resend ${res.status}: ${data.message ?? "send failed"}`);
      return { id: data.id };
    } finally {
      clearTimeout(timer);
    }
  },
};

let override: EmailProvider | null = null;
/** Test hook. */
export function __setEmailProvider(p: EmailProvider | null) {
  override = p;
}
export function getProvider(): EmailProvider {
  if (override) return override;
  return config.emailMode() === "resend" ? resendProvider : simulatedProvider;
}
