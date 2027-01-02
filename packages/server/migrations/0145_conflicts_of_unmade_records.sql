-- The conflicts about a record that was never made (GHSA-h2w9-q2gj-4hrj,
-- GHSA-qhf3-jc57-2xvq) or that its person does not see (GHSA-qxrc-5xg9-94cq).
-- A device sends a record it made and what it did to it later as operations of
-- their own: an answer and then its remark, a photo and then its title, and a
-- document apart from its version with the file. Where the server refused them
-- all, only the conflict about the first names the activity or the defect it
-- hangs on, and is emptied with it (0120). The others name a record that is not
-- there. They were noted as out of sight, which nothing empties, and kept the
-- remark, the title, or the name of the file with its hash and its size.
--
-- - Such a conflict now takes the marks of the one that names the record it
--   hangs on, of the same person: held, and by that record (`beside`). Where
--   several name one, it is the newest there is when the conflict comes, or
--   else the first that comes after it. None is written again after that: a
--   device may send thousands about one record at once, and the other writes of
--   the tenant wait for them. Where the person did not see that record, no
--   conflict has such a mark, and all keep what the device sent, as before.
-- - A record that is there, or went, out of the areas of the person, and a
--   document of a contract or a contractor, are taken for one never made. 0120
--   left its conflict out of sight, whatever it named, so that it kept its
--   values where the conflict about an id nobody gave was emptied, and the list
--   told one from the other.
-- - The update does the same once for the conflicts there are, and empties
--   those whose record went already. What a person saw as an older conflict was
--   written nobody knows any more: one about a record that was made keeps the
--   marks it has, and goes with what it went with before. No later conflict
--   changes one from before this version (`before`, or no marks at all), and
--   none takes anything from it: its marks tell whether its record is there.
-- - Where only the marks of a conflict change, `updated_at` stays: the list
--   hands it out, and it would tell what the marks are kept back for.
-- The document a conflict about a version names, in a column of its own: the
-- policies keep an index on a value inside of `wanted` from being used. It goes
-- with the value when the conflict is emptied. Like `sight_marks` the
-- foundation does not know it and never hands it out.
ALTER TABLE "sync_conflicts" ADD COLUMN "named_document" uuid
	GENERATED ALWAYS AS (CASE WHEN "entity" = 'attachment_versions' THEN public.named_record("wanted", 'attachmentId') END) STORED;--> statement-breakpoint
-- One index for each lookup of the trigger below, so that a conflict costs the
-- same however many its person has about the record already. Those of other
-- persons about the same record are read along.
CREATE INDEX "sync_conflicts_named_document_idx" ON "sync_conflicts" USING btree ("tenant_id","named_document") WHERE 'out_of_sight' = ANY ("sight_marks");--> statement-breakpoint
CREATE INDEX "sync_conflicts_naming_document_idx" ON "sync_conflicts" USING btree ("tenant_id","entity","record_id","created_at" DESC,"id" DESC) WHERE "named_document" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sync_conflicts_marked_parent_idx" ON "sync_conflicts" USING btree ("tenant_id","entity","record_id","created_at" DESC,"id" DESC) WHERE "sight_marks"[2] LIKE 'parent:%';--> statement-breakpoint
CREATE INDEX "sync_conflicts_out_of_sight_idx" ON "sync_conflicts" USING btree ("tenant_id","entity","record_id") WHERE 'out_of_sight' = ANY ("sight_marks");--> statement-breakpoint
-- The document of a version, as the newest conflict of a person about that
-- version names it. One from before this version counts only for the update
-- below (`p_update`).
CREATE FUNCTION "document_named_beside"(p_tenant uuid, p_user text, p_version uuid, p_update boolean) RETURNS uuid
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT c.named_document
	  FROM public.sync_conflicts c
	 WHERE c.tenant_id = p_tenant AND c.entity = 'attachment_versions' AND c.record_id = p_version
	   AND c.user_id IS NOT DISTINCT FROM p_user AND c.named_document IS NOT NULL
	   AND (p_update OR NOT 'before' = ANY (coalesce(c.sight_marks, ARRAY['before'])))
	 ORDER BY c.created_at DESC, c.id DESC
	 LIMIT 1
