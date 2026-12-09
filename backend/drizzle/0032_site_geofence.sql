ALTER TABLE "associations" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "associations" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_in_lat" double precision;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_in_lng" double precision;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_in_accuracy" integer;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_in_distance" integer;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_out_lat" double precision;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_out_lng" double precision;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_out_accuracy" integer;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "check_out_distance" integer;