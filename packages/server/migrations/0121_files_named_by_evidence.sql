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
--   names the file. An evidence emptied before, or in this very transaction
--   (`evidence_emptying_of`), names nothing, so its own files still go.
-- - The question runs as the owner, from the triggers that take the files,
--   so the owner reads `evidence` and `evidence_emptyings`
--   (`readable_by_the_owner`). Their policies of the areas and the limits
--   are for the application alone: the answer holds for every evidence of
--   the tenant, whoever confirmed the emptying and whatever they see.
-- - `evidence_named_files` carries the containment the question asks, so
--   that it reads no state but those that name the hash.
-- - The prints of an evidence and its PDFs with a higher signature
--   (`print_takes_its_file`, 0106) ask the same before they take their row.
CREATE INDEX "evidence_named_files" ON "evidence" USING gin ("state" jsonb_path_ops);--> statement-breakpoint
CREATE POLICY "readable_by_the_owner" ON "evidence" AS PERMISSIVE FOR SELECT TO current_user USING (true);--> statement-breakpoint
CREATE POLICY "readable_by_the_owner" ON "evidence_emptyings" AS PERMISSIVE FOR SELECT TO current_user USING (true);--> statement-breakpoint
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
		   AND NOT public.evidence_emptying_of(e.id)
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
$$;
