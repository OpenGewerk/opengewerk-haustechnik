-- The conflicts of the sync about records that went after their retention
-- (GHSA-98cv-mr3p-h5p6). A conflict keeps what a device wanted to write, what
-- it had seen and what the server had: values of the record, the answers of a
-- test or the name on a signature. Emptying an evidence, an activity or a
-- defect (#340) removed or emptied the records, the removal run deleted the
-- tasks and forgot the person of a reading, a booking and material, and their
-- conflicts kept all of it. The list no longer showed them once the record was
-- out of sight, but the information under Art. 15 GDPR read them on.
--
-- - Each conflict notes as it is written whether the person who sent it sees
--   its record (`conflict_marks_for`, in `sight_marks`): `held` where they see
--   the row, or for a row that went, the area and property the change log
--   last wrote of it, those it had as it went (a version of a document
--   follows its document). A row that is there out of their sight, as after
--   its building moved to another area, is out of it. For a record that was
--   never made, as one a device made and the server refused, held where they
--   see the activity, work order, defect or document the device wanted to hang
--   it on, for the kinds whose emptying removes it with that one, and then
--   that one is noted with it (`parent:<table>:<id>`). Otherwise
--   `out_of_sight`.
-- - Only a held conflict is ever emptied, now and at every later emptying or
--   run, in the sight of every area (`record_emptied_after_retention`): an
--   activity or a defect that was emptied; a record the emptying of an
--   activity deletes, which goes on no other way (#409), once it is gone; a
--   version of a document, which only the purge of its document deletes, and
--   the document purged; a task, which only the run deletes; a reading, a
--   booking or material whose person the run forgot; and a record that was
--   never made, by the one record it was noted to hang on and by nothing else
--   it names. Whether a record was made, and with a person, the change log
--   tells by its entries alone, not by their values, which whoever leads may
--   black out.
-- - A conflict out of the sight of its person is never emptied: it keeps what
--   their device sent, and the list of their conflicts says nothing about a
--   record they do not see, not whether it is there and not whether it was
--   emptied.
-- - A conflict that is emptied stays, open or resolved, without fields and
--   values, so that it can be closed.
-- - A conflict and a removal written at the same moment wait for each other:
--   each takes the counter of the sync and the chain of the log first, in the
--   order every logged change takes them (opengewerk#914), and an emptying
--   confirmed holds them already with the line its confirmation writes into
--   the log. Whichever comes second reads what the first committed.
--
-- The update empties the conflicts of the emptyings before it, which have no
-- marks, as the owner of the tables, under NO FORCE for the statement.
-- The marks of the sight, in a column of their own beside those of the
-- foundation. The foundation hands a conflict out with the columns its schema
-- names, `kept_marks` among them; this one it does not know and never hands
-- out, so the device does not learn from it whether a record out of its sight
-- is there.
ALTER TABLE "sync_conflicts" ADD COLUMN "sight_marks" text[];--> statement-breakpoint
-- The limits of an access from outside (0070), which a transaction may set
-- aside like its areas (`app.all_limits`, as `app.all_areas`): the functions
-- of this migration do so to ask whether a record is there at all, and put
-- them back afterwards. Nothing else sets it.
CREATE OR REPLACE FUNCTION "session_limit_properties"() RETURNS uuid[]
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT CASE WHEN count(*) = 0 THEN NULL ELSE array_agg(l.property_id) END
	  FROM public.member_limit_properties l
	 WHERE l.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
	   AND l.user_id = nullif(current_setting('app.user_id', true), '')
	   AND coalesce(current_setting('app.all_limits', true), '') <> 'on'
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "session_limit_asset_kinds"() RETURNS text[]
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT CASE WHEN count(*) = 0 THEN NULL ELSE array_agg(l.asset_kind) END
	  FROM public.member_limit_asset_kinds l
	 WHERE l.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
	   AND l.user_id = nullif(current_setting('app.user_id', true), '')
	   AND coalesce(current_setting('app.all_limits', true), '') <> 'on'
$$;--> statement-breakpoint
-- What a conflict asks quickly: the conflicts about one record.
CREATE INDEX "sync_conflicts_record_idx" ON "sync_conflicts" USING btree ("tenant_id","entity","record_id");--> statement-breakpoint
CREATE FUNCTION "named_record"(p_values jsonb, p_field text) RETURNS uuid
	LANGUAGE sql
	IMMUTABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT CASE WHEN p_values ->> p_field ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	            THEN (p_values ->> p_field)::uuid END
$$;--> statement-breakpoint
-- Whether the change log wrote the record as made, and with a value in the
-- column where one is named. An entry stays when its value is blacked out.
CREATE FUNCTION "logged_as_made"(p_tenant uuid, p_table text, p_record uuid, p_column text DEFAULT NULL) RETURNS boolean
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT EXISTS (SELECT 1 FROM public.audit_entries e
	                WHERE e.tenant_id = p_tenant AND e.table_name = p_table AND e.record_id = p_record
	                  AND e.operation = 'insert' AND (p_column IS NULL OR e.field = p_column))
$$;--> statement-breakpoint
-- What the change log last wrote of a column, as the record was made or
-- changed: the area a row had as it went, not the one it was made in.
CREATE FUNCTION "logged_value"(p_tenant uuid, p_table text, p_record uuid, p_column text) RETURNS text
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT e.new_value
	  FROM public.audit_entries e
	 WHERE e.tenant_id = p_tenant AND e.table_name = p_table AND e.record_id = p_record
	   AND e.operation IN ('insert', 'update') AND e.field = p_column
	 ORDER BY e.sequence DESC
	 LIMIT 1
$$;--> statement-breakpoint
-- The kinds of record of the sync whose conflicts a removal after retention
-- empties.
CREATE FUNCTION "emptied_after_retention_kind"(p_entity text) RETURNS boolean
	LANGUAGE sql
	IMMUTABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT p_entity IN ('activities', 'defects', 'activity_duties', 'work_orders', 'attachments', 'activity_answers',
	                    'activity_signatures', 'work_order_decisions', 'work_order_participants', 'work_order_notes',
	                    'work_order_materials', 'service_reports', 'briefings', 'work_permits', 'attachment_versions',
	                    'tasks', 'meter_readings', 'stock_movements')
$$;--> statement-breakpoint
-- What a conflict notes as it is written, in the sight of the person of the
-- transaction (see above). Only the application is narrowed by the policies;
-- the owner of the tables and an administrator see every row.
CREATE FUNCTION "conflict_marks_for"(p_tenant uuid, p_entity text, p_record uuid, p_values jsonb) RETURNS text[]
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

	IF there THEN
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

	IF there THEN
		RETURN ARRAY['out_of_sight'];
	END IF;

	-- Never made: held by the first record it names that the person sees,
	-- and by that one alone, for the kinds an emptying of that one removes
	-- (as `named_parent_emptied` asks the conflicts from before the marks).
	IF NOT public.logged_as_made(p_tenant, p_entity, p_record) THEN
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
		                   WHERE t.tenant_id = p_tenant AND t.id = public.named_record(p_values, 'attachmentId')) THEN
			RETURN ARRAY['held', 'parent:attachments:' || public.named_record(p_values, 'attachmentId')];
		END IF;

		RETURN ARRAY['out_of_sight'];
	END IF;

	IF p_entity = 'attachment_versions' THEN
		document := public.logged_value(p_tenant, p_entity, p_record, 'attachment_id');

		RETURN CASE WHEN document ~* uuid_shape
		             AND EXISTS (SELECT 1 FROM public.attachments t WHERE t.tenant_id = p_tenant AND t.id = document::uuid)
		            THEN ARRAY['held'] ELSE ARRAY['out_of_sight'] END;
	END IF;

	area := public.logged_value(p_tenant, p_entity, p_record, 'area_id');
	property := public.logged_value(p_tenant, p_entity, p_record, 'property_id');

	RETURN CASE WHEN area ~* uuid_shape AND property ~* uuid_shape
	             AND (public.session_sees_all_areas() OR area::uuid = ANY (public.session_areas()))
	             AND (public.session_limit_properties() IS NULL OR property::uuid = ANY (public.session_limit_properties()))
	             AND public.session_limit_asset_kinds() IS NULL
	            THEN ARRAY['held'] ELSE ARRAY['out_of_sight'] END;
END;
$$;--> statement-breakpoint
-- Whether the record a conflict about a record never made was noted to hang
-- on (`parent:<table>:<id>`) was emptied: an activity, the activity of a work
-- order, a defect, or a document purged.
CREATE FUNCTION "marked_parent_emptied"(p_tenant uuid, p_marks text[]) RETURNS boolean
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	WITH parent AS (
		SELECT split_part(m, ':', 2) AS kind,
		       CASE WHEN split_part(m, ':', 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		            THEN split_part(m, ':', 3)::uuid END AS id
		  FROM unnest(coalesce(p_marks, '{}')) AS m
		 WHERE m LIKE 'parent:%'
		 LIMIT 1
	)
	SELECT EXISTS (SELECT 1 FROM parent p JOIN public.activities a ON a.tenant_id = p_tenant AND a.id = p.id
	                WHERE p.kind = 'activities' AND a.emptied_at IS NOT NULL)
	    OR EXISTS (SELECT 1 FROM parent p
	                 JOIN public.work_orders w ON w.tenant_id = p_tenant AND w.id = p.id
	                 JOIN public.activities a ON a.tenant_id = p_tenant AND a.id = w.activity_id
	                WHERE p.kind = 'work_orders' AND a.emptied_at IS NOT NULL)
	    OR EXISTS (SELECT 1 FROM parent p JOIN public.defects d ON d.tenant_id = p_tenant AND d.id = p.id
	                WHERE p.kind = 'defects' AND d.emptied_at IS NOT NULL)
	    OR EXISTS (SELECT 1 FROM parent p JOIN public.attachments t ON t.tenant_id = p_tenant AND t.id = p.id
	                WHERE p.kind = 'attachments' AND t.deleted_at IS NOT NULL
	                  AND NOT EXISTS (SELECT 1 FROM public.attachment_versions v
	                                   WHERE v.tenant_id = p_tenant AND v.attachment_id = t.id))
$$;--> statement-breakpoint
-- For a conflict from before the marks, written before this version: what a
-- record never made names in its values, as the update reads it once.
CREATE FUNCTION "named_parent_emptied"(p_tenant uuid, p_entity text, p_values jsonb) RETURNS boolean
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT EXISTS (SELECT 1 FROM public.activities a
	                WHERE a.tenant_id = p_tenant AND a.emptied_at IS NOT NULL
	                  AND p_entity NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'stock_movements',
	                                       'attachment_versions')
	                  AND (a.id = public.named_record(p_values, 'activityId')
	                       OR a.id = (SELECT w.activity_id FROM public.work_orders w
	                                   WHERE w.tenant_id = p_tenant AND w.id = public.named_record(p_values, 'workOrderId'))))
	    OR EXISTS (SELECT 1 FROM public.defects d
	                WHERE d.tenant_id = p_tenant AND d.emptied_at IS NOT NULL AND p_entity = 'attachments'
	                  AND d.id = public.named_record(p_values, 'defectId'))
	    OR EXISTS (SELECT 1 FROM public.attachments t
	                WHERE t.tenant_id = p_tenant AND t.deleted_at IS NOT NULL AND p_entity = 'attachment_versions'
	                  AND t.id = public.named_record(p_values, 'attachmentId')
	                  AND NOT EXISTS (SELECT 1 FROM public.attachment_versions v
	                                   WHERE v.tenant_id = p_tenant AND v.attachment_id = t.id))
$$;--> statement-breakpoint
-- Whether the record of a held conflict went or was emptied after its
-- retention (see above), in every area, which it puts back afterwards, as the
-- emptying itself does, and without the limits of an access from outside,
-- which whoever leads may have beside the role of an auditor: an emptying
-- confirmed by somebody who sees one area or one property asks the held
-- conflicts of others as well, and a row out of their sight is not one that
-- went. Whether the person of a conflict saw its record is asked as it is
-- written (`conflict_marks_for`). For
-- a record never made it asks only the record noted with the conflict, which
-- its person saw. `p_marks` is what the conflict noted; null for one from
-- before them.
CREATE FUNCTION "record_emptied_after_retention"(p_tenant uuid, p_entity text, p_record uuid, p_values jsonb, p_marks text[]) RETURNS boolean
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
		ELSE
			emptied := public.marked_parent_emptied(p_tenant, p_marks);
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
-- The counter of the sync and the chain of the log, for the tenant of the
-- transaction; the owner of the tables, who migrates, waits for nobody.
CREATE FUNCTION "hold_writes_of_the_tenant"(p_tenant uuid) RETURNS void
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF p_tenant::text = nullif(current_setting('app.tenant_id', true), '') THEN
		PERFORM public.file_naming_lock(p_tenant);
	END IF;
END;
$$;--> statement-breakpoint
-- A conflict notes whether its person sees its record, and one that is held
-- keeps nothing of a record that went after its retention.
CREATE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	PERFORM public.hold_writes_of_the_tenant(new.tenant_id);

	new.sight_marks := public.conflict_marks_for(new.tenant_id, new.entity, new.record_id, new.wanted);

	IF 'held' = ANY (new.sight_marks)
	   AND public.record_emptied_after_retention(new.tenant_id, new.entity, new.record_id, new.wanted, new.sight_marks) THEN
		new.fields := '{}';
		new.wanted := '{}'::jsonb;
		new.seen := '{}'::jsonb;
		new.found := '{}'::jsonb;
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "conflicts_of_emptied_records_kept_empty" BEFORE INSERT ON "sync_conflicts"
	FOR EACH ROW EXECUTE FUNCTION "conflict_of_emptied_record_kept_empty"();--> statement-breakpoint
-- An emptying confirmed empties the held conflicts of what it emptied, after
-- the emptying itself (the triggers of the rows fire before the one of the
-- statement), once for all the confirmations of one statement.
CREATE FUNCTION "emptying_empties_conflicts"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	UPDATE public.sync_conflicts c
	   SET fields = '{}', wanted = '{}'::jsonb, seen = '{}'::jsonb, found = '{}'::jsonb, updated_at = now()
	 WHERE c.tenant_id IN (SELECT DISTINCT n.tenant_id FROM confirmed n)
	   AND NOT ('out_of_sight' = ANY (coalesce(c.sight_marks, '{}')))
	   AND (c.fields <> '{}' OR c.wanted <> '{}'::jsonb OR c.seen <> '{}'::jsonb OR c.found <> '{}'::jsonb)
	   AND public.record_emptied_after_retention(c.tenant_id, c.entity, c.record_id, c.wanted, c.sight_marks);

	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "emptying_empties_conflicts" AFTER INSERT ON "evidence_emptyings"
	REFERENCING NEW TABLE AS confirmed
	FOR EACH STATEMENT EXECUTE FUNCTION "emptying_empties_conflicts"();--> statement-breakpoint
CREATE TRIGGER "emptying_empties_conflicts" AFTER INSERT ON "activity_emptyings"
	REFERENCING NEW TABLE AS confirmed
	FOR EACH STATEMENT EXECUTE FUNCTION "emptying_empties_conflicts"();--> statement-breakpoint
CREATE TRIGGER "emptying_empties_conflicts" AFTER INSERT ON "defect_emptyings"
	REFERENCING NEW TABLE AS confirmed
	FOR EACH STATEMENT EXECUTE FUNCTION "emptying_empties_conflicts"();--> statement-breakpoint
-- A task the run removes, and a reading, a booking or material whose person
-- the run forgets, empty their held conflicts as the row goes or changes. A
-- document is purged only by an emptying, whose statement empties its
-- conflicts above.
CREATE FUNCTION "conflicts_emptied_with_their_record"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	PERFORM public.hold_writes_of_the_tenant(old.tenant_id);

	UPDATE public.sync_conflicts c
	   SET fields = '{}', wanted = '{}'::jsonb, seen = '{}'::jsonb, found = '{}'::jsonb, updated_at = now()
	 WHERE c.tenant_id = old.tenant_id AND c.entity = tg_table_name AND c.record_id = old.id
	   AND NOT ('out_of_sight' = ANY (coalesce(c.sight_marks, '{}')));

	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "conflicts_emptied_with_their_record" AFTER DELETE ON "tasks"
	FOR EACH ROW EXECUTE FUNCTION "conflicts_emptied_with_their_record"();--> statement-breakpoint
CREATE TRIGGER "conflicts_emptied_with_their_record" AFTER UPDATE OF "recorded_by" ON "meter_readings"
	FOR EACH ROW WHEN (old.recorded_by IS NOT NULL AND new.recorded_by IS NULL)
	EXECUTE FUNCTION "conflicts_emptied_with_their_record"();--> statement-breakpoint
CREATE TRIGGER "conflicts_emptied_with_their_record" AFTER UPDATE OF "taken_by" ON "work_order_materials"
	FOR EACH ROW WHEN (old.taken_by IS NOT NULL AND new.taken_by IS NULL)
	EXECUTE FUNCTION "conflicts_emptied_with_their_record"();--> statement-breakpoint
CREATE TRIGGER "conflicts_emptied_with_their_record" AFTER UPDATE OF "booked_by" ON "stock_movements"
	FOR EACH ROW WHEN (old.booked_by IS NOT NULL AND new.booked_by IS NULL)
	EXECUTE FUNCTION "conflicts_emptied_with_their_record"();--> statement-breakpoint
-- Called by the application through its triggers, and by nobody else.
REVOKE ALL ON FUNCTION "named_record"(jsonb, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "logged_as_made"(uuid, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "logged_value"(uuid, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "emptied_after_retention_kind"(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "conflict_marks_for"(uuid, text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "marked_parent_emptied"(uuid, text[]) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "named_parent_emptied"(uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "record_emptied_after_retention"(uuid, text, uuid, jsonb, text[]) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "hold_writes_of_the_tenant"(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "conflict_of_emptied_record_kept_empty"() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "emptying_empties_conflicts"() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "conflicts_emptied_with_their_record"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "named_record"(jsonb, text) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "logged_as_made"(uuid, text, uuid, text) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "logged_value"(uuid, text, uuid, text) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "emptied_after_retention_kind"(text) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "conflict_marks_for"(uuid, text, uuid, jsonb) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "marked_parent_emptied"(uuid, text[]) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "named_parent_emptied"(uuid, text, jsonb) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "record_emptied_after_retention"(uuid, text, uuid, jsonb, text[]) TO "opengewerk_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "hold_writes_of_the_tenant"(uuid) TO "opengewerk_app";--> statement-breakpoint
-- The conflicts of the emptyings before this version, which have no marks:
-- the column comes with this migration and goes with its rollback.
-- An installation migrates as the owner of the tables, under FORCE, where the
-- update would meet no row and take every row it reads for one that is gone:
-- the tables it reads and writes go without FORCE for it and get it back
-- right after. The change log the owner reads through its policy for the
-- trigger.
ALTER TABLE "sync_conflicts" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activity_duties" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activity_answers" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activity_signatures" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_decisions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_participants" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_notes" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_materials" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service_reports" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "briefings" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_permits" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachment_versions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meter_readings" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stock_movements" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "sync_conflicts" c
   SET "fields" = '{}', "wanted" = '{}'::jsonb, "seen" = '{}'::jsonb, "found" = '{}'::jsonb, "updated_at" = now()
 WHERE (c."fields" <> '{}' OR c."wanted" <> '{}'::jsonb OR c."seen" <> '{}'::jsonb OR c."found" <> '{}'::jsonb)
   AND public.record_emptied_after_retention(c."tenant_id", c."entity", c."record_id", c."wanted", NULL);--> statement-breakpoint
ALTER TABLE "stock_movements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meter_readings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachment_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_permits" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "briefings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service_reports" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_materials" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_participants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_decisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activity_signatures" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activity_answers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activity_duties" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sync_conflicts" FORCE ROW LEVEL SECURITY;
