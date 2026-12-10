-- The conflicts of the sync about records that went after their retention
-- (GHSA-98cv-mr3p-h5p6). A conflict keeps what a device wanted to write, what
-- it had seen and what the server had: values of the record, the answers of a
-- test or the name on a signature. Emptying an evidence, an activity or a
-- defect (#340) removed or emptied the records, the removal run deleted the
-- tasks and forgot the person of a reading and of material, and their
-- conflicts kept all of it. The list no longer showed them once the record was
-- out of sight, but the information under Art. 15 GDPR read them on.
--
-- - `record_emptied_after_retention`: whether a record of the sync went or was
--   emptied after its retention. An activity or a defect that was emptied; a
--   record the emptying of an activity deletes, which goes on no other way
--   (#409), once it is gone; a version of a document, which only the purge of
--   its document deletes, and the document purged; a task, which only the run
--   deletes; a reading or material whose person the run forgot. A record that
--   was never made, as one a device made and the server refused, counts by
--   the activity, defect, work order or document the device wanted it to hang
--   on, asked in the sight of the person who sent it: whether such a record
--   out of their sight was emptied is nothing they learn from the list of
--   their conflicts. Whether a record was made, and
--   with a person, the change log tells by its entries alone, not by their
--   values, which whoever leads may black out. It reads in every area and
--   without the limits of an access from outside, and puts both back
--   afterwards, as the emptying itself does.
-- - Every emptying confirmed empties the conflicts of what it emptied, its
--   documents purged with it included, once per statement. A task the run
--   removes, and a reading or material whose person is forgotten, empty their
--   conflicts as the row goes or changes.
-- - A conflict written about such a record afterwards keeps nothing either.
--   It stays, open or resolved, as one about a record the person no longer
--   sees: without fields and values, so that it can be closed.
-- - Each conflict notes as it is written whether the person who sent it sees
--   its record (`held` in `kept_marks`): the record itself, or for a row that
--   went, the activity, work order, document or property it hung on. Only
--   such a conflict is emptied in the sight of every area, now and later.
--   One about a record out of their sight (`out_of_sight`) is asked only in
--   their sight and never emptied afterwards: it keeps what their device
--   sent, and the list of their conflicts says nothing about a record they
--   do not see, not whether it is there and not whether it was emptied.
-- - A conflict and a removal written at the same moment wait for each other:
--   each takes the counter of the sync and the chain of the log first, in the
--   order every logged change takes them (opengewerk#914), and an emptying
--   confirmed holds them already with the line its confirmation writes into
--   the log. Whichever comes second reads what the first committed.
--
-- The update empties the conflicts of the emptyings before it, as the owner
-- of the tables, under NO FORCE for the statement.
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
-- What the change log wrote of a column as the record was made.
CREATE FUNCTION "logged_value"(p_tenant uuid, p_table text, p_record uuid, p_column text) RETURNS text
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT e.new_value
	  FROM public.audit_entries e
	 WHERE e.tenant_id = p_tenant AND e.table_name = p_table AND e.record_id = p_record
	   AND e.operation = 'insert' AND e.field = p_column
	 ORDER BY e.sequence
	 LIMIT 1
$$;--> statement-breakpoint
-- Whether the person of the transaction sees the record of a conflict: the
-- row in their areas and limits; for a record that was never made, what the
-- device wanted to hang it on; or for a row that is not there for them, the
-- area and property the change log wrote as it was made, asked as the
-- policies of the areas and limits ask them. A version of a document has no
-- area of its own and follows its document. Anything else of the sync is held
-- as before.
CREATE FUNCTION "record_held_by_the_person"(p_tenant uuid, p_entity text, p_record uuid, p_values jsonb) RETURNS boolean
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	there boolean;
	area text;
	property text;
	document text;
	uuid_shape constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
	IF p_entity NOT IN ('activities', 'defects', 'activity_duties', 'work_orders', 'attachments', 'activity_answers',
	                    'activity_signatures', 'work_order_decisions', 'work_order_participants', 'work_order_notes',
	                    'work_order_materials', 'service_reports', 'briefings', 'work_permits', 'attachment_versions',
	                    'tasks', 'meter_readings') THEN
		RETURN true;
	END IF;

	-- Only the application is narrowed by the policies; the owner of the
	-- tables and an administrator see every row.
	IF current_user <> 'opengewerk_app' THEN
		RETURN true;
	END IF;

	EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE tenant_id = $1 AND id = $2)', p_entity)
	   INTO there USING p_tenant, p_record;

	IF there THEN
		RETURN true;
	END IF;

	-- A record that was never made is held where the person sees what the
	-- device wanted to hang it on.
	IF NOT public.logged_as_made(p_tenant, p_entity, p_record) THEN
		RETURN EXISTS (SELECT 1 FROM public.activities a
		                WHERE a.tenant_id = p_tenant AND a.id = public.named_record(p_values, 'activityId'))
		    OR EXISTS (SELECT 1 FROM public.work_orders w
		                WHERE w.tenant_id = p_tenant AND w.id = public.named_record(p_values, 'workOrderId'))
		    OR EXISTS (SELECT 1 FROM public.defects d
		                WHERE d.tenant_id = p_tenant AND d.id = public.named_record(p_values, 'defectId'))
		    OR EXISTS (SELECT 1 FROM public.attachments t
		                WHERE t.tenant_id = p_tenant AND t.id = public.named_record(p_values, 'attachmentId'));
	END IF;

	IF p_entity = 'attachment_versions' THEN
		document := public.logged_value(p_tenant, p_entity, p_record, 'attachment_id');

		RETURN document ~* uuid_shape
		   AND EXISTS (SELECT 1 FROM public.attachments t WHERE t.tenant_id = p_tenant AND t.id = document::uuid);
	END IF;

	area := public.logged_value(p_tenant, p_entity, p_record, 'area_id');
	property := public.logged_value(p_tenant, p_entity, p_record, 'property_id');

	RETURN area ~* uuid_shape AND property ~* uuid_shape
	   AND (public.session_sees_all_areas() OR area::uuid = ANY (public.session_areas()))
	   AND (public.session_limit_properties() IS NULL OR property::uuid = ANY (public.session_limit_properties()));
END;
$$;--> statement-breakpoint
-- Whether what a conflict names as the record it hangs on was emptied, in the
-- sight of the person of the transaction.
CREATE FUNCTION "named_parent_emptied"(p_tenant uuid, p_entity text, p_values jsonb) RETURNS boolean
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT EXISTS (SELECT 1 FROM public.activities a
	                WHERE a.tenant_id = p_tenant AND a.emptied_at IS NOT NULL
	                  AND p_entity NOT IN ('activities', 'defects', 'tasks', 'meter_readings', 'attachment_versions')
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
CREATE FUNCTION "record_emptied_after_retention"(p_tenant uuid, p_entity text, p_record uuid, p_values jsonb) RETURNS boolean
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	areas text := current_setting('app.all_areas', true);
	person text := current_setting('app.user_id', true);
	activity uuid;
	defect uuid;
	attachment uuid;
	there boolean;
	emptied boolean := false;
BEGIN
	-- In every area and without the limits of the person, which hang on them.
	PERFORM set_config('app.all_areas', 'on', true);
	PERFORM set_config('app.user_id', '', true);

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
	ELSIF p_entity IN ('activity_answers', 'activity_signatures', 'work_order_decisions', 'work_order_participants',
	                   'work_order_notes', 'work_order_materials', 'service_reports', 'briefings', 'work_permits',
	                   'attachment_versions', 'tasks') THEN
		-- One of these goes on one way only: with the emptying of its activity
		-- (#409), with the purge of its document (0099), or with the run (0101).
		EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE tenant_id = $1 AND id = $2)', p_entity)
		   INTO there USING p_tenant, p_record;

		-- A record that was never made is asked by what it names, below.
		IF NOT there AND public.logged_as_made(p_tenant, p_entity, p_record) THEN
			emptied := true;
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
		-- A record that was never made, by what the device wanted to hang it
		-- on; a conflict about one is held only where the person sees that.
		OR public.named_parent_emptied(p_tenant, p_entity, p_values);

	PERFORM set_config('app.user_id', coalesce(person, ''), true);
	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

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
-- A conflict that comes about such a record keeps nothing of it.
CREATE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	emptied boolean;
BEGIN
	PERFORM public.hold_writes_of_the_tenant(new.tenant_id);

	IF public.record_held_by_the_person(new.tenant_id, new.entity, new.record_id, new.wanted) THEN
		new.kept_marks := ARRAY['held'];
		emptied := public.record_emptied_after_retention(new.tenant_id, new.entity, new.record_id, new.wanted);
	ELSE
		new.kept_marks := ARRAY['out_of_sight'];
		emptied := public.named_parent_emptied(new.tenant_id, new.entity, new.wanted);
	END IF;

	IF emptied THEN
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
-- An emptying confirmed empties the conflicts of what it emptied, after the
-- emptying itself (the triggers of the rows fire before the one of the
-- statement), once for all the confirmations of one statement.
CREATE FUNCTION "emptying_empties_conflicts"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	UPDATE public.sync_conflicts c
	   SET fields = '{}', wanted = '{}'::jsonb, seen = '{}'::jsonb, found = '{}'::jsonb, updated_at = now()
	 WHERE c.tenant_id IN (SELECT DISTINCT n.tenant_id FROM confirmed n)
	   AND NOT ('out_of_sight' = ANY (coalesce(c.kept_marks, '{}')))
	   AND (c.fields <> '{}' OR c.wanted <> '{}'::jsonb OR c.seen <> '{}'::jsonb OR c.found <> '{}'::jsonb)
	   AND public.record_emptied_after_retention(c.tenant_id, c.entity, c.record_id, c.wanted);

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
-- A task the run removes, and a reading or material whose person the run
-- forgets, empty their conflicts as the row goes or changes. A document is
-- purged only by an emptying, whose statement empties its conflicts above.
CREATE FUNCTION "conflicts_emptied_with_their_record"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	PERFORM public.hold_writes_of_the_tenant(old.tenant_id);

	UPDATE public.sync_conflicts c
	   SET fields = '{}', wanted = '{}'::jsonb, seen = '{}'::jsonb, found = '{}'::jsonb, updated_at = now()
	 WHERE c.tenant_id = old.tenant_id AND c.entity = tg_table_name AND c.record_id = old.id
	   AND NOT ('out_of_sight' = ANY (coalesce(c.kept_marks, '{}')));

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
-- The conflicts of the emptyings before this version. An installation
-- migrates as the owner of the tables, under FORCE, where the update would
-- meet no row and take every row it reads for one that is gone: the tables it
-- reads and writes go without FORCE for it and get it back right after. The change log the owner reads through its policy for
-- the trigger.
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
UPDATE "sync_conflicts" c
   SET "fields" = '{}', "wanted" = '{}'::jsonb, "seen" = '{}'::jsonb, "found" = '{}'::jsonb, "kept_marks" = NULL, "updated_at" = now()
 WHERE (c."fields" <> '{}' OR c."wanted" <> '{}'::jsonb OR c."seen" <> '{}'::jsonb OR c."found" <> '{}'::jsonb)
   AND public.record_emptied_after_retention(c."tenant_id", c."entity", c."record_id", c."wanted");--> statement-breakpoint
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
