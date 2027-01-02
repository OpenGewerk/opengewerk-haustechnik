-- The conflicts about a record that was never made (GHSA-h2w9-q2gj-4hrj,
-- GHSA-qhf3-jc57-2xvq). A device sends a record it made and what it did to it later as
-- operations of their own: an answer and then its remark, a photo and then its
-- title, and a document apart from its version with the file. Where the server
-- refused them all, only the conflict about the first names the activity or
-- the defect it hangs on, and is emptied with it (0120). The others name a
-- record that is not there. They were noted as out of sight, which nothing
-- empties, and kept the remark, the title, or the name of the file with its
-- hash and its size.
--
-- - Such a conflict now takes the marks of the one that names the record it
--   hangs on, of the same person: held, and by that record. Whichever of them
--   comes first, the later one sees to it. Where the person did not see that
--   record, no conflict has such a mark, and all keep what the device sent, as
--   before.
-- - The update does the same once for the conflicts there are, and empties
--   those whose record went already.
-- The document a conflict about a version names, in a column of its own: the
-- policies keep an index on a value inside of `wanted` from being used. It goes
-- with the value when the conflict is emptied. Like `sight_marks` the
-- foundation does not know it and never hands it out.
ALTER TABLE "sync_conflicts" ADD COLUMN "named_document" uuid
	GENERATED ALWAYS AS (CASE WHEN "entity" = 'attachment_versions' THEN public.named_record("wanted", 'attachmentId') END) STORED;--> statement-breakpoint
CREATE INDEX "sync_conflicts_named_document_idx" ON "sync_conflicts" USING btree ("tenant_id","named_document") WHERE "named_document" IS NOT NULL;--> statement-breakpoint
-- The marks of the newest conflict of a person that names what a record never
-- made hangs on: one about the same record, or about the document of a version,
-- where that was never made either. That the record was not, the caller asks.
-- A conflict from before 0096 may have no person; those belong together.
CREATE FUNCTION "unmade_record_marks"(p_tenant uuid, p_user text, p_entity text, p_record uuid, p_document uuid) RETURNS text[]
	LANGUAGE plpgsql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	marks text[];
BEGIN
	SELECT c.sight_marks INTO marks
	  FROM public.sync_conflicts c
	 WHERE c.tenant_id = p_tenant AND c.entity = p_entity AND c.record_id = p_record
	   AND c.user_id IS NOT DISTINCT FROM p_user AND c.sight_marks[2] LIKE 'parent:%'
	 ORDER BY c.created_at DESC, c.id DESC
	 LIMIT 1;

	IF marks IS NULL AND p_document IS NOT NULL
	   AND NOT public.logged_as_made(p_tenant, 'attachments', p_document) THEN
		SELECT c.sight_marks INTO marks
		  FROM public.sync_conflicts c
		 WHERE c.tenant_id = p_tenant AND c.entity = 'attachments' AND c.record_id = p_document
		   AND c.user_id IS NOT DISTINCT FROM p_user AND c.sight_marks[2] LIKE 'parent:%'
		 ORDER BY c.created_at DESC, c.id DESC
		 LIMIT 1;
	END IF;

	RETURN marks;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	gone boolean;
	versions uuid[];
