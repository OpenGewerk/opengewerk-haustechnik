-- A file that an evidence names by its hash stays, as long as the evidence
-- stays (#622). An evidence names its files in its state, not by a key: the
-- files of a report or a legacy import (`files`) and the photos of its
-- answers (`answers[].photo`, `answers[].morePhotos`). Until now only a key
-- held a file, so when an activity or a defect with the same bytes was
-- emptied after its retention, its version took the row in `files` with it
-- and the evidence named a file that was gone.
--
-- - `application_file_named_by_a_value` answers the question the foundation
--   asks before a file goes for good (`file_named_by_a_value`, 0117), with
--   the chain of the log of the tenant locked: an evidence of the tenant
--   that is not emptied names the file.
-- - The question runs as the owner, from the triggers that take the files,
--   so the owner reads `evidence` (`readable_by_the_owner`). Its policies of
--   the areas and the limits are for the application alone: the answer holds
--   for every evidence of the tenant, whoever confirmed the emptying and
--   whatever they see.
-- - `evidence_named_files` carries the containment the question asks, so
--   that it reads no state but those that name the hash.
-- - The prints of an evidence and its PDFs with a higher signature
--   (`print_takes_its_file`, 0106) ask the same before they take their row.
-- - An evidence emptied after its retention takes the files it named along,
--   unless something else still names them, by a key or by a value
--   (`evidence_takes_its_named_files`): a file it kept from going when the
--   record that held it by a key was emptied goes with the last evidence
--   that names it, and so does a file only the evidence ever named. The
--   certificate of a report (#552), which its evidence still names while
--   the emptying takes the document, goes here as well. The trigger asks
--   for the emptying in its body and not in a condition on a column, so
--   that taking back an earlier migration does not meet it.
CREATE INDEX "evidence_named_files" ON "evidence" USING gin ("state" jsonb_path_ops);--> statement-breakpoint
CREATE POLICY "readable_by_the_owner" ON "evidence" AS PERMISSIVE FOR SELECT TO current_user USING (true);--> statement-breakpoint
CREATE FUNCTION "application_file_named_by_a_value"(p_tenant uuid, p_hash text) RETURNS boolean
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
REVOKE ALL ON FUNCTION "application_file_named_by_a_value"(uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "print_takes_its_file"() RETURNS trigger
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF public.file_named_by_a_value(old.tenant_id, old.sha256) THEN
		RETURN NULL;
	END IF;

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
CREATE FUNCTION "evidence_takes_its_named_files"() RETURNS trigger
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	hash text;
BEGIN
	IF old.emptied_at IS NOT NULL OR new.emptied_at IS NULL THEN
		RETURN NULL;
	END IF;

	-- Only what is an array is read, so that a value of another kind, which
	-- names no file, does not stop the emptying.
	FOR hash IN
		SELECT DISTINCT named.sha256
		  FROM (
		        SELECT f.value ->> 'sha256' AS sha256
		          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(old.state -> 'files') = 'array' THEN old.state -> 'files' ELSE '[]'::jsonb END) AS f
		        UNION ALL
		        SELECT a.value -> 'photo' ->> 'sha256'
		          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(old.state -> 'answers') = 'array' THEN old.state -> 'answers' ELSE '[]'::jsonb END) AS a
		        UNION ALL
		        SELECT p.value ->> 'sha256'
		          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(old.state -> 'answers') = 'array' THEN old.state -> 'answers' ELSE '[]'::jsonb END) AS a,
		               jsonb_array_elements(CASE WHEN jsonb_typeof(a.value -> 'morePhotos') = 'array' THEN a.value -> 'morePhotos' ELSE '[]'::jsonb END) AS p
		       ) AS named
		 WHERE named.sha256 IS NOT NULL
	LOOP
		CONTINUE WHEN public.file_named_by_a_value(old.tenant_id, hash);

		PERFORM set_config('app.taking_file', old.tenant_id::text || '/' || hash, true);

		BEGIN
			DELETE FROM public.files WHERE tenant_id = old.tenant_id AND sha256 = hash;
		EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
			-- Another record still names the file, and it stays.
			NULL;
		END;
	END LOOP;

	PERFORM set_config('app.taking_file', '', true);

	RETURN NULL;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "evidence_takes_its_named_files"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "evidence_takes_its_named_files" AFTER UPDATE ON "evidence"
	FOR EACH ROW EXECUTE FUNCTION "evidence_takes_its_named_files"();
