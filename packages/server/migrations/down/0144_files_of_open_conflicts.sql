-- Back to how 0143 left things: the application says which photo an open conflict
-- names, and finds only one that stands there as a value of its own. The policy
-- and the index belong to 0143 and 0120, and stay.
--
-- Run as the superuser, like every rollback.
CREATE OR REPLACE FUNCTION "take_unfiled_files"(p_tenant uuid, p_hashes text[]) RETURNS integer
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	stored_before timestamp with time zone := now() - interval '30 days';
	hash text;
	taken integer := 0;
BEGIN
	PERFORM public.file_naming_lock(p_tenant);

	FOR hash IN
		SELECT f.sha256
		  FROM public.files f
		 WHERE f.tenant_id = p_tenant
		   AND f.sha256 = ANY (p_hashes)
		   AND f.created_at < stored_before
		   AND NOT EXISTS (
				SELECT 1 FROM public.file_uploads u
				 WHERE u.tenant_id = f.tenant_id AND u.sha256 = f.sha256 AND u.updated_at >= stored_before)
		 ORDER BY f.sha256
	LOOP
		CONTINUE WHEN public.file_named_by_a_value(p_tenant, hash);

		PERFORM set_config('app.taking_file', p_tenant::text || '/' || hash, true);

		BEGIN
			DELETE FROM public.files WHERE tenant_id = p_tenant AND sha256 = hash;
			taken := taken + 1;
		EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
			-- A record names the file, and it stays.
			NULL;
		END;
	END LOOP;

	PERFORM set_config('app.taking_file', '', true);

	RETURN taken;
END;
$$;--> statement-breakpoint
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
	) OR (pg_trigger_depth() = 0 AND EXISTS (
		SELECT 1
		  FROM public.sync_conflicts c
		 WHERE c.tenant_id = p_tenant
		   AND c.resolved_at IS NULL
		   AND c.created_at >= now() - interval '180 days'
		   AND jsonb_path_exists(c.wanted, '$.** ? (@ == $hash)', jsonb_build_object('hash', p_hash))
	))
$$;
