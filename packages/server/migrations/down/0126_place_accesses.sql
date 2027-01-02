-- Takes back 0126_place_accesses: the ways into a property or a room, their
-- showings and deliveries, the kind `access_reveal` of the retention and the
-- purpose `place_access` of the secrets, whose sealed values go with it,
-- and the two rights to the codes.
ALTER TABLE "tenant_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
UPDATE "tenant_roles" SET "rights" = array_remove(array_remove("rights", 'code.reveal'), 'code.write'), "updated_at" = now()
 WHERE 'code.reveal' = ANY ("rights") OR 'code.write' = ANY ("rights");--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TRIGGER IF EXISTS "place_accesses_follow_deletion" ON "properties";--> statement-breakpoint
DROP TRIGGER IF EXISTS "place_accesses_follow_deletion" ON "rooms";--> statement-breakpoint
DROP FUNCTION IF EXISTS "mark_place_accesses_below"();--> statement-breakpoint
DROP TABLE "place_access_deliveries";--> statement-breakpoint
DROP TABLE "place_access_reveals";--> statement-breakpoint
DROP TABLE "place_accesses";--> statement-breakpoint
DROP FUNCTION IF EXISTS "place_access_row_placed"();--> statement-breakpoint
DROP FUNCTION IF EXISTS "record_place_access_revealer"();--> statement-breakpoint
DROP FUNCTION IF EXISTS "place_access_trace_kept"();--> statement-breakpoint
DROP FUNCTION IF EXISTS "place_access_forgets_its_value"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "record_retention_years"(p_kind text) RETURNS integer
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT coalesce(
		(SELECT CASE p_kind
		          WHEN 'activity' THEN s.activity_years
		          WHEN 'defect' THEN s.defect_years
		          WHEN 'task' THEN s.task_years
		          WHEN 'reading_person' THEN s.reading_person_years
		          WHEN 'booking_person' THEN s.booking_person_years
		        END
		   FROM public.record_retention_settings s
		  WHERE s.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid),
		CASE p_kind
		  WHEN 'activity' THEN 6
		  WHEN 'defect' THEN 5
		  WHEN 'task' THEN 1
		  WHEN 'reading_person' THEN 3
		  WHEN 'booking_person' THEN 3
		END)
$$;--> statement-breakpoint
ALTER TABLE "record_retention_settings" DROP CONSTRAINT "record_retention_settings_access_reveal_years_shaped";--> statement-breakpoint
ALTER TABLE "record_retention_settings" DROP COLUMN "access_reveal_years";--> statement-breakpoint
ALTER TABLE "retention_removals" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DELETE FROM "retention_removals" WHERE "kind" = 'access_reveal';--> statement-breakpoint
ALTER TABLE "retention_removals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retention_removals" DROP CONSTRAINT "retention_removals_kind_known";--> statement-breakpoint
ALTER TABLE "retention_removals" ADD CONSTRAINT "retention_removals_kind_known" CHECK ("kind" in ('activity', 'defect', 'task', 'reading_person', 'booking_person'));--> statement-breakpoint
ALTER TABLE "secrets" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DELETE FROM "secrets" WHERE "purpose" = 'place_access';--> statement-breakpoint
ALTER TABLE "secrets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TYPE "secret_purpose" RENAME TO "secret_purpose_with_place_access";--> statement-breakpoint
-- The type goes to the owner of the tables: the rollback runs as the superuser, and
-- the next update changes it as that owner (#778).
CREATE TYPE "secret_purpose" AS ENUM('smtp_password');--> statement-breakpoint
ALTER TABLE "secrets" ALTER COLUMN "purpose" TYPE "secret_purpose" USING "purpose"::text::"secret_purpose";--> statement-breakpoint
DROP TYPE "secret_purpose_with_place_access";--> statement-breakpoint
DO $$
DECLARE
	owner name := (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'tenants');
BEGIN
	EXECUTE format('ALTER TYPE "public"."secret_purpose" OWNER TO %I', owner);
END
$$;