$$;--> statement-breakpoint
-- The marks of the newest conflict of a person that names what a record they do
-- not see hangs on: one about the same record, or about the document of a
-- version, which another conflict about that version may name. One from before
-- this version counts only for the update below, which marks those as such
-- (`before`) when it is done. A conflict from
-- before 0096 may have no person; those belong together.
CREATE FUNCTION "unseen_record_marks"(p_tenant uuid, p_user text, p_entity text, p_record uuid, p_document uuid, p_update boolean) RETURNS text[]
	LANGUAGE plpgsql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	marks text[];
	document uuid := p_document;
BEGIN
	IF document IS NULL AND p_entity = 'attachment_versions' THEN
		document := public.document_named_beside(p_tenant, p_user, p_record, p_update);
	END IF;

	-- Two lookups of their own, so that each takes the index.
	SELECT n.sight_marks[1:2] INTO marks
	  FROM ((SELECT c.sight_marks, c.created_at, c.id
	           FROM public.sync_conflicts c
	          WHERE c.tenant_id = p_tenant AND c.entity = p_entity AND c.record_id = p_record
	            AND c.user_id IS NOT DISTINCT FROM p_user AND c.sight_marks[2] LIKE 'parent:%'
	            AND NOT 'before' = ANY (c.sight_marks)
	          ORDER BY c.created_at DESC, c.id DESC
	          LIMIT 1)
	        UNION ALL
	        (SELECT c.sight_marks, c.created_at, c.id
	           FROM public.sync_conflicts c
	          WHERE c.tenant_id = p_tenant AND c.entity = 'attachments' AND c.record_id = document
	            AND c.user_id IS NOT DISTINCT FROM p_user AND c.sight_marks[2] LIKE 'parent:%'
	            AND NOT 'before' = ANY (c.sight_marks)
	          ORDER BY c.created_at DESC, c.id DESC
	          LIMIT 1)) n
	 ORDER BY n.created_at DESC, n.id DESC
	 LIMIT 1;

	RETURN marks;
END;
$$;--> statement-breakpoint
-- Whether a document hangs on a contract or on a contractor. It lies in no area
-- then, the policies let it through for everybody, and only a right holds it
-- back, which the database does not know. No emptying removes one.
CREATE FUNCTION "document_of_contract_or_firm"(p_tenant uuid, p_document uuid) RETURNS boolean
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT EXISTS (SELECT 1 FROM public.attachments t
	                WHERE t.tenant_id = p_tenant AND t.id = p_document
	                  AND (t.contract_id IS NOT NULL OR t.contractor_id IS NOT NULL))