BEGIN
	PERFORM public.hold_writes_of_the_tenant(new.tenant_id);

	new.sight_marks := public.conflict_marks_for(new.tenant_id, new.entity, new.record_id, new.wanted);

	-- A record that was never made hangs where its other conflicts say.
	IF 'out_of_sight' = ANY (new.sight_marks)
	   AND NOT public.logged_as_made(new.tenant_id, new.entity, new.record_id) THEN
		new.sight_marks := coalesce(
			public.unmade_record_marks(
				new.tenant_id, new.user_id, new.entity, new.record_id,
				CASE WHEN new.entity = 'attachment_versions' THEN public.named_record(new.wanted, 'attachmentId') END),
			new.sight_marks);
	END IF;

	gone := 'held' = ANY (new.sight_marks)
	        AND public.record_emptied_after_retention(new.tenant_id, new.entity, new.record_id, new.wanted, new.sight_marks);

	-- And the other way round, where one of them came first. Only a record that
	-- was never made has such a mark.
	IF new.sight_marks[2] LIKE 'parent:%' THEN
		UPDATE public.sync_conflicts c
		   SET sight_marks = new.sight_marks,
		       fields = CASE WHEN gone THEN '{}' ELSE c.fields END,
		       wanted = CASE WHEN gone THEN '{}'::jsonb ELSE c.wanted END,
		       seen = CASE WHEN gone THEN '{}'::jsonb ELSE c.seen END,
		       found = CASE WHEN gone THEN '{}'::jsonb ELSE c.found END,
		       updated_at = now()
		 WHERE c.tenant_id = new.tenant_id AND c.entity = new.entity AND c.record_id = new.record_id
		   AND c.user_id IS NOT DISTINCT FROM new.user_id
		   AND 'out_of_sight' = ANY (c.sight_marks);
	END IF;

	IF new.entity = 'attachments' AND new.sight_marks[2] LIKE 'parent:%' THEN
		-- Looked up first and on its own, so that the index is used whatever the
		-- planner knows of the table; mostly there is none.
		versions := ARRAY(SELECT DISTINCT v.record_id FROM public.sync_conflicts v
		                   WHERE v.tenant_id = new.tenant_id AND v.named_document = new.record_id
		                     AND v.user_id IS NOT DISTINCT FROM new.user_id);
	END IF;

	IF cardinality(versions) > 0 THEN
		UPDATE public.sync_conflicts c
		   SET sight_marks = new.sight_marks,
		       fields = CASE WHEN gone THEN '{}' ELSE c.fields END,
		       wanted = CASE WHEN gone THEN '{}'::jsonb ELSE c.wanted END,
		       seen = CASE WHEN gone THEN '{}'::jsonb ELSE c.seen END,
		       found = CASE WHEN gone THEN '{}'::jsonb ELSE c.found END,
		       updated_at = now()
		 WHERE c.tenant_id = new.tenant_id AND c.entity = 'attachment_versions'
		   AND c.record_id = ANY (versions)
		   AND c.user_id IS NOT DISTINCT FROM new.user_id
		   AND 'out_of_sight' = ANY (c.sight_marks)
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
REVOKE ALL ON FUNCTION "unmade_record_marks"(uuid, text, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "unmade_record_marks"(uuid, text, text, uuid, uuid) TO "opengewerk_app";--> statement-breakpoint
-- The conflicts there are. An installation migrates as the owner of the tables,
-- under FORCE, where the update would meet no row: the tables it reads and
-- writes go without FORCE for it and get it back right after, as in 0120.
ALTER TABLE "sync_conflicts" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachment_versions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A conflict from before 0120 has no marks. One that names in its values what
-- its record hangs on gets the mark of that, as 0120 read them.
UPDATE "sync_conflicts" c
   SET "sight_marks" = ARRAY['held', p."mark"], "updated_at" = now()
  FROM (SELECT d."id",
               CASE WHEN a."id" IS NOT NULL THEN 'parent:activities:' || a."id"
                    WHEN w."id" IS NOT NULL THEN 'parent:work_orders:' || w."id"
                    ELSE 'parent:defects:' || f."id" END AS "mark"
          FROM "sync_conflicts" d
          LEFT JOIN "activities" a ON a."tenant_id" = d."tenant_id" AND a."id" = public.named_record(d."wanted", 'activityId')
          LEFT JOIN "work_orders" w ON w."tenant_id" = d."tenant_id" AND w."id" = public.named_record(d."wanted", 'workOrderId')
          LEFT JOIN "defects" f ON f."tenant_id" = d."tenant_id" AND d."entity" = 'attachments'
                               AND f."id" = public.named_record(d."wanted", 'defectId')
         WHERE d."sight_marks" IS NULL AND public.emptied_after_retention_kind(d."entity")
           AND d."entity" NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'stock_movements', 'attachment_versions')
           AND (a."id" IS NOT NULL OR w."id" IS NOT NULL OR f."id" IS NOT NULL)
           AND NOT public.logged_as_made(d."tenant_id", d."entity", d."record_id")) p
 WHERE c."id" = p."id";--> statement-breakpoint
