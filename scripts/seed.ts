// Seeds a demo campaign from the sample roster (public/Glowleaf_Input_Template.xlsx).
// Emails go to the outbox (EMAIL_MODE=simulated). Prints the campaign id and its URL path.
import fs from "node:fs";
import path from "node:path";
import { getDb } from "../lib/db";
import { parseRoster } from "../lib/roster/parse";
import { createCampaign } from "../lib/services/campaigns";

await getDb();
const file = process.argv[2] ?? path.join(process.cwd(), "public", "Glowleaf_Input_Template.xlsx");
const roster = await parseRoster(fs.readFileSync(file));
if (!roster.ok) {
  console.error("Roster is invalid:");
  for (const e of roster.errors) console.error(` - ${e.sheet}${e.row ? ` row ${e.row}` : ""}: ${e.message}`);
  process.exit(1);
}
const { campaign_id, invitations } = await createCampaign(roster, path.basename(file));
console.log(`Seeded campaign ${campaign_id} with ${invitations.length} invitation(s).`);
console.log(`Open: /campaigns/${campaign_id}`);
process.exit(0);
