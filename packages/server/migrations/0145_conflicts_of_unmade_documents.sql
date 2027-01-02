-- The conflicts about a version of a document that was never made
-- (GHSA-h2w9-q2gj-4hrj). A device files a photo at an activity as two records,
-- the document and its version. Where the server refused both, the conflict
-- about the document names the activity and is emptied with it (0120); the one
-- about the version names the document alone, which is not there. It was noted
-- as out of sight, which nothing empties, and kept the name of the file, its
-- hash and its size.
--
-- - Such a conflict now takes the marks of the conflict about its document, of
--   the same person: held, and by the record that one hangs on. Whichever of
--   the two comes first, the second sees to it. Where the person did not see
--   that record, the conflict about the document has no such mark, and both
--   keep what the device sent, as before.
-- - The update does the same once for the conflicts there are, and empties
--   those whose record went already.
-- The marks of the newest conflict of a person about a document that was never
-- made, where they name the record it hangs on.
CREATE FUNCTION "unmade_document_marks"(p_tenant uuid, p_user text, p_document uuid) RETURNS text[]
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT c.sight_marks
	  FROM public.sync_conflicts c
	 WHERE c.tenant_id = p_tenant AND c.entity = 'attachments' AND c.record_id = p_document
	   AND c.user_id = p_user
	   AND EXISTS (SELECT 1 FROM unnest(c.sight_marks) AS m WHERE m LIKE 'parent:%')
	   AND NOT public.logged_as_made(p_tenant, 'attachments', p_document)
	 ORDER BY c.created_at DESC, c.id DESC
	 LIMIT 1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	gone boolean;
