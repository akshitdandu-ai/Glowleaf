import { DatabaseUnavailableError } from "../db";
import { AppError, badRequest } from "./errors";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
  "Access-Control-Max-Age": "86400",
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS_HEADERS },
  });
}

export function errorResponse(e: unknown): Response {
  if (e instanceof AppError) return json({ ok: false, error: e.message, code: e.code, ...e.extra }, e.status);
  if (e instanceof DatabaseUnavailableError) {
    console.error("[api] database unavailable:", e.message);
    return json({ ok: false, error: "The database is not available right now. Please try again shortly.", code: "database_unavailable" }, 503);
  }
  console.error("[api] unhandled error:", e);
  // never leak a stack trace or an HTML error page
  return json({ ok: false, error: "Internal server error.", code: "internal_error" }, 500);
}

type Params = Record<string, string>;
export type RouteCtx = { params: Promise<Params> };

/** Wrap every handler: try/catch, JSON errors only. */
export function handle(fn: (req: Request, params: Params) => Promise<Response>) {
  return async (req: Request, ctx?: RouteCtx): Promise<Response> => {
    try {
      return await fn(req, ctx?.params ? await ctx.params : {});
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export const preflight = () => new Response(null, { status: 204, headers: CORS_HEADERS });

export const notAllowed = (allowed: string[]) => async (): Promise<Response> =>
  new Response(JSON.stringify({ ok: false, error: `Method not allowed. Use: ${allowed.join(", ")}.`, code: "method_not_allowed" }), {
    status: 405,
    headers: { "content-type": "application/json; charset=utf-8", Allow: allowed.join(", "), ...CORS_HEADERS },
  });

/** Parse a JSON / form body into a plain object. Malformed JSON -> 400. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("application/x-www-form-urlencoded") || ct.includes("multipart/form-data")) {
    try {
      const fd = await req.formData();
      const out: Record<string, unknown> = {};
      fd.forEach((v, k) => { if (typeof v === "string") out[k] = v; });
      return out;
    } catch {
      throw badRequest("Could not read the form body.", "bad_body");
    }
  }
  const raw = await req.text();
  if (!raw.trim()) throw badRequest("Request body is empty. Send JSON.", "empty_body");
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    throw badRequest("Malformed JSON body.", "malformed_json");
  }
}

const pick = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

export interface ReplyPayload {
  invite_id: string;
  body: string;
  from?: string;
  campaign_id?: string;
}

/**
 * Tolerant reply parsing: invite_id may come as invite_id / inviteId / ..., or be parsed from a
 * "[INV-XXX]" subject (inbound-email style). The text may be body / reply / text / message.
 */
export function parseReplyPayload(o: Record<string, unknown>): ReplyPayload {
  let invite = pick(o, ["invite_id", "inviteId", "invitation_id", "invitationId", "invite", "id"]);
  const subject = pick(o, ["subject", "Subject"]);
  if ((typeof invite !== "string" || !invite.trim()) && typeof subject === "string") {
    const m = /\[?\b(INV-[A-Za-z0-9_-]+)\b\]?/i.exec(subject);
    if (m) invite = m[1];
  }
  if (typeof invite !== "string" || !invite.trim()) {
    throw badRequest('Missing "invite_id" (or a subject containing [INV-XXX]).', "missing_invite_id");
  }
  const body = pick(o, ["body", "reply", "text", "message", "content", "reply_text", "plain", "stripped-text", "stripped_text"]);
  if (typeof body !== "string" || !body.trim()) throw badRequest('Missing "body": the creator reply text.', "missing_body");
  const from = pick(o, ["from", "sender", "creator_email", "email"]);
  const campaign = pick(o, ["campaign_id", "campaignId", "campaign"]);
  return {
    invite_id: invite.trim().replace(/^\[|\]$/g, ""),
    body,
    from: typeof from === "string" ? from : undefined,
    campaign_id: typeof campaign === "string" ? campaign : undefined,
  };
}
