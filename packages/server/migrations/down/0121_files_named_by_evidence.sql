-- Takes back 0121. Run as the superuser, like every rollback. A file that only
-- an evidence names is no longer held by it.
DROP TRIGGER IF EXISTS "evidence_takes_its_named_files" ON "evidence";--> statement-breakpoint
DROP FUNCTION IF EXISTS "evidence_takes_its_named_files"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "print_takes_its_file"() RETURNS trigger
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	PERFORM set_config('app.taking_file', old.tenant_id::text || '/' || old.sha256, true);

	BEGIN
		DELETE FROM public.files WHERE tenant_id = old.tenant_id AND sha256 = old.sha256;
	EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
		-- Another record still names the file, and it stays.
		NULL;
	END;

	PERFORM set_config('app.taking_file', '', true);

	RETURN NULL;
END;
$$;--> statement-breakpoint
DROP FUNCTION IF EXISTS "application_file_named_by_a_value"(uuid, text);--> statement-breakpoint
DROP POLICY IF EXISTS "readable_by_the_owner" ON "evidence";--> statement-breakpoint
DROP INDEX IF EXISTS "evidence_named_files";
