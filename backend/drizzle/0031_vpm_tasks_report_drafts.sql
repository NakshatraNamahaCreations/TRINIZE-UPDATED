ALTER TABLE "site_visits" ADD COLUMN "report_published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_notes" ADD COLUMN "due" text;--> statement-breakpoint
ALTER TABLE "staff_notes" ADD COLUMN "priority" text DEFAULT 'Normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_notes" ADD COLUMN "issue_ref" text;--> statement-breakpoint
-- reports written before drafts existed went to residents when the manager checked out
UPDATE "site_visits" SET "report_published_at" = "checked_out_at" WHERE "checked_out_at" IS NOT NULL AND "report" <> '';
