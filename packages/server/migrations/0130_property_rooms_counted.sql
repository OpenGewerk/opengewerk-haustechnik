-- How many rooms of a property lie in areas the caller does not see (#705),
-- as a count and nothing else: a key that locks every room locks those as
-- well, and the plan says how many, without naming one. It runs as whoever
-- calls it, so the line between the tenants holds; only the areas are opened,
-- for this one count, and closed again before it returns. The areas of the
-- caller are read before they open and the rooms are counted in one statement,
-- so that the count stands on one snapshot (#707): a room removed meanwhile
-- cannot make a room out of sight look seen.
CREATE FUNCTION "property_rooms_out_of_sight"("property" uuid) RETURNS integer
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	areas text := current_setting('app.all_areas', true);
	everywhere boolean := public.session_sees_all_areas();
	mine uuid[] := coalesce(public.session_areas()::uuid[], '{}');
	hidden integer;
BEGIN
	-- Whoever sees every area has no room out of sight.
	IF everywhere THEN
		RETURN 0;
	END IF;

	-- Only for a property the caller sees: one out of sight has no count.
	IF NOT EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property AND p.deleted_at IS NULL) THEN
		RETURN 0;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	SELECT count(*)::integer INTO hidden
	  FROM public.rooms r
	 WHERE r.property_id = property AND r.deleted_at IS NULL AND NOT (r.area_id = ANY (mine));

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN hidden;
END;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "property_rooms_out_of_sight"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "property_rooms_out_of_sight"(uuid) TO "opengewerk_app";