$$;--> statement-breakpoint
-- As 0120 has them, but for a record the person does not see.
CREATE OR REPLACE FUNCTION "conflict_marks_for"(p_tenant uuid, p_entity text, p_record uuid, p_values jsonb) RETURNS text[]
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	there boolean;
	areas text;
	limits text;
	area text;
	property text;
	document text;
	uuid_shape constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
	IF NOT public.emptied_after_retention_kind(p_entity) OR current_user <> 'opengewerk_app' THEN
		RETURN ARRAY['held'];
	END IF;

	EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE tenant_id = $1 AND id = $2)', p_entity)
	   INTO there USING p_tenant, p_record;

	-- A document in no area is taken for one out of sight, for whoever reads
	-- the contracts or the contractors as well.
	IF there AND NOT (p_entity = 'attachments' AND public.document_of_contract_or_firm(p_tenant, p_record))
	   AND NOT (p_entity = 'attachment_versions'
	            AND public.document_of_contract_or_firm(p_tenant, (SELECT v.attachment_id FROM public.attachment_versions v
	                                                       WHERE v.tenant_id = p_tenant AND v.id = p_record))) THEN
		RETURN ARRAY['held'];
	END IF;

	-- A row that is there, out of the sight of the person, is out of it,
	-- whatever the change log wrote of its area. Asked in every area and
	-- without the limits of an access, which are put back afterwards.
	areas := current_setting('app.all_areas', true);
	limits := current_setting('app.all_limits', true);
	PERFORM set_config('app.all_areas', 'on', true);
	PERFORM set_config('app.all_limits', 'on', true);
	EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE tenant_id = $1 AND id = $2)', p_entity)
	   INTO there USING p_tenant, p_record;
	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);
	PERFORM set_config('app.all_limits', coalesce(limits, ''), true);

	-- A row that went is held where the person saw it as it went.
	IF NOT there AND public.logged_as_made(p_tenant, p_entity, p_record) THEN
		IF p_entity = 'attachment_versions' THEN
			document := public.logged_value(p_tenant, p_entity, p_record, 'attachment_id');

			IF document ~* uuid_shape
			   AND EXISTS (SELECT 1 FROM public.attachments t WHERE t.tenant_id = p_tenant AND t.id = document::uuid)
			   AND NOT public.document_of_contract_or_firm(p_tenant, document::uuid) THEN
				RETURN ARRAY['held'];
			END IF;
		ELSE
			area := public.logged_value(p_tenant, p_entity, p_record, 'area_id');
			property := public.logged_value(p_tenant, p_entity, p_record, 'property_id');

			IF area ~* uuid_shape AND property ~* uuid_shape
			   AND (public.session_sees_all_areas() OR area::uuid = ANY (public.session_areas()))
			   AND (public.session_limit_properties() IS NULL OR property::uuid = ANY (public.session_limit_properties()))
			   AND public.session_limit_asset_kinds() IS NULL THEN
				RETURN ARRAY['held'];
			END IF;
		END IF;
	END IF;

	-- Never made, or there or gone out of the sight of the person, which are
	-- one to them: held by the first record it names that they see, and by that
	-- one alone, for the kinds an emptying of that one removes (as
	-- `named_parent_emptied` asks the conflicts from before the marks).
	IF p_entity NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'stock_movements', 'attachment_versions')
	   AND EXISTS (SELECT 1 FROM public.activities a
	                WHERE a.tenant_id = p_tenant AND a.id = public.named_record(p_values, 'activityId')) THEN
		RETURN ARRAY['held', 'parent:activities:' || public.named_record(p_values, 'activityId')];
	ELSIF p_entity NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'stock_movements', 'attachment_versions')
	      AND EXISTS (SELECT 1 FROM public.work_orders w
	                   WHERE w.tenant_id = p_tenant AND w.id = public.named_record(p_values, 'workOrderId')) THEN
		RETURN ARRAY['held', 'parent:work_orders:' || public.named_record(p_values, 'workOrderId')];
	ELSIF p_entity = 'attachments'
	      AND EXISTS (SELECT 1 FROM public.defects d
	                   WHERE d.tenant_id = p_tenant AND d.id = public.named_record(p_values, 'defectId')) THEN
		RETURN ARRAY['held', 'parent:defects:' || public.named_record(p_values, 'defectId')];
	ELSIF p_entity = 'attachment_versions'
	      AND EXISTS (SELECT 1 FROM public.attachments t
	                   WHERE t.tenant_id = p_tenant AND t.id = public.named_record(p_values, 'attachmentId')
	                     AND t.contract_id IS NULL AND t.contractor_id IS NULL) THEN
		RETURN ARRAY['held', 'parent:attachments:' || public.named_record(p_values, 'attachmentId')];
	END IF;

	RETURN ARRAY['out_of_sight'];
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "record_emptied_after_retention"(p_tenant uuid, p_entity text, p_record uuid, p_values jsonb, p_marks text[]) RETURNS boolean
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	activity uuid;
	defect uuid;
	attachment uuid;
	there boolean := false;
	emptied boolean := false;
	areas text := current_setting('app.all_areas', true);
	limits text := current_setting('app.all_limits', true);