-- Every other conflict about such a record, and about a version of such a
-- document, takes them, whichever of the two is from before 0120.
UPDATE "sync_conflicts" c
   SET "sight_marks" = m."marks", "updated_at" = now()
  FROM (SELECT d."id", public.unmade_record_marks(d."tenant_id", d."user_id", d."entity", d."record_id", d."named_document") AS "marks"
          FROM "sync_conflicts" d
         WHERE (d."sight_marks" IS NULL OR 'out_of_sight' = ANY (d."sight_marks"))
           AND public.emptied_after_retention_kind(d."entity")
           AND NOT public.logged_as_made(d."tenant_id", d."entity", d."record_id")) m
 WHERE c."id" = m."id" AND m."marks" IS NOT NULL;--> statement-breakpoint
-- And what went already is emptied: by the mark, or, where 0120 emptied the
-- conflict that named the record it hung on without leaving a mark, with that
-- one. One about a removal may be empty from the start, so none may be left
-- that still names a place.
UPDATE "sync_conflicts" c
   SET "fields" = '{}', "wanted" = '{}'::jsonb, "seen" = '{}'::jsonb, "found" = '{}'::jsonb, "updated_at" = now()
  FROM (SELECT d."id", d."tenant_id", d."user_id", d."sight_marks",
               CASE WHEN d."entity" = 'attachment_versions' THEN 'attachments' ELSE d."entity" END AS "entity",
               CASE WHEN d."entity" = 'attachment_versions' THEN d."named_document" ELSE d."record_id" END AS "record_id"
          FROM "sync_conflicts" d
         WHERE (d."fields" <> '{}' OR d."wanted" <> '{}'::jsonb OR d."seen" <> '{}'::jsonb OR d."found" <> '{}'::jsonb)
           AND public.emptied_after_retention_kind(d."entity")
           AND d."entity" NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'stock_movements')
           AND NOT public.logged_as_made(d."tenant_id", d."entity", d."record_id")) p
 WHERE c."id" = p."id"
   AND (public.marked_parent_emptied(p."tenant_id", p."sight_marks")
        OR ((p."sight_marks" IS NULL OR 'out_of_sight' = ANY (p."sight_marks"))
            AND NOT public.logged_as_made(p."tenant_id", p."entity", p."record_id")
            AND EXISTS (SELECT 1 FROM "sync_conflicts" a
                         WHERE a."tenant_id" = p."tenant_id" AND a."entity" = p."entity" AND a."record_id" = p."record_id"
                           AND a."user_id" IS NOT DISTINCT FROM p."user_id" AND a."sight_marks" IS NULL
                           AND a."fields" = '{}' AND a."wanted" = '{}'::jsonb
                           AND a."seen" = '{}'::jsonb AND a."found" = '{}'::jsonb)
            AND NOT EXISTS (SELECT 1 FROM "sync_conflicts" a
                             WHERE a."tenant_id" = p."tenant_id" AND a."entity" = p."entity" AND a."record_id" = p."record_id"
                               AND a."user_id" IS NOT DISTINCT FROM p."user_id"
                               AND a."wanted" ?| ARRAY['activityId', 'workOrderId', 'defectId', 'propertyId', 'buildingId',
                                                       'roomId', 'assetId', 'contractId', 'contractorId'])));--> statement-breakpoint
ALTER TABLE "attachment_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sync_conflicts" FORCE ROW LEVEL SECURITY;