BEGIN
	PERFORM public.hold_writes_of_the_tenant(new.tenant_id);

	new.sight_marks := public.conflict_marks_for(new.tenant_id, new.entity, new.record_id, new.wanted);

	-- A version of a document that was never made hangs where that one would.
	IF new.entity = 'attachment_versions' AND 'out_of_sight' = ANY (new.sight_marks)
	   AND NOT public.logged_as_made(new.tenant_id, new.entity, new.record_id) THEN
		new.sight_marks := coalesce(
			public.unmade_document_marks(new.tenant_id, new.user_id, public.named_record(new.wanted, 'attachmentId')),
			new.sight_marks);
	END IF;

	gone := 'held' = ANY (new.sight_marks)
	        AND public.record_emptied_after_retention(new.tenant_id, new.entity, new.record_id, new.wanted, new.sight_marks);

	-- And the other way round, where its version came first.
	IF new.entity = 'attachments' AND EXISTS (SELECT 1 FROM unnest(new.sight_marks) AS m WHERE m LIKE 'parent:%') THEN
		UPDATE public.sync_conflicts c
		   SET sight_marks = new.sight_marks,
		       fields = CASE WHEN gone THEN '{}' ELSE c.fields END,
		       wanted = CASE WHEN gone THEN '{}'::jsonb ELSE c.wanted END,
		       seen = CASE WHEN gone THEN '{}'::jsonb ELSE c.seen END,
		       found = CASE WHEN gone THEN '{}'::jsonb ELSE c.found END,
		       updated_at = now()
		 WHERE c.tenant_id = new.tenant_id AND c.entity = 'attachment_versions' AND c.user_id = new.user_id
		   AND 'out_of_sight' = ANY (c.sight_marks)
		   AND public.named_record(c.wanted, 'attachmentId') = new.record_id
		   AND NOT public.logged_as_made(c.tenant_id, c.entity, c.record_id);
	END IF;

	IF gone THEN
		new.fields := '{}';
		new.wanted := '{}'::jsonb;
		new.seen := '{}'::jsonb;
		new.found := '{}'::jsonb;
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
-- Called by the application through its trigger, and by nobody else.
REVOKE ALL ON FUNCTION "unmade_document_marks"(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "unmade_document_marks"(uuid, text, uuid) TO "opengewerk_app";--> statement-breakpoint
-- The conflicts there are. An installation migrates as the owner of the tables,
-- under FORCE, where the update would meet no row: the tables it reads and
-- writes go without FORCE for it and get it back right after, as in 0120.
ALTER TABLE "sync_conflicts" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachment_versions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Those written since 0120, beside a conflict about their document with marks.
UPDATE "sync_conflicts" c
   SET "sight_marks" = public.unmade_document_marks(c."tenant_id", c."user_id", public.named_record(c."wanted", 'attachmentId')),
       "updated_at" = now()
 WHERE c."entity" = 'attachment_versions' AND 'out_of_sight' = ANY (c."sight_marks")
   AND NOT public.logged_as_made(c."tenant_id", c."entity", c."record_id")
   AND public.unmade_document_marks(c."tenant_id", c."user_id", public.named_record(c."wanted", 'attachmentId')) IS NOT NULL;--> statement-breakpoint
-- Those from before 0120, beside one without marks: it names the record it
-- hangs on in its values, as 0120 read them.
UPDATE "sync_conflicts" c
   SET "sight_marks" = ARRAY['held', d."parent"], "updated_at" = now()
  FROM (SELECT DISTINCT ON (a."tenant_id", a."user_id", a."record_id") a."tenant_id", a."user_id", a."record_id",
               CASE WHEN public.named_record(a."wanted", 'activityId') IS NOT NULL
                    THEN 'parent:activities:' || public.named_record(a."wanted", 'activityId')
                    ELSE 'parent:defects:' || public.named_record(a."wanted", 'defectId') END AS "parent"
          FROM "sync_conflicts" a
         WHERE a."entity" = 'attachments' AND a."sight_marks" IS NULL
           AND (public.named_record(a."wanted", 'activityId') IS NOT NULL
                OR public.named_record(a."wanted", 'defectId') IS NOT NULL)
           AND NOT public.logged_as_made(a."tenant_id", a."entity", a."record_id")
         ORDER BY a."tenant_id", a."user_id", a."record_id", a."created_at" DESC, a."id" DESC) d
 WHERE c."entity" = 'attachment_versions' AND c."sight_marks" IS NULL
   AND c."tenant_id" = d."tenant_id" AND c."user_id" IS NOT DISTINCT FROM d."user_id"
   AND public.named_record(c."wanted", 'attachmentId') = d."record_id"
   AND NOT public.logged_as_made(c."tenant_id", c."entity", c."record_id");--> statement-breakpoint
-- And what went already: by the mark, or, where 0120 emptied the conflict about
-- the document without leaving one, with that conflict.
UPDATE "sync_conflicts" c
   SET "fields" = '{}', "wanted" = '{}'::jsonb, "seen" = '{}'::jsonb, "found" = '{}'::jsonb, "updated_at" = now()
 WHERE c."entity" = 'attachment_versions'
   AND (c."fields" <> '{}' OR c."wanted" <> '{}'::jsonb OR c."seen" <> '{}'::jsonb OR c."found" <> '{}'::jsonb)
   AND NOT ('out_of_sight' = ANY (coalesce(c."sight_marks", '{}')))
   AND NOT public.logged_as_made(c."tenant_id", c."entity", c."record_id")
   AND (public.marked_parent_emptied(c."tenant_id", c."sight_marks")
        OR (c."sight_marks" IS NULL
            AND NOT public.logged_as_made(c."tenant_id", 'attachments', public.named_record(c."wanted", 'attachmentId'))
            AND EXISTS (SELECT 1 FROM "sync_conflicts" a
                         WHERE a."tenant_id" = c."tenant_id" AND a."entity" = 'attachments'
                           AND a."record_id" = public.named_record(c."wanted", 'attachmentId')
                           AND a."user_id" IS NOT DISTINCT FROM c."user_id" AND a."sight_marks" IS NULL
                           AND a."fields" = '{}' AND a."wanted" = '{}'::jsonb
                           AND a."seen" = '{}'::jsonb AND a."found" = '{}'::jsonb)));--> statement-breakpoint
ALTER TABLE "attachment_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sync_conflicts" FORCE ROW LEVEL SECURITY;
