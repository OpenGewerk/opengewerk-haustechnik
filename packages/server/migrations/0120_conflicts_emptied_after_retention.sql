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
--   emptied after its retention. An activity or a defect that was emptied, a
--   record of an emptied activity (found by its activity as the change log
--   wrote it when the record was made, since the emptying deleted most of
--   them, or as the conflict names it), a document purged with its versions,
--   a task the run removed, a reading or material whose person was forgotten.
--   It reads in every area and without the limits of an access from outside,
--   and puts both back afterwards, as the emptying itself does.
-- - Every emptying confirmed empties the conflicts of what it emptied, its
--   documents purged with it included, once per statement. A task the run
--   removes, and a reading or material whose person is forgotten, empty their
--   conflicts as the row goes or changes.
-- - A conflict written about such a record afterwards keeps nothing either.
--   It stays, open or resolved, as one about a record the person no longer
--   sees: without fields and values, so that it can be closed.
--
-- The update empties the conflicts of the emptyings before it, as the owner
-- of the tables, under NO FORCE for the statement.
-- What the change log wrote of a column as the record was made.
CREATE FUNCTION "logged_when_made"(p_tenant uuid, p_table text, p_record uuid, p_column text) RETURNS text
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
-- The record a record hangs on, as the change log wrote it, or as the values of
-- a conflict name it where the log has none (a record that was never made).
CREATE FUNCTION "logged_or_named_parent"(p_tenant uuid, p_table text, p_record uuid, p_column text, p_values jsonb, p_field text) RETURNS uuid
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT CASE WHEN f.parent ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN f.parent::uuid END
	  FROM (SELECT coalesce(public.logged_when_made(p_tenant, p_table, p_record, p_column), p_values ->> p_field) AS parent) AS f
$$;--> statement-breakpoint
CREATE FUNCTION "made_and_logged"(p_tenant uuid, p_table text, p_record uuid) RETURNS boolean
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT EXISTS (SELECT 1 FROM public.audit_entries e
	                WHERE e.tenant_id = p_tenant AND e.table_name = p_table AND e.record_id = p_record
	                  AND e.operation = 'insert')
$$;--> statement-breakpoint
CREATE FUNCTION "record_emptied_after_retention"(p_tenant uuid, p_entity text, p_record uuid, p_values jsonb) RETURNS boolean
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	areas text := current_setting('app.all_areas', true);
	person text := current_setting('app.user_id', true);
	activity uuid;
	attachment uuid;
	emptied boolean;
