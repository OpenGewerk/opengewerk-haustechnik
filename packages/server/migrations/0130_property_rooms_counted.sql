-- How many rooms a property has in every area (#705), as a count and nothing
-- else: a key that locks every room locks those in areas the person does not
-- see as well, and the plan says how many, without naming one. It runs as
-- whoever calls it, so the line between the tenants holds; only the areas are
-- opened, for this one count, and closed again before it returns.
CREATE FUNCTION "property_rooms_counted"("property" uuid) RETURNS integer
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	areas text := current_setting('app.all_areas', true);
	counted integer;
BEGIN
	-- Only for a property the caller sees: one out of sight has no count.
	IF NOT EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property AND p.deleted_at IS NULL) THEN
		RETURN 0;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	SELECT count(*)::integer INTO counted
	  FROM public.rooms r
	 WHERE r.property_id = property AND r.deleted_at IS NULL;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN counted;
END;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "property_rooms_counted"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "property_rooms_counted"(uuid) TO "opengewerk_app";
