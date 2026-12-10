-- Takes back 0120. Run as the superuser, like every rollback. The values the
-- update and the triggers took from the conflicts do not come back; they were
-- values of records that went after their retention. The marks of the sight
-- go with their column.
DROP TRIGGER IF EXISTS "conflicts_emptied_with_their_record" ON "stock_movements";--> statement-breakpoint
DROP TRIGGER IF EXISTS "conflicts_emptied_with_their_record" ON "work_order_materials";--> statement-breakpoint
DROP TRIGGER IF EXISTS "conflicts_emptied_with_their_record" ON "meter_readings";--> statement-breakpoint
DROP TRIGGER IF EXISTS "conflicts_emptied_with_their_record" ON "tasks";--> statement-breakpoint
DROP FUNCTION IF EXISTS "conflicts_emptied_with_their_record"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "emptying_empties_conflicts" ON "defect_emptyings";--> statement-breakpoint
DROP TRIGGER IF EXISTS "emptying_empties_conflicts" ON "activity_emptyings";--> statement-breakpoint
DROP TRIGGER IF EXISTS "emptying_empties_conflicts" ON "evidence_emptyings";--> statement-breakpoint
DROP FUNCTION IF EXISTS "emptying_empties_conflicts"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "conflicts_of_emptied_records_kept_empty" ON "sync_conflicts";--> statement-breakpoint
DROP FUNCTION IF EXISTS "conflict_of_emptied_record_kept_empty"();--> statement-breakpoint
DROP FUNCTION IF EXISTS "hold_writes_of_the_tenant"(uuid);--> statement-breakpoint
DROP FUNCTION IF EXISTS "record_emptied_after_retention"(uuid, text, uuid, jsonb, text[]);--> statement-breakpoint
DROP FUNCTION IF EXISTS "named_parent_emptied"(uuid, text, jsonb);--> statement-breakpoint
DROP FUNCTION IF EXISTS "marked_parent_emptied"(uuid, text[]);--> statement-breakpoint
DROP FUNCTION IF EXISTS "conflict_marks_for"(uuid, text, uuid, jsonb);--> statement-breakpoint
DROP FUNCTION IF EXISTS "emptied_after_retention_kind"(text);--> statement-breakpoint
DROP FUNCTION IF EXISTS "logged_value"(uuid, text, uuid, text);--> statement-breakpoint
DROP FUNCTION IF EXISTS "logged_as_made"(uuid, text, uuid, text);--> statement-breakpoint
DROP FUNCTION IF EXISTS "named_record"(jsonb, text);--> statement-breakpoint
ALTER TABLE "sync_conflicts" DROP COLUMN IF EXISTS "sight_marks";--> statement-breakpoint
DROP INDEX IF EXISTS "sync_conflicts_record_idx";--> statement-breakpoint
CREATE OR REPLACE FUNCTION "session_limit_properties"() RETURNS uuid[]
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT CASE WHEN count(*) = 0 THEN NULL ELSE array_agg(l.property_id) END
	  FROM public.member_limit_properties l
	 WHERE l.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
	   AND l.user_id = nullif(current_setting('app.user_id', true), '')
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "session_limit_asset_kinds"() RETURNS text[]
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT CASE WHEN count(*) = 0 THEN NULL ELSE array_agg(l.asset_kind) END
	  FROM public.member_limit_asset_kinds l
	 WHERE l.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
	   AND l.user_id = nullif(current_setting('app.user_id', true), '')
$$;
