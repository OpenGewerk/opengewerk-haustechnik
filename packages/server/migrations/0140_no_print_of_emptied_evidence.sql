-- No print of an evidence that is emptied (#743, section 2.6 of the concept,
-- ADR 0004, addendum of #340, point 5). A print is made outside a
-- transaction, and an evidence emptied in the meantime had let go of its
-- prints already: the late one was kept, with everything it shows, and
-- nothing came for it any more. The same held for a PDF with a higher
-- signature, whose file is read and checked before it is filed.
--
-- - `refuses_an_emptied_evidence`: what `refuses_an_emptied_activity` (0073)
--   is for the prints of an activity. It locks the evidence it asks, so that
--   an emptying under way is waited for and seen, whoever writes: the
--   emptying removes the prints there are, and one written beside it would
--   stay.
-- - `refused_print_lets_go_of_its_file`: a PDF with a higher signature goes up
--   ahead of its filing, so its row in `files` is there when the filing is
--   refused because the evidence was emptied. Nothing would come for it, and
--   it shows what the evidence held. The route asks for this after such a
--   refusal, in a transaction of its own. It takes the file only where the
--   evidence it is asked about is emptied, and leaves it where a key or an
--   evidence that stays names it, as `print_takes_its_file` (0121) does. It
--   runs as the owner, because the application may not delete in `files`.
-- - The prints that were kept that way before this version go, and their
--   files with them (`prints_take_their_files`, 0106) unless something else
--   names the bytes; the sweep of the store (0098) then takes those. The
--   change log says which prints went. Of a signed one it says nothing, as at
--   an emptying: its entries would write down once more who signed.
CREATE FUNCTION "refuses_an_emptied_evidence"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	emptied timestamp with time zone;
BEGIN
	SELECT e.emptied_at INTO emptied
	  FROM public.evidence e
	 WHERE e.tenant_id = new.tenant_id AND e.id = new.evidence_id
	   FOR SHARE;

	IF emptied IS NOT NULL THEN
		RAISE EXCEPTION 'Dieser Nachweis ist nach Ablauf seiner Aufbewahrung gelöscht.'
			USING ERRCODE = 'HT010';
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "refuses_an_emptied_evidence" BEFORE INSERT ON "prints"
	FOR EACH ROW WHEN (new.evidence_id IS NOT NULL) EXECUTE FUNCTION "refuses_an_emptied_evidence"();--> statement-breakpoint
CREATE TRIGGER "refuses_an_emptied_evidence" BEFORE INSERT ON "evidence_signed_prints"
	FOR EACH ROW EXECUTE FUNCTION "refuses_an_emptied_evidence"();--> statement-breakpoint
CREATE FUNCTION "refused_print_lets_go_of_its_file"(refused_of uuid, refused_hash text) RETURNS void
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.evidence e
		 WHERE e.tenant_id = tenant AND e.id = refused_of AND e.emptied_at IS NOT NULL
	) OR public.file_named_by_a_value(tenant, refused_hash) THEN
		RETURN;
	END IF;

	PERFORM set_config('app.taking_file', tenant::text || '/' || refused_hash, true);

	BEGIN
		DELETE FROM public.files WHERE tenant_id = tenant AND sha256 = refused_hash;
	EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
		-- Another record names the file, and it stays.
		NULL;
	END;

	PERFORM set_config('app.taking_file', '', true);
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "refused_print_lets_go_of_its_file"(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "refused_print_lets_go_of_its_file"(uuid, text) TO "opengewerk_app";--> statement-breakpoint
-- An installation migrates as the owner of the tables, under FORCE, where the
-- deletion would meet no row: the tables it reads and writes go without FORCE
-- for it and get it back right after. The lock of the prints knows only the
-- transaction of an emptying and rests for the statement, and so does the log
-- of the signed ones.
ALTER TABLE "evidence" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "prints" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "evidence_signed_prints" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "prints" DISABLE TRIGGER "kept_as_written";--> statement-breakpoint
ALTER TABLE "evidence_signed_prints" DISABLE TRIGGER "kept_as_written";--> statement-breakpoint
ALTER TABLE "evidence_signed_prints" DISABLE TRIGGER "audit_changes_unless_emptied";--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
DELETE FROM "prints" p USING "evidence" e
 WHERE e."tenant_id" = p."tenant_id" AND e."id" = p."evidence_id" AND e."emptied_at" IS NOT NULL;--> statement-breakpoint
DELETE FROM "evidence_signed_prints" p USING "evidence" e
 WHERE e."tenant_id" = p."tenant_id" AND e."id" = p."evidence_id" AND e."emptied_at" IS NOT NULL;--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "evidence_signed_prints" ENABLE TRIGGER "audit_changes_unless_emptied";--> statement-breakpoint
ALTER TABLE "evidence_signed_prints" ENABLE TRIGGER "kept_as_written";--> statement-breakpoint
ALTER TABLE "prints" ENABLE TRIGGER "kept_as_written";--> statement-breakpoint
ALTER TABLE "evidence_signed_prints" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "prints" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "evidence" FORCE ROW LEVEL SECURITY;
