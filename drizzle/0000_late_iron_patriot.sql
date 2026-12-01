CREATE TABLE "campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"filename" text,
	"created_at" timestamp with time zone NOT NULL,
	"clock_offset_min" integer DEFAULT 0 NOT NULL,
	"reminder_after_min" integer NOT NULL,
	"no_response_after_min" integer NOT NULL,
	"deadline_min" integer NOT NULL,
	"summary_sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "creators" (
	"campaign_id" text NOT NULL,
	"creator_id" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"niche" text,
	"standard_fee" integer,
	"max_fee" integer,
	CONSTRAINT "creators_campaign_id_creator_id_pk" PRIMARY KEY("campaign_id","creator_id")
);
--> statement-breakpoint
CREATE TABLE "emails" (
	"id" serial PRIMARY KEY NOT NULL,
	"campaign_id" text NOT NULL,
	"invite_id" text,
	"type" text NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"delivery" text DEFAULT 'simulated' NOT NULL,
	"provider_id" text,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"campaign_id" text NOT NULL,
	"invite_id" text NOT NULL,
	"row_order" integer NOT NULL,
	"creator_id" text NOT NULL,
	"creator_name" text NOT NULL,
	"creator_email" text NOT NULL,
	"campaign_name" text NOT NULL,
	"deliverables" text NOT NULL,
	"post_deadline" text NOT NULL,
	"manager_email" text NOT NULL,
	"standard_fee" integer NOT NULL,
	"max_fee" integer NOT NULL,
	"status" text NOT NULL,
	"current_offer" integer NOT NULL,
	"agreed_fee" integer,
	"reminder_sent" boolean DEFAULT false NOT NULL,
	"reminder_at" timestamp with time zone,
	"clarification_asked" boolean DEFAULT false NOT NULL,
	"counter_sent" boolean DEFAULT false NOT NULL,
	"opted_out" boolean DEFAULT false NOT NULL,
	"last_outbound_at" timestamp with time zone NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "invitations_campaign_id_invite_id_pk" PRIMARY KEY("campaign_id","invite_id"),
	CONSTRAINT "offer_within_max" CHECK ("invitations"."current_offer" <= "invitations"."max_fee"),
	CONSTRAINT "agreed_within_max" CHECK ("invitations"."agreed_fee" is null or "invitations"."agreed_fee" <= "invitations"."max_fee"),
	CONSTRAINT "status_valid" CHECK ("invitations"."status" in ('INVITED','AWAITING_CLARIFICATION','COUNTERED','CONFIRMED','DECLINED','NO_RESPONSE','ESCALATED'))
);
--> statement-breakpoint
ALTER TABLE "creators" ADD CONSTRAINT "creators_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "emails_campaign_idx" ON "emails" USING btree ("campaign_id","id");