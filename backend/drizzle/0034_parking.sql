CREATE TABLE "parking_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"association_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"unit_id" uuid,
	"number" text NOT NULL,
	"gate" text,
	"in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"in_guard_id" uuid,
	"in_guard_name" text DEFAULT '' NOT NULL,
	"out_at" timestamp with time zone,
	"out_guard_id" uuid,
	"out_guard_name" text
);
--> statement-breakpoint
CREATE TABLE "vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"association_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"number" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"added_by" uuid,
	"added_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicles_association_id_number_unique" UNIQUE("association_id","number")
);
--> statement-breakpoint
ALTER TABLE "parking_log" ADD CONSTRAINT "parking_log_association_id_associations_id_fk" FOREIGN KEY ("association_id") REFERENCES "public"."associations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parking_log" ADD CONSTRAINT "parking_log_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parking_log" ADD CONSTRAINT "parking_log_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parking_log" ADD CONSTRAINT "parking_log_in_guard_id_users_id_fk" FOREIGN KEY ("in_guard_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parking_log" ADD CONSTRAINT "parking_log_out_guard_id_users_id_fk" FOREIGN KEY ("out_guard_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_association_id_associations_id_fk" FOREIGN KEY ("association_id") REFERENCES "public"."associations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "parking_log_association_id_in_at_index" ON "parking_log" USING btree ("association_id","in_at");--> statement-breakpoint
CREATE INDEX "parking_log_unit_id_in_at_index" ON "parking_log" USING btree ("unit_id","in_at");--> statement-breakpoint
CREATE UNIQUE INDEX "parking_log_one_open" ON "parking_log" USING btree ("vehicle_id") WHERE "parking_log"."out_at" is null;--> statement-breakpoint
CREATE INDEX "vehicles_unit_id_index" ON "vehicles" USING btree ("unit_id");