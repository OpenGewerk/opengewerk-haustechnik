-- A room, an asset or a building that moves to another place or area (#616). Neither
-- changes the properties and buildings a person sees, and a pull leaves the
-- record out from then on: a device kept it, with all that hangs on it. The
-- database writes a row for each such move into `place_moves`, which lies in
-- no area; the value of the places a device holds names how many there are
-- and the last one, so a device asks for its places from the start after a
-- move, and after nothing else.
--
-- - Written by the trigger alone, SECURITY DEFINER and behind the policies of
--   the change log (`writtenByTriggerOnly`): the move may come as a cascade of
--   the area of a building, which runs as the owner of the tables. The
--   application reads its own tenant and never writes.
-- - One row per statement and operator, not per record. A cascade runs one
--   statement per row it follows, so a building that changes its area writes
--   a row for itself and its rooms, not one per room.
-- - Every column that places a row counts: area, property, building, and the
--   floor of a room and the room of an asset. A building that moves to another
--   property changes the property of its rooms and assets; a room or an asset
--   that leaves another one behind may take that one out of the sight of an
--   auditor from outside, whose rooms and floors are those holding an asset
--   of the kinds of the access (#339).
-- - An asset whose kind changes counts as well, as `asset_kind`: it may leave
--   those limits, and only the value of an auditor names it.
-- - A property counts when its area changes: what hangs on it alone follows,
--   while a building of an area of its own may keep it in sight.
-- - A label counts when its area or property changes: one of a sheet takes the
--   area of the asset it comes to, which may be that of a building of its own.
-- - An asset placed in a room for the first time does not count: it gains a
--   place and leaves none. Taking stock on site often names the room later,
--   and every device would start again for it. A room always has a floor.
-- - One row for every operator there is, so that a device that kept a record
--   before this update lets it go as well.
-- - The condition stands in the body rather than in `UPDATE OF` or `WHEN`, so
--   that no column of the two tables is bound to the trigger.
-- - No change log of its own: the move stands in the log of the room or the
--   asset already.
CREATE TABLE "place_moves" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "place_moves_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "place_moves_kind_known" CHECK ("place_moves"."kind" in ('room', 'asset', 'asset_kind', 'building', 'label', 'property'))
);
--> statement-breakpoint
ALTER TABLE "place_moves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "place_moves" ADD CONSTRAINT "place_moves_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "place_moves_tenant_idx" ON "place_moves" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE POLICY "written_by_trigger" ON "place_moves" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "place_moves" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ("place_moves"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (false);--> statement-breakpoint
CREATE FUNCTION "place_moved"() RETURNS trigger
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF tg_argv[0] = 'asset' THEN
		INSERT INTO public.place_moves (tenant_id, kind)
		SELECT DISTINCT n.tenant_id, 'asset'
		  FROM moved_to n JOIN moved_from o ON o.id = n.id
		 WHERE o.area_id IS DISTINCT FROM n.area_id OR o.property_id IS DISTINCT FROM n.property_id
		    OR o.building_id IS DISTINCT FROM n.building_id
		    OR (o.room_id IS NOT NULL AND o.room_id IS DISTINCT FROM n.room_id);
		-- An asset leaves the sight of an auditor from outside also when its
		-- kind changes to one outside the limits of the access (#339). That
		-- counts for an auditor alone: a kind corrected while taking stock
		-- sends no other device back to the start.
		INSERT INTO public.place_moves (tenant_id, kind)
		SELECT DISTINCT n.tenant_id, 'asset_kind'
		  FROM moved_to n JOIN moved_from o ON o.id = n.id
		 WHERE o.kind IS DISTINCT FROM n.kind;
	ELSIF tg_argv[0] = 'property' THEN
		-- A property in another area takes what hangs on it alone along, a
		-- duty without an asset or a contact, while a building of an area of
		-- its own keeps it in sight.
		INSERT INTO public.place_moves (tenant_id, kind)
		SELECT DISTINCT n.tenant_id, 'property'
		  FROM moved_to n JOIN moved_from o ON o.id = n.id
		 WHERE o.area_id IS DISTINCT FROM n.area_id;
	ELSIF tg_argv[0] = 'label' THEN
		-- A label of a sheet that comes to an asset or a room in another area
		-- (#306): it hangs on one thing once and for all, but takes the area of
		-- what it comes to. One that comes to its first asset in the same area
		-- leaves nothing.
		INSERT INTO public.place_moves (tenant_id, kind)
		SELECT DISTINCT n.tenant_id, 'label'
		  FROM moved_to n JOIN moved_from o ON o.id = n.id
		 WHERE o.area_id IS DISTINCT FROM n.area_id OR o.property_id IS DISTINCT FROM n.property_id;
	ELSIF tg_argv[0] = 'building' THEN
		-- A building moved to another property or area, also one with nothing in it.
		INSERT INTO public.place_moves (tenant_id, kind)
		SELECT DISTINCT n.tenant_id, 'building'
		  FROM moved_to n JOIN moved_from o ON o.id = n.id
		 WHERE o.area_id IS DISTINCT FROM n.area_id OR o.property_id IS DISTINCT FROM n.property_id;
	ELSE
		INSERT INTO public.place_moves (tenant_id, kind)
		SELECT DISTINCT n.tenant_id, 'room'
		  FROM moved_to n JOIN moved_from o ON o.id = n.id
		 WHERE o.area_id IS DISTINCT FROM n.area_id OR o.property_id IS DISTINCT FROM n.property_id
		    OR o.building_id IS DISTINCT FROM n.building_id
		    OR o.floor_id IS DISTINCT FROM n.floor_id;
	END IF;

	RETURN NULL;
END;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "place_moved"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "place_moved" AFTER UPDATE ON "rooms"
	REFERENCING OLD TABLE AS moved_from NEW TABLE AS moved_to
	FOR EACH STATEMENT EXECUTE FUNCTION "place_moved"('room');--> statement-breakpoint
CREATE TRIGGER "place_moved" AFTER UPDATE ON "assets"
	REFERENCING OLD TABLE AS moved_from NEW TABLE AS moved_to
	FOR EACH STATEMENT EXECUTE FUNCTION "place_moved"('asset');--> statement-breakpoint
CREATE TRIGGER "place_moved" AFTER UPDATE ON "buildings"
	REFERENCING OLD TABLE AS moved_from NEW TABLE AS moved_to
	FOR EACH STATEMENT EXECUTE FUNCTION "place_moved"('building');--> statement-breakpoint
CREATE TRIGGER "place_moved" AFTER UPDATE ON "properties"
	REFERENCING OLD TABLE AS moved_from NEW TABLE AS moved_to
	FOR EACH STATEMENT EXECUTE FUNCTION "place_moved"('property');--> statement-breakpoint
CREATE TRIGGER "place_moved" AFTER UPDATE ON "labels"
	REFERENCING OLD TABLE AS moved_from NEW TABLE AS moved_to
	FOR EACH STATEMENT EXECUTE FUNCTION "place_moved"('label');--> statement-breakpoint
-- A device that kept a record before this update, under the gap of #616,
-- would never hear of it: one row for every operator, so that every device
-- that does not see all areas asks for its places from the start once.
INSERT INTO "place_moves" ("tenant_id", "kind") SELECT "id", 'room' FROM "tenants";--> statement-breakpoint
ALTER TABLE "place_moves" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON "place_moves" TO "opengewerk_app";
