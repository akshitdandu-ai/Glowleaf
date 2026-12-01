import { badRequest, AppError } from "@/lib/api/errors";
import { handle, json, notAllowed, preflight } from "@/lib/api/http";
import { parseRoster } from "@/lib/roster/parse";
import { createCampaign, recordRejectedUpload } from "@/lib/services/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const MAX_BYTES = 8 * 1024 * 1024;

async function getUpload(req: Request): Promise<{ buffer: Buffer; name: string }> {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  // raw .xlsx body is accepted too
  if (ct.includes("spreadsheetml") || ct.includes("application/octet-stream")) {
    return { buffer: Buffer.from(await req.arrayBuffer()), name: req.headers.get("x-filename") ?? "upload.xlsx" };
  }
  if (!ct.includes("multipart/form-data")) {
    throw badRequest('Send the roster as multipart/form-data with the .xlsx in a form field named "file".', "wrong_content_type");
  }
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    throw badRequest("Could not read the multipart form body.", "bad_body");
  }
  let file = fd.get("file");
  if (!(file instanceof File)) {
    file = null;
    fd.forEach((v) => { if (!file && v instanceof File) file = v; });
  }
  if (!(file instanceof File)) throw badRequest('No file received. Attach the .xlsx in a form field named "file".', "missing_file");
  if (file.size > MAX_BYTES) throw new AppError(413, "The file is too large (limit 8 MB).", "file_too_large");
  return { buffer: Buffer.from(await file.arrayBuffer()), name: file.name || "upload.xlsx" };
}

export const POST = handle(async (req) => {
  const { buffer, name } = await getUpload(req);
  const roster = await parseRoster(buffer);
  if (!roster.ok) {
    // nothing goes to creators; the manager(s) are told what is wrong
    const rejected = await recordRejectedUpload(roster, name);
    return json(
      {
        ok: false,
        error: `The roster has ${roster.errors.length} problem${roster.errors.length === 1 ? "" : "s"}. Nothing was sent to creators.`,
        errors: roster.errors,
        warnings: roster.warnings,
        campaign_id: rejected.campaign_id,
        emails_sent: rejected.emails_sent,
      },
      422,
    );
  }
  const created = await createCampaign(roster, name);
  return json({ ok: true, ...created, warnings: roster.warnings }, 201);
});
export const OPTIONS = preflight;
export const GET = notAllowed(["POST"]);
export const PUT = notAllowed(["POST"]);
export const PATCH = notAllowed(["POST"]);
export const DELETE = notAllowed(["POST"]);
