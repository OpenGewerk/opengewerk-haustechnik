-- Takes back 0145. Run as the superuser, like every rollback. The values the
-- update and the trigger took from the conflicts do not come back; they were
-- values of records at what went after its retention. The marks stay,
-- and 0120 reads them as its own.
CREATE OR REPLACE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	PERFORM public.hold_writes_of_the_tenant(new.tenant_id);

	new.sight_marks := public.conflict_marks_for(new.tenant_id, new.entity, new.record_id, new.wanted);

	IF 'held' = ANY (new.sight_marks)
	   AND public.record_emptied_after_retention(new.tenant_id, new.entity, new.record_id, new.wanted, new.sight_marks) THEN
		new.fields := '{}';
		new.wanted := '{}'::jsonb;
		new.seen := '{}'::jsonb;
		new.found := '{}'::jsonb;
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
DROP FUNCTION IF EXISTS "unmade_record_marks"(uuid, text, text, uuid, uuid);--> statement-breakpoint
DROP INDEX IF EXISTS "sync_conflicts_named_document_idx";--> statement-breakpoint
ALTER TABLE "sync_conflicts" DROP COLUMN IF EXISTS "named_document";
