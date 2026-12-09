-- One society, one property manager. Where several shared a society, keep the one residents see there
-- (the operator's pick in primary_vpms, else the longest-standing manager — the same rule as lib/vpm.ts) and end the others' access.
WITH keeper AS (
  SELECT DISTINCT ON (s.association_id) s.association_id, s.user_id
  FROM "staff_roles" s
  JOIN "users" u ON u.id = s.user_id
  LEFT JOIN "primary_vpms" p ON p.association_id = s.association_id AND p.user_id = s.user_id
  WHERE s.role = 'vpm' AND s.association_id IS NOT NULL
  ORDER BY s.association_id, (u.deleted_at IS NOT NULL), (p.user_id IS NULL), u.created_at, u.id
)
DELETE FROM "staff_roles" s
USING keeper k
WHERE s.role = 'vpm' AND s.association_id = k.association_id AND s.user_id <> k.user_id;--> statement-breakpoint
DELETE FROM "primary_vpms" p
WHERE NOT EXISTS (SELECT 1 FROM "staff_roles" s WHERE s.role = 'vpm' AND s.association_id = p.association_id AND s.user_id = p.user_id);--> statement-breakpoint
CREATE UNIQUE INDEX "staff_roles_one_vpm" ON "staff_roles" USING btree ("association_id") WHERE role = 'vpm';
