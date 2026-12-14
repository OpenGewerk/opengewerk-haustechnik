-- A code shown on a device without a network reaches the server with the
-- next exchange (#654). Had the person lost the area of the property by then,
-- or had the property moved to another area, the sync found the way in out of
-- sight and the trace was never written (#702). It is written now, through
-- this function, and through no other way out of sight:
--
-- `code_shown_out_of_sight(...)`: SECURITY DEFINER. It takes the person and
-- the device from the session of the transaction, never from the caller,
-- reads the way in of the operator of the transaction, removed or not, and
-- writes the trace only where a pull once handed that very device that very
-- value (`place_access_deliveries`). It answers `written`, `taken` where the
-- id of the trace is taken, or `missing` where there is no such way in or no
-- such delivery. Property and area of the trace are those of its way in.
--
-- The owner reads the ways in and their deliveries and writes the traces
-- through it, reading them as well, which the check of a taken id asks; the
-- application role sees what it saw before.
CREATE POLICY "readable_by_the_owner" ON "place_accesses" AS PERMISSIVE FOR SELECT TO current_user USING (true);--> statement-breakpoint
CREATE POLICY "readable_by_the_owner" ON "place_access_deliveries" AS PERMISSIVE FOR SELECT TO current_user USING (true);--> statement-breakpoint
CREATE POLICY "readable_by_the_owner" ON "place_access_reveals" AS PERMISSIVE FOR SELECT TO current_user USING (true);--> statement-breakpoint
CREATE POLICY "written_by_the_owner" ON "place_access_reveals" AS PERMISSIVE FOR INSERT TO current_user WITH CHECK (true);--> statement-breakpoint
CREATE FUNCTION "code_shown_out_of_sight"(
	"reveal" uuid,
	"access" uuid,
	"shown" timestamp with time zone,
	"value_set" timestamp with time zone
) RETURNS text
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	person text := nullif(current_setting('app.user_id', true), '');
	device text := nullif(current_setting('app.device_id', true), '');
	place record;
	written integer;
BEGIN
	IF tenant IS NULL OR person IS NULL OR device IS NULL OR value_set IS NULL THEN
		RETURN 'missing';
	END IF;

	SELECT a.property_id, a.area_id INTO place
	  FROM public.place_accesses a
	 WHERE a.id = access AND a.tenant_id = tenant;

	IF NOT FOUND THEN
		RETURN 'missing';
	END IF;

	IF NOT EXISTS (
		SELECT 1 FROM public.place_access_deliveries d
		 WHERE d.tenant_id = tenant
		   AND d.access_id = access
		   AND d.user_id = person
		   AND d.device_id = device
		   AND d.value_set_at = value_set
	) THEN
		RETURN 'missing';
	END IF;

	INSERT INTO public.place_access_reveals
		(id, tenant_id, access_id, property_id, area_id, user_id, revealed_at, value_set_at)
	VALUES (reveal, tenant, access, place.property_id, place.area_id, person, shown, value_set)
	ON CONFLICT (id) DO NOTHING;

	GET DIAGNOSTICS written = ROW_COUNT;

	RETURN CASE WHEN written = 1 THEN 'written' ELSE 'taken' END;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "code_shown_out_of_sight"(uuid, uuid, timestamp with time zone, timestamp with time zone) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "code_shown_out_of_sight"(uuid, uuid, timestamp with time zone, timestamp with time zone) TO "opengewerk_app";
