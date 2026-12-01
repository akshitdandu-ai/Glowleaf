import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/** One uploaded roster = one campaign. `clock_offset_min` is the per-campaign injectable clock. */
export const campaigns = pgTable("campaigns", {
  id: text("id").primaryKey(),
  status: text("status").notNull().default("active"), // active | rejected
  filename: text("filename"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull(),
  clock_offset_min: integer("clock_offset_min").notNull().default(0),
  // Timer config is snapshotted at upload so a running campaign is unaffected by later env changes.
  reminder_after_min: integer("reminder_after_min").notNull(),
  no_response_after_min: integer("no_response_after_min").notNull(),
  deadline_min: integer("deadline_min").notNull(),
  summary_sent_at: timestamp("summary_sent_at", { withTimezone: true }),
});

export const creators = pgTable(
  "creators",
  {
    campaign_id: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    creator_id: text("creator_id").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    niche: text("niche"),
    standard_fee: integer("standard_fee"),
    max_fee: integer("max_fee"),
  },
  (t) => [primaryKey({ columns: [t.campaign_id, t.creator_id] })],
);

export const invitations = pgTable(
  "invitations",
  {
    campaign_id: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    invite_id: text("invite_id").notNull(),
    row_order: integer("row_order").notNull(),
    creator_id: text("creator_id").notNull(),
    creator_name: text("creator_name").notNull(),
    creator_email: text("creator_email").notNull(),
    campaign_name: text("campaign_name").notNull(),
    deliverables: text("deliverables").notNull(),
    post_deadline: text("post_deadline").notNull(),
    manager_email: text("manager_email").notNull(),
    standard_fee: integer("standard_fee").notNull(),
    max_fee: integer("max_fee").notNull(),

    status: text("status").notNull(),
    current_offer: integer("current_offer").notNull(),
    agreed_fee: integer("agreed_fee"),
    reminder_sent: boolean("reminder_sent").notNull().default(false),
    reminder_at: timestamp("reminder_at", { withTimezone: true }),
    clarification_asked: boolean("clarification_asked").notNull().default(false),
    counter_sent: boolean("counter_sent").notNull().default(false),
    opted_out: boolean("opted_out").notNull().default(false),
    last_outbound_at: timestamp("last_outbound_at", { withTimezone: true }).notNull(),
    history: jsonb("history").$type<HistoryEntry[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [
    primaryKey({ columns: [t.campaign_id, t.invite_id] }),
    // The system must be physically incapable of offering or confirming above max_fee:
    // the database itself refuses such a row.
    check("offer_within_max", sql`${t.current_offer} <= ${t.max_fee}`),
    check("agreed_within_max", sql`${t.agreed_fee} is null or ${t.agreed_fee} <= ${t.max_fee}`),
    check(
      "status_valid",
      sql`${t.status} in ('INVITED','AWAITING_CLARIFICATION','COUNTERED','CONFIRMED','DECLINED','NO_RESPONSE','ESCALATED')`,
    ),
  ],
);

/** The outbox. Every email the system sends (or blocks) is recorded here. */
export const emails = pgTable(
  "emails",
  {
    id: serial("id").primaryKey(),
    campaign_id: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    invite_id: text("invite_id"),
    type: text("type").notNull(),
    to_email: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    sent_at: timestamp("sent_at", { withTimezone: true }).notNull(),
    delivery: text("delivery").notNull().default("simulated"), // simulated | resend | failed | blocked
    provider_id: text("provider_id"),
    error: text("error"),
  },
  (t) => [index("emails_campaign_idx").on(t.campaign_id, t.id)],
);

export type HistoryEntry = { at: string; type: string; [k: string]: unknown };
export type CampaignRow = typeof campaigns.$inferSelect;
export type InvitationRow = typeof invitations.$inferSelect;
export type EmailRow = typeof emails.$inferSelect;
export type CreatorRow = typeof creators.$inferSelect;
