import { json, notAllowed, preflight } from "@/lib/api/http";

export const dynamic = "force-dynamic";
export const GET = async () => json({ ok: true });
export const OPTIONS = preflight;
export const POST = notAllowed(["GET"]);
export const PUT = notAllowed(["GET"]);
export const PATCH = notAllowed(["GET"]);
export const DELETE = notAllowed(["GET"]);
