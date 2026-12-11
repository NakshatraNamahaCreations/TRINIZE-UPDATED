CREATE TABLE "issue_tat" (
	"issue_id" uuid PRIMARY KEY NOT NULL,
	"action_at" timestamp with time zone,
	"level" integer DEFAULT 1 NOT NULL,
	"level_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "issue_tat" ADD CONSTRAINT "issue_tat_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- every complaint already in the system gets its place: the ones already actioned count as actioned from the start
-- (no history is invented), and the backlog still waiting is placed at its level now, quietly — the people at L2 and L3
-- hear about new climbs, not a flood of old ones
INSERT INTO "issue_tat" ("issue_id", "action_at", "level", "level_at")
SELECT x."id", CASE WHEN x."actioned" THEN x."created_at" END,
  CASE WHEN x."actioned" THEN 1 WHEN now() - x."created_at" >= interval '8 hours' THEN 3 WHEN now() - x."created_at" >= interval '3 hours' THEN 2 ELSE 1 END,
  CASE WHEN NOT x."actioned" THEN now() END
FROM (
  SELECT i."id", i."created_at",
    i."status" IN ('Assigned', 'In Progress', 'On Hold', 'Resolved', 'Closed')
      OR EXISTS (SELECT 1 FROM "site_visit_items" s WHERE s."issue_id" = i."id" AND s."status" IN ('Scheduled', 'Done', 'Follow-up')) AS "actioned"
  FROM "issues" i
) x
ON CONFLICT ("issue_id") DO NOTHING;
