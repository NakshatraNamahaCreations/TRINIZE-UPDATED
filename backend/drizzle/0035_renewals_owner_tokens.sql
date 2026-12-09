CREATE TABLE "renewal_notices" (
	"association_id" uuid NOT NULL,
	"renews_at" timestamp with time zone NOT NULL,
	"threshold" integer NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_to" text DEFAULT '' NOT NULL,
	CONSTRAINT "renewal_notices_association_id_renews_at_threshold_pk" PRIMARY KEY("association_id","renews_at","threshold")
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "renewal_notices" ADD CONSTRAINT "renewal_notices_association_id_associations_id_fk" FOREIGN KEY ("association_id") REFERENCES "public"."associations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_usage_user_id_created_at_index" ON "ai_usage" USING btree ("user_id","created_at");