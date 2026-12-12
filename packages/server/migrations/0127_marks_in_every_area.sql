-- #700: that a device got a code goes in the database too only once the code
-- no longer holds, as the removal after the retention already asks.
CREATE OR REPLACE FUNCTION "place_access_trace_kept"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	moving text[] := CASE WHEN tg_table_name = 'place_access_reveals'
	                      THEN ARRAY['property_id', 'area_id', 'updated_at', 'version', 'updated_by', 'device_id', 'change_sequence']
	                      ELSE ARRAY['property_id', 'area_id', 'updated_at'] END;
BEGIN
	IF tg_op = 'UPDATE' AND (to_jsonb(new) - moving) = (to_jsonb(old) - moving) THEN
		RETURN new;
	END IF;

	IF tg_op = 'DELETE' THEN
		IF current_user <> 'opengewerk_app' THEN
			RETURN old;
		END IF;

		-- That a device got a code goes only once that code no longer holds:
		-- a showing without a network may still come for it.
		IF tg_table_name = 'place_access_deliveries' AND EXISTS (
		     SELECT 1 FROM public.place_accesses a
		      WHERE a.id = old.access_id AND a.deleted_at IS NULL AND a.value_set_at = old.value_set_at) THEN
			RAISE EXCEPTION 'Welches Gerät einen Code bekam, bleibt, solange dieser Code gilt.'
				USING ERRCODE = 'HT021';
		END IF;

		IF public.session_is_the_deadline_run()
		   AND public.record_retention_ended('access_reveal', (old.created_at AT TIME ZONE 'Europe/Berlin')::date) THEN
			RETURN old;
		END IF;
	END IF;

	RAISE EXCEPTION 'Wer einen Code gesehen hat und welches Gerät einen bekam, bleibt, wie es geschrieben wurde. Nach einem Jahr löscht es der Fristenlauf.'
		USING ERRCODE = 'HT021';
END;
$$;--> statement-breakpoint

-- #701: what hangs below a marked row is marked in every area, for the length
-- of the function, and the setting is back as it was afterwards, as
-- `activity_emptying_empties` (0073) and `mark_place_accesses_below` (0126)
-- do. Somebody who holds only some areas removes a property, a building or a
-- contractor; what hangs below it in an area out of their sight would stay
-- otherwise. The functions touch only the rows below the marked one, with
-- nothing from outside.
CREATE OR REPLACE FUNCTION public.mark_activities_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.activities SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
		UPDATE public.defects SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'buildings' THEN
		UPDATE public.activities SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
		UPDATE public.defects SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.activities SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
		UPDATE public.defects SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'assets' THEN
		UPDATE public.activities SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
		UPDATE public.defects SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'activities' THEN
		UPDATE public.activity_duties SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND activity_id = new.id AND deleted_at IS NULL;
		UPDATE public.work_orders SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND activity_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'duties' THEN
		UPDATE public.activity_duties SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND duty_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_assets_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'buildings' THEN
		UPDATE public.assets SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
		UPDATE public.asset_supplies SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.assets SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
		UPDATE public.asset_supplies SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'assets' THEN
		UPDATE public.assets SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND parent_asset_id = new.id AND deleted_at IS NULL;
		UPDATE public.asset_lifecycle SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
		UPDATE public.asset_supplies SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_below_a_contract()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	UPDATE public.attachments SET deleted_at = new.deleted_at
	 WHERE tenant_id = new.tenant_id AND contract_id = new.id AND deleted_at IS NULL;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_below_a_contractor()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	UPDATE public.contacts SET deleted_at = new.deleted_at
	 WHERE tenant_id = new.tenant_id AND contractor_id = new.id AND deleted_at IS NULL;
	UPDATE public.attachments SET deleted_at = new.deleted_at
	 WHERE tenant_id = new.tenant_id AND contractor_id = new.id AND deleted_at IS NULL;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_closures_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	UPDATE public.building_closures SET deleted_at = new.deleted_at
	 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_contacts_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	UPDATE public.contacts SET deleted_at = new.deleted_at
	 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_documents_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.attachments SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'buildings' THEN
		UPDATE public.attachments SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.attachments SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'assets' THEN
		UPDATE public.attachments SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'activities' THEN
		UPDATE public.attachments SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND activity_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'defects' THEN
		UPDATE public.attachments SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND defect_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_duties_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.duties SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
		UPDATE public.duty_dismissals SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'buildings' THEN
		UPDATE public.duties SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.duties SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'assets' THEN
		UPDATE public.duties SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
		UPDATE public.duty_dismissals SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_labels_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.labels SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.labels SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'assets' THEN
		UPDATE public.labels SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_places_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.buildings SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'buildings' THEN
		UPDATE public.floors SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'floors' THEN
		UPDATE public.rooms SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND floor_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_plans_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF TG_TABLE_NAME = 'buildings' THEN
		UPDATE public.round_plans SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
	ELSE
		UPDATE public.round_plans SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_structure_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'assets' THEN
		UPDATE public.distribution_boards SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
		UPDATE public.inverters SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'distribution_boards' THEN
		UPDATE public.board_sections SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND distribution_board_id = new.id AND deleted_at IS NULL;
		UPDATE public.circuits SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND distribution_board_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'board_sections' THEN
		UPDATE public.circuits SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND board_section_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'circuits' THEN
		UPDATE public.equipment SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND circuit_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'inverters' THEN
		UPDATE public.pv_strings SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND inverter_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'pv_strings' THEN
		UPDATE public.pv_modules SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND pv_string_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_tasks_below()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.tasks SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'buildings' THEN
		UPDATE public.tasks SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND building_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.tasks SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'assets' THEN
		UPDATE public.tasks SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND asset_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'activities' THEN
		UPDATE public.tasks SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND activity_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$function$;
