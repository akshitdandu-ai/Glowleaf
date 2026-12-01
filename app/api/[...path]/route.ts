import { json, preflight } from "@/lib/api/http";

export const dynamic = "force-dynamic";
const nf = async () => json({ ok: false, error: "No such API route.", code: "not_found" }, 404);
export const GET = nf;
export const POST = nf;
export const PUT = nf;
export const PATCH = nf;
export const DELETE = nf;
export const OPTIONS = preflight;
