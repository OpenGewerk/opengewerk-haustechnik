-- Takes back 0145. Run as the superuser, like every rollback. The values the
-- update and the trigger took from the conflicts do not come back; they were
-- values of records at what went after its retention. The marks stay,
-- and 0120 reads them as its own; what only 0145 reads in them goes, so that
-- the update takes up every conflict there is when it runs again.
CREATE OR REPLACE FUNCTION "conflict_of_emptied_record_kept_empty"() RETURNS trigger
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
CREATE OR REPLACE FUNCTION "conflicts_emptied_with_their_record"() RETURNS trigger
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
DROP FUNCTION IF EXISTS "unseen_record_marks"(uuid, text, text, uuid, uuid, boolean);--> statement-breakpoint
DROP FUNCTION IF EXISTS "document_of_contract_or_firm"(uuid, uuid);--> statement-breakpoint
DROP FUNCTION IF EXISTS "document_named_beside"(uuid, text, uuid, boolean);--> statement-breakpoint
UPDATE "sync_conflicts"
   SET "sight_marks" = array_remove(array_remove("sight_marks", 'before'), 'beside')
 WHERE "sight_marks" && ARRAY['before', 'beside'];--> statement-breakpoint
DROP INDEX IF EXISTS "sync_conflicts_out_of_sight_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "sync_conflicts_marked_parent_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "sync_conflicts_naming_document_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "sync_conflicts_named_document_idx";--> statement-breakpoint
ALTER TABLE "sync_conflicts" DROP COLUMN IF EXISTS "named_document";