BEGIN
	IF NOT public.emptied_after_retention_kind(p_entity) THEN
		RETURN false;
	END IF;

	-- Held by the record it was noted to hang on: that one alone is asked, and
	-- nothing of its own record, which the person does not see.
	IF p_marks[2] LIKE 'parent:%' THEN
		PERFORM set_config('app.all_areas', 'on', true);
		PERFORM set_config('app.all_limits', 'on', true);
		emptied := public.marked_parent_emptied(p_tenant, p_marks);
		PERFORM set_config('app.all_areas', coalesce(areas, ''), true);
		PERFORM set_config('app.all_limits', coalesce(limits, ''), true);

		RETURN emptied;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);
	PERFORM set_config('app.all_limits', 'on', true);

	EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE tenant_id = $1 AND id = $2)', p_entity)
	   INTO there USING p_tenant, p_record;

	IF p_entity = 'activities' THEN
		activity := p_record;
	ELSIF p_entity = 'defects' THEN
		defect := p_record;
	ELSIF p_entity = 'activity_duties' THEN
		SELECT d.activity_id INTO activity FROM public.activity_duties d WHERE d.tenant_id = p_tenant AND d.id = p_record;
	ELSIF p_entity = 'work_orders' THEN
		SELECT w.activity_id INTO activity FROM public.work_orders w WHERE w.tenant_id = p_tenant AND w.id = p_record;
	ELSIF p_entity = 'attachments' THEN
		attachment := p_record;
		SELECT t.activity_id, t.defect_id INTO activity, defect
		  FROM public.attachments t WHERE t.tenant_id = p_tenant AND t.id = p_record;
	END IF;

	IF NOT there THEN
		IF public.logged_as_made(p_tenant, p_entity, p_record) THEN
			-- One of these goes on one way only: with the emptying of its
			-- activity (#409), with the purge of its document (0099), or with
			-- the run (0101).
			emptied := p_entity IN ('activity_answers', 'activity_signatures', 'work_order_decisions',
			                        'work_order_participants', 'work_order_notes', 'work_order_materials',
			                        'service_reports', 'briefings', 'work_permits', 'attachment_versions', 'tasks');
		ELSIF p_marks IS NULL THEN
			emptied := public.named_parent_emptied(p_tenant, p_entity, p_values);
		END IF;
	END IF;

	emptied := emptied
		OR EXISTS (SELECT 1 FROM public.activities a
		            WHERE a.tenant_id = p_tenant AND a.id = activity AND a.emptied_at IS NOT NULL)
		OR EXISTS (SELECT 1 FROM public.defects d
		            WHERE d.tenant_id = p_tenant AND d.id = defect AND d.emptied_at IS NOT NULL)
		-- A document purged keeps its row, marked as deleted, and loses every
		-- version; nothing else takes a version away (0099).
		OR EXISTS (SELECT 1 FROM public.attachments t
		            WHERE t.tenant_id = p_tenant AND t.id = attachment AND t.deleted_at IS NOT NULL
		              AND NOT EXISTS (SELECT 1 FROM public.attachment_versions v
		                               WHERE v.tenant_id = p_tenant AND v.attachment_id = t.id))
		OR (p_entity = 'meter_readings'
		    AND EXISTS (SELECT 1 FROM public.meter_readings r
		                 WHERE r.tenant_id = p_tenant AND r.id = p_record AND r.recorded_by IS NULL)
		    AND public.logged_as_made(p_tenant, p_entity, p_record, 'recorded_by'))
		OR (p_entity = 'work_order_materials'
		    AND EXISTS (SELECT 1 FROM public.work_order_materials m
		                 WHERE m.tenant_id = p_tenant AND m.id = p_record AND m.taken_by IS NULL)
		    AND public.logged_as_made(p_tenant, p_entity, p_record, 'taken_by'))
		OR (p_entity = 'stock_movements'
		    AND EXISTS (SELECT 1 FROM public.stock_movements s
		                 WHERE s.tenant_id = p_tenant AND s.id = p_record AND s.booked_by IS NULL)
		    AND public.logged_as_made(p_tenant, p_entity, p_record, 'booked_by'));

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);
	PERFORM set_config('app.all_limits', coalesce(limits, ''), true);

	RETURN emptied;
END;
$$;--> statement-breakpoint
-- And for a conflict held by another record than its own, but for one of the
-- person who is forgotten: theirs goes with them.
CREATE OR REPLACE FUNCTION "conflicts_emptied_with_their_record"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	PERFORM public.hold_writes_of_the_tenant(old.tenant_id);

	UPDATE public.sync_conflicts c
	   SET fields = '{}', wanted = '{}'::jsonb, seen = '{}'::jsonb, found = '{}'::jsonb, updated_at = now()
	 WHERE c.tenant_id = old.tenant_id AND c.entity = tg_table_name AND c.record_id = old.id
	   AND NOT ('out_of_sight' = ANY (coalesce(c.sight_marks, '{}')))
	   AND (coalesce(c.sight_marks[2], '') NOT LIKE 'parent:%'
	        OR c.user_id = coalesce(to_jsonb(old) ->> 'taken_by', ''));

	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	gone boolean;
	named text[];
	versions uuid[];
