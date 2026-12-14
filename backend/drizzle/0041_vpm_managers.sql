CREATE TABLE "vpm_managers" (
	"vpm_id" uuid PRIMARY KEY NOT NULL,
	"manager_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vpm_managers" ADD CONSTRAINT "vpm_managers_vpm_id_users_id_fk" FOREIGN KEY ("vpm_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vpm_managers" ADD CONSTRAINT "vpm_managers_manager_id_users_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;