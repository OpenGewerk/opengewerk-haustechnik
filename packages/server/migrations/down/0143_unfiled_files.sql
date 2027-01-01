-- Back to how 0142 left things: a file that was stored and never filed stays,
-- and who stored a file is written once. What the runs took out stays out;
-- nothing named it. The time of the uploads stays as well: the version before
-- does not ask for it.
--
-- Run as the superuser, like every rollback.
DROP FUNCTION IF EXISTS "take_unfiled_files"(uuid, text[]);--> statement-breakpoint
DROP FUNCTION IF EXISTS "unfiled_files"(timestamp with time zone, text, integer);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "application_file_named_by_a_value"(p_tenant uuid, p_hash text) RETURNS boolean
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT EXISTS (
		SELECT 1
		  FROM public.evidence e
		 WHERE e.tenant_id = p_tenant
		   AND e.emptied_at IS NULL
		   AND (e.state @> jsonb_build_object('files', jsonb_build_array(jsonb_build_object('sha256', p_hash)))
		        OR e.state @> jsonb_build_object('answers', jsonb_build_array(
		             jsonb_build_object('photo', jsonb_build_object('sha256', p_hash))))
		        OR e.state @> jsonb_build_object('answers', jsonb_build_array(
		             jsonb_build_object('morePhotos', jsonb_build_array(jsonb_build_object('sha256', p_hash))))))
	)
$$;--> statement-breakpoint
DROP POLICY IF EXISTS "readable_by_the_owner" ON "sync_conflicts";--> statement-breakpoint
REVOKE UPDATE ("updated_at") ON "file_uploads" FROM "opengewerk_app";--> statement-breakpoint
DROP POLICY IF EXISTS "timed_by_the_database" ON "file_uploads";--> statement-breakpoint
DROP POLICY IF EXISTS "readable_by_the_owner" ON "file_uploads";
