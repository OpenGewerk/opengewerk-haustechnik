-- The photo an open conflict of the sync names stays also where it stands in the
-- answers of an inspection or a round (#776). The sync carries answers as a text
-- of JSON, and 0143 looked for the sum as a value of its own: after thirty days
-- such a photo went, though somebody could still decide the conflict.
--
-- The foundation asks the conflicts itself by now (opengewerk#1520), anywhere in
-- what the device wanted to write. `take_unfiled_files` is its version, and
-- `application_file_named_by_a_value` is back to what the application alone
-- knows, the state of an evidence. What holds stays: until the conflict is
-- decided, half a year at most, and only for this run. A file that goes with its
-- record goes, also where a conflict about it is open.
--
-- The policy `readable_by_the_owner` on the conflicts (0143) and the index
-- `sync_conflicts_record_idx` (0120) are the foundation's as well from now on.
-- Both are there, and the migration makes neither.
--
-- **Fits the version before it**, which calls both functions the same way.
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
		   AND NOT EXISTS (
				SELECT 1 FROM public.sync_conflicts c
				 WHERE c.tenant_id = f.tenant_id AND c.resolved_at IS NULL
				   AND c.created_at >= now() - interval '180 days'
				   AND position(f.sha256 IN c.wanted::text) > 0)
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
	)
$$;