BEGIN
	PERFORM public.hold_writes_of_the_tenant(new.tenant_id);

	new.sight_marks := public.conflict_marks_for(new.tenant_id, new.entity, new.record_id, new.wanted);

	-- A record the person does not see hangs where its other conflicts say.
	IF 'out_of_sight' = ANY (new.sight_marks) THEN
		named := public.unseen_record_marks(
			new.tenant_id, new.user_id, new.entity, new.record_id,
			CASE WHEN new.entity = 'attachment_versions' THEN public.named_record(new.wanted, 'attachmentId') END, false);

		IF named IS NOT NULL THEN
			new.sight_marks := named || ARRAY['beside'];
		END IF;
	END IF;

	gone := 'held' = ANY (new.sight_marks)
	        AND public.record_emptied_after_retention(new.tenant_id, new.entity, new.record_id, new.wanted, new.sight_marks);

	-- And the other way round, for those that name nothing themselves and came
	-- first, but for the ones from before this version; also from one that only
	-- led there, as a version that names its document. Only a record the person
	-- does not see has such a mark.
	IF new.sight_marks[2] LIKE 'parent:%' THEN
		UPDATE public.sync_conflicts c
		   SET sight_marks = new.sight_marks[1:2] || ARRAY['beside'],
		       fields = CASE WHEN gone THEN '{}' ELSE c.fields END,
		       wanted = CASE WHEN gone THEN '{}'::jsonb ELSE c.wanted END,
		       seen = CASE WHEN gone THEN '{}'::jsonb ELSE c.seen END,
		       found = CASE WHEN gone THEN '{}'::jsonb ELSE c.found END,
		       updated_at = CASE WHEN gone THEN now() ELSE c.updated_at END
		 WHERE c.tenant_id = new.tenant_id AND c.entity = new.entity AND c.record_id = new.record_id
		   AND c.user_id IS NOT DISTINCT FROM new.user_id
		   AND 'out_of_sight' = ANY (c.sight_marks) AND NOT 'before' = ANY (c.sight_marks);
	END IF;

	IF new.entity = 'attachments' AND new.sight_marks[2] LIKE 'parent:%' THEN
		-- Looked up first and on its own, so that the index is used whatever the
		-- planner knows of the table; mostly there is none.
		versions := ARRAY(SELECT DISTINCT v.record_id FROM public.sync_conflicts v
		                   WHERE v.tenant_id = new.tenant_id AND v.named_document = new.record_id
		                     AND v.user_id IS NOT DISTINCT FROM new.user_id
		                     AND 'out_of_sight' = ANY (v.sight_marks) AND NOT 'before' = ANY (v.sight_marks));
	END IF;

	IF cardinality(versions) > 0 THEN
		UPDATE public.sync_conflicts c
		   SET sight_marks = new.sight_marks[1:2] || ARRAY['beside'],
		       fields = CASE WHEN gone THEN '{}' ELSE c.fields END,
		       wanted = CASE WHEN gone THEN '{}'::jsonb ELSE c.wanted END,
		       seen = CASE WHEN gone THEN '{}'::jsonb ELSE c.seen END,
		       found = CASE WHEN gone THEN '{}'::jsonb ELSE c.found END,
		       updated_at = CASE WHEN gone THEN now() ELSE c.updated_at END
		 WHERE c.tenant_id = new.tenant_id AND c.entity = 'attachment_versions'
		   AND c.record_id = ANY (versions)
		   AND c.user_id IS NOT DISTINCT FROM new.user_id
		   AND 'out_of_sight' = ANY (c.sight_marks) AND NOT 'before' = ANY (c.sight_marks);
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
REVOKE ALL ON FUNCTION "document_of_contract_or_firm"(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "document_named_beside"(uuid, text, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "unseen_record_marks"(uuid, text, text, uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "document_of_contract_or_firm"(uuid, uuid) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "document_named_beside"(uuid, text, uuid, boolean) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "unseen_record_marks"(uuid, text, text, uuid, uuid, boolean) TO "opengewerk_app";--> statement-breakpoint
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
   SET "sight_marks" = ARRAY['held', p."mark"]
  FROM (SELECT d."id",
               CASE WHEN a."id" IS NOT NULL THEN 'parent:activities:' || a."id"
                    WHEN w."id" IS NOT NULL THEN 'parent:work_orders:' || w."id"
                    WHEN t."id" IS NOT NULL THEN 'parent:attachments:' || t."id"
                    ELSE 'parent:defects:' || f."id" END AS "mark"
          FROM "sync_conflicts" d
          LEFT JOIN "activities" a ON a."tenant_id" = d."tenant_id" AND a."id" = public.named_record(d."wanted", 'activityId')
                                 AND d."entity" <> 'attachment_versions'
          LEFT JOIN "work_orders" w ON w."tenant_id" = d."tenant_id" AND w."id" = public.named_record(d."wanted", 'workOrderId')
                                  AND d."entity" <> 'attachment_versions'
          LEFT JOIN "defects" f ON f."tenant_id" = d."tenant_id" AND d."entity" = 'attachments'
                               AND f."id" = public.named_record(d."wanted", 'defectId')
          LEFT JOIN "attachments" t ON t."tenant_id" = d."tenant_id" AND t."id" = d."named_document"
         WHERE d."sight_marks" IS NULL AND public.emptied_after_retention_kind(d."entity")
           AND d."entity" NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'stock_movements')
           AND (a."id" IS NOT NULL OR w."id" IS NOT NULL OR f."id" IS NOT NULL OR t."id" IS NOT NULL)
           AND NOT public.logged_as_made(d."tenant_id", d."entity", d."record_id")) p
 WHERE c."id" = p."id";--> statement-breakpoint
-- Every other conflict about such a record, and about a version of such a
-- document, takes them, whichever of the two is from before 0120.
UPDATE "sync_conflicts" c
   SET "sight_marks" = m."marks"
  FROM (SELECT d."id", public.unseen_record_marks(d."tenant_id", d."user_id", d."entity", d."record_id", d."named_document", true) AS "marks"
          FROM "sync_conflicts" d
         WHERE (d."sight_marks" IS NULL OR 'out_of_sight' = ANY (d."sight_marks"))
           AND public.emptied_after_retention_kind(d."entity")
           AND NOT public.logged_as_made(d."tenant_id", d."entity", d."record_id")) m
 WHERE c."id" = m."id" AND m."marks" IS NOT NULL;--> statement-breakpoint
-- And what went already is emptied: by the mark, or, where 0120 emptied the
-- conflict that named the record it hung on without leaving a mark, with that
-- one. One about a removal is empty from the start. The emptying changed
-- `updated_at`, which tells the two apart, but so does settling a conflict, so
-- none may be left either that still names a place.
UPDATE "sync_conflicts" c
   SET "fields" = '{}', "wanted" = '{}'::jsonb, "seen" = '{}'::jsonb, "found" = '{}'::jsonb, "updated_at" = now()
  FROM (SELECT d."id", d."tenant_id", d."user_id", d."sight_marks",
               CASE WHEN d."entity" = 'attachment_versions' THEN 'attachments' ELSE d."entity" END AS "entity",
               CASE WHEN d."entity" = 'attachment_versions' THEN coalesce(d."named_document", public.document_named_beside(d."tenant_id", d."user_id", d."record_id", true))
                    ELSE d."record_id" END AS "record_id"
          FROM "sync_conflicts" d
         WHERE (d."fields" <> '{}' OR d."wanted" <> '{}'::jsonb OR d."seen" <> '{}'::jsonb OR d."found" <> '{}'::jsonb)
           AND public.emptied_after_retention_kind(d."entity")
           AND d."entity" NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'stock_movements')
           AND (d."sight_marks"[2] LIKE 'parent:%'
                OR NOT public.logged_as_made(d."tenant_id", d."entity", d."record_id"))) p
 WHERE c."id" = p."id"
   AND (public.marked_parent_emptied(p."tenant_id", p."sight_marks")
        OR ((p."sight_marks" IS NULL OR 'out_of_sight' = ANY (p."sight_marks"))
            AND NOT public.logged_as_made(p."tenant_id", p."entity", p."record_id")
            AND EXISTS (SELECT 1 FROM "sync_conflicts" a
                         WHERE a."tenant_id" = p."tenant_id" AND a."entity" = p."entity" AND a."record_id" = p."record_id"
                           AND a."user_id" IS NOT DISTINCT FROM p."user_id" AND a."sight_marks" IS NULL
                           AND a."updated_at" <> a."created_at"
                           AND a."fields" = '{}' AND a."wanted" = '{}'::jsonb
                           AND a."seen" = '{}'::jsonb AND a."found" = '{}'::jsonb)
            AND NOT EXISTS (SELECT 1 FROM "sync_conflicts" a
                             WHERE a."tenant_id" = p."tenant_id" AND a."entity" = p."entity" AND a."record_id" = p."record_id"
                               AND a."user_id" IS NOT DISTINCT FROM p."user_id"
                               AND a."wanted" ?| ARRAY['activityId', 'workOrderId', 'defectId', 'propertyId', 'buildingId',
                                                       'roomId', 'assetId', 'contractId', 'contractorId'])));--> statement-breakpoint
-- What there is now no later conflict changes.
UPDATE "sync_conflicts" SET "sight_marks" = "sight_marks" || ARRAY['before'] WHERE "sight_marks" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sync_conflicts" FORCE ROW LEVEL SECURITY;