BEGIN
	-- In every area and without the limits of the person, which hang on them.
	PERFORM set_config('app.all_areas', 'on', true);
	PERFORM set_config('app.user_id', '', true);

	IF p_entity = 'activities' THEN
		activity := p_record;
	ELSIF p_entity = 'work_order_decisions' THEN
		SELECT w.activity_id INTO activity
		  FROM public.work_orders w
		 WHERE w.tenant_id = p_tenant
		   AND w.id = public.logged_or_named_parent(p_tenant, p_entity, p_record, 'work_order_id', p_values, 'workOrderId');
	ELSIF p_entity IN ('activity_duties', 'activity_answers', 'activity_signatures', 'work_orders',
	                   'work_order_participants', 'work_order_notes', 'work_order_materials',
	                   'service_reports', 'briefings', 'work_permits', 'attachments') THEN
		activity := public.logged_or_named_parent(p_tenant, p_entity, p_record, 'activity_id', p_values, 'activityId');
	END IF;

	IF p_entity = 'attachments' THEN
		attachment := p_record;
	ELSIF p_entity = 'attachment_versions' THEN
		attachment := public.logged_or_named_parent(p_tenant, p_entity, p_record, 'attachment_id', p_values, 'attachmentId');
	END IF;

	emptied :=
		EXISTS (SELECT 1 FROM public.activities a
		         WHERE a.tenant_id = p_tenant AND a.id = activity AND a.emptied_at IS NOT NULL)
		OR (p_entity = 'defects'
		    AND EXISTS (SELECT 1 FROM public.defects d
		                 WHERE d.tenant_id = p_tenant AND d.id = p_record AND d.emptied_at IS NOT NULL))
		OR (p_entity = 'attachments'
		    AND EXISTS (SELECT 1 FROM public.defects d
		                 WHERE d.tenant_id = p_tenant AND d.emptied_at IS NOT NULL
		                   AND d.id = public.logged_or_named_parent(p_tenant, p_entity, p_record, 'defect_id', p_values, 'defectId')))
		-- A document purged keeps its row, marked as deleted, and loses every
		-- version; nothing else takes a version away (0099).
		OR (attachment IS NOT NULL
		    AND EXISTS (SELECT 1 FROM public.attachments t
		                 WHERE t.tenant_id = p_tenant AND t.id = attachment AND t.deleted_at IS NOT NULL
		                   AND NOT EXISTS (SELECT 1 FROM public.attachment_versions v
		                                    WHERE v.tenant_id = p_tenant AND v.attachment_id = t.id)))
		OR (p_entity = 'attachment_versions'
		    AND NOT EXISTS (SELECT 1 FROM public.attachment_versions v WHERE v.tenant_id = p_tenant AND v.id = p_record)
		    AND public.made_and_logged(p_tenant, p_entity, p_record))
		-- A task goes only with the run, a year after it was done (0101).
		OR (p_entity = 'tasks'
		    AND NOT EXISTS (SELECT 1 FROM public.tasks k WHERE k.tenant_id = p_tenant AND k.id = p_record)
		    AND public.made_and_logged(p_tenant, p_entity, p_record))
		OR (p_entity = 'meter_readings'
		    AND EXISTS (SELECT 1 FROM public.meter_readings r
		                 WHERE r.tenant_id = p_tenant AND r.id = p_record AND r.recorded_by IS NULL)
		    AND public.logged_when_made(p_tenant, p_entity, p_record, 'recorded_by') IS NOT NULL)
		OR (p_entity = 'work_order_materials'
		    AND EXISTS (SELECT 1 FROM public.work_order_materials m
		                 WHERE m.tenant_id = p_tenant AND m.id = p_record AND m.taken_by IS NULL)
		    AND public.logged_when_made(p_tenant, p_entity, p_record, 'taken_by') IS NOT NULL);

	PERFORM set_config('app.user_id', coalesce(person, ''), true);
	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN emptied;
END;
$$;--> statement-breakpoint
-- A conflict that comes about such a record keeps nothing of it.
CREATE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF public.record_emptied_after_retention(new.tenant_id, new.entity, new.record_id, new.wanted || new.seen || new.found) THEN
		new.fields := '{}';
		new.wanted := '{}'::jsonb;
		new.seen := '{}'::jsonb;
		new.found := '{}'::jsonb;
		new.kept_marks := NULL;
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
	   SET fields = '{}', wanted = '{}'::jsonb, seen = '{}'::jsonb, found = '{}'::jsonb, kept_marks = NULL, updated_at = now()
	 WHERE c.tenant_id IN (SELECT DISTINCT n.tenant_id FROM confirmed n)
	   AND (c.fields <> '{}' OR c.wanted <> '{}'::jsonb OR c.seen <> '{}'::jsonb OR c.found <> '{}'::jsonb)
	   AND public.record_emptied_after_retention(c.tenant_id, c.entity, c.record_id, c.wanted || c.seen || c.found);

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
	UPDATE public.sync_conflicts c
	   SET fields = '{}', wanted = '{}'::jsonb, seen = '{}'::jsonb, found = '{}'::jsonb, kept_marks = NULL, updated_at = now()
	 WHERE c.tenant_id = old.tenant_id AND c.entity = tg_table_name AND c.record_id = old.id;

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
-- meet no row: the tables it reads and writes go without FORCE for it and get
-- it back right after. The change log the owner reads through its policy for
-- the trigger.
ALTER TABLE "sync_conflicts" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachment_versions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meter_readings" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order_materials" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "sync_conflicts" c
   SET "fields" = '{}', "wanted" = '{}'::jsonb, "seen" = '{}'::jsonb, "found" = '{}'::jsonb, "kept_marks" = NULL, "updated_at" = now()
 WHERE (c."fields" <> '{}' OR c."wanted" <> '{}'::jsonb OR c."seen" <> '{}'::jsonb OR c."found" <> '{}'::jsonb)
   AND public.record_emptied_after_retention(c."tenant_id", c."entity", c."record_id", c."wanted" || c."seen" || c."found");--> statement-breakpoint
ALTER TABLE "work_order_materials" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meter_readings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachment_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "defects" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sync_conflicts" FORCE ROW LEVEL SECURITY;
