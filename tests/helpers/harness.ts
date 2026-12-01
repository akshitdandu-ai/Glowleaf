import { GET as getCampaign } from "@/app/api/campaigns/[id]/route";
import { GET as getEmailsRoute } from "@/app/api/campaigns/[id]/emails/route";
import { GET as getSummaryRoute } from "@/app/api/campaigns/[id]/summary/route";
import { POST as postReply } from "@/app/api/campaigns/[id]/replies/route";
import { POST as postAdvance } from "@/app/api/campaigns/[id]/advance-time/route";
import { POST as postUpload } from "@/app/api/campaigns/route";
import { POST as postInbound } from "@/app/api/replies/route";
import { buildXlsx, xlsxFile, C001, INV001, type Spec } from "./workbook";

export { C001, INV001, buildXlsx };

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const jsonReq = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function parse(res: Response) {
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { throw new Error(`Non-JSON response (${res.status}): ${text.slice(0, 200)}`); }
  return { status: res.status, body, headers: res.headers };
}

export async function upload(spec: Spec | Buffer = {}) {
  const buf = Buffer.isBuffer(spec) ? spec : await buildXlsx(spec);
  const fd = new FormData();
  fd.set("file", xlsxFile(buf));
  return parse(await postUpload(new Request("http://t/api/campaigns", { method: "POST", body: fd })));
}
export const reply = async (cid: string, invite_id: string, body: string) =>
  parse(await postReply(jsonReq(`http://t/api/campaigns/${cid}/replies`, { invite_id, body }), ctx(cid)));
export const inbound = async (payload: unknown) => parse(await postInbound(jsonReq("http://t/api/replies", payload)));
export const advance = async (cid: string, minutes: number) =>
  parse(await postAdvance(jsonReq(`http://t/api/campaigns/${cid}/advance-time`, { minutes }), ctx(cid)));
export const view = async (cid: string) => parse(await getCampaign(new Request(`http://t/api/campaigns/${cid}`), ctx(cid)));
export const outbox = async (cid: string) => (await parse(await getEmailsRoute(new Request("http://t/x"), ctx(cid)))).body.emails as any[];
export const summary = async (cid: string) => (await parse(await getSummaryRoute(new Request("http://t/x"), ctx(cid)))).body;

/** Upload the standard one-creator roster and return the campaign id. */
export async function startCampaign(spec: Spec = {}) {
  const r = await upload(spec);
  if (r.status !== 201) throw new Error(`upload failed: ${JSON.stringify(r.body)}`);
  return r.body.campaign_id as string;
}

export const toCreator = (emails: any[]) => emails.filter((e) => e.to === "riya.kapoor@example.com");
export const toManager = (emails: any[]) => emails.filter((e) => e.to === "manager@example.com");
