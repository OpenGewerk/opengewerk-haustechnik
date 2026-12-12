ALTER TYPE "public"."secret_purpose" ADD VALUE 'place_access';--> statement-breakpoint
CREATE TABLE "place_access_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"access_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"device_id" text NOT NULL,
	"value_set_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "place_access_deliveries_once" UNIQUE("tenant_id","access_id","user_id","device_id","value_set_at")
);
--> statement-breakpoint
ALTER TABLE "place_access_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "place_access_reveals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"access_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"revealed_at" timestamp with time zone NOT NULL,
	"value_set_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"device_id" text,
	"deleted_at" timestamp with time zone,
	"change_sequence" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "place_access_reveals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "place_accesses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"area_from_property_id" uuid,
	"room_id" uuid,
	"designation" text NOT NULL,
	"hint" text,
	"value_set_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"device_id" text,
	"deleted_at" timestamp with time zone,
	"change_sequence" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "place_accesses_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "place_accesses_area_key" UNIQUE("tenant_id","id","area_id"),
	CONSTRAINT "place_accesses_place" UNIQUE("tenant_id","id","property_id"),
	CONSTRAINT "place_accesses_area_from_the_property" CHECK ("place_accesses"."area_from_property_id" is not distinct from (case when num_nonnulls("place_accesses"."room_id") = 0 then "place_accesses"."property_id" end)),
	CONSTRAINT "place_accesses_designation_shaped" CHECK (char_length(btrim("place_accesses"."designation")) between 1 and 60),
	CONSTRAINT "place_accesses_hint_bounded" CHECK ("place_accesses"."hint" is null or char_length("place_accesses"."hint") <= 300)
);
--> statement-breakpoint
ALTER TABLE "place_accesses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retention_removals" DROP CONSTRAINT "retention_removals_kind_known";--> statement-breakpoint
ALTER TABLE "record_retention_settings" ADD COLUMN "access_reveal_years" integer;--> statement-breakpoint
ALTER TABLE "place_access_deliveries" ADD CONSTRAINT "place_access_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_access_deliveries" ADD CONSTRAINT "place_access_deliveries_follow_their_access" FOREIGN KEY ("tenant_id","access_id","area_id") REFERENCES "public"."place_accesses"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "place_access_deliveries" ADD CONSTRAINT "place_access_deliveries_at_their_property" FOREIGN KEY ("tenant_id","access_id","property_id") REFERENCES "public"."place_accesses"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "place_access_deliveries" ADD CONSTRAINT "place_access_deliveries_person_works_here" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_access_reveals" ADD CONSTRAINT "place_access_reveals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_access_reveals" ADD CONSTRAINT "place_access_reveals_follow_their_access" FOREIGN KEY ("tenant_id","access_id","area_id") REFERENCES "public"."place_accesses"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "place_access_reveals" ADD CONSTRAINT "place_access_reveals_at_their_property" FOREIGN KEY ("tenant_id","access_id","property_id") REFERENCES "public"."place_accesses"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "place_access_reveals" ADD CONSTRAINT "place_access_reveals_person_works_here" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_accesses" ADD CONSTRAINT "place_accesses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_accesses" ADD CONSTRAINT "place_accesses_follow_their_room" FOREIGN KEY ("tenant_id","room_id","area_id") REFERENCES "public"."rooms"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "place_accesses" ADD CONSTRAINT "place_accesses_follow_their_property" FOREIGN KEY ("tenant_id","area_from_property_id","area_id") REFERENCES "public"."properties"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "place_accesses" ADD CONSTRAINT "place_accesses_at_a_room_of_their_property" FOREIGN KEY ("tenant_id","room_id","property_id") REFERENCES "public"."rooms"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "place_accesses" ADD CONSTRAINT "place_accesses_of_a_property" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "place_access_deliveries_person_idx" ON "place_access_deliveries" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE INDEX "place_access_reveals_access_idx" ON "place_access_reveals" USING btree ("tenant_id","access_id");--> statement-breakpoint
CREATE INDEX "place_access_reveals_person_idx" ON "place_access_reveals" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE INDEX "place_access_reveals_revealed_idx" ON "place_access_reveals" USING btree ("tenant_id","revealed_at");--> statement-breakpoint
CREATE INDEX "place_accesses_property_idx" ON "place_accesses" USING btree ("tenant_id","property_id");--> statement-breakpoint
CREATE INDEX "place_accesses_room_idx" ON "place_accesses" USING btree ("tenant_id","room_id");--> statement-breakpoint
ALTER TABLE "record_retention_settings" ADD CONSTRAINT "record_retention_settings_access_reveal_years_shaped" CHECK ("record_retention_settings"."access_reveal_years" is null or "record_retention_settings"."access_reveal_years" between 1 and 50);--> statement-breakpoint
ALTER TABLE "retention_removals" ADD CONSTRAINT "retention_removals_kind_known" CHECK ("kind" in ('activity', 'defect', 'task', 'reading_person', 'booking_person', 'access_reveal'));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "place_access_deliveries" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("place_access_deliveries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("place_access_deliveries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "place_access_deliveries" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "place_access_deliveries" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "place_access_deliveries"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "place_access_deliveries"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "place_access_reveals" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("place_access_reveals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("place_access_reveals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "place_access_reveals" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "place_access_reveals" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "place_access_reveals"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "place_access_reveals"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "place_accesses" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("place_accesses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("place_accesses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "place_accesses" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "place_accesses" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "place_accesses"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "place_accesses"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint

-- The ways into a property or a room (#654). The value of each is sealed in
-- the secrets under the purpose `place_access`; here stand what it opens, a
-- hint, and when the value was last set.
ALTER TABLE "place_accesses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "place_access_reveals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "place_access_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "place_accesses" TO "opengewerk_app";--> statement-breakpoint
-- A showing is written and never changed; it goes a year later, with the
-- pass of the deadlines, which `place_access_reveal_kept` alone lets through.
GRANT SELECT, INSERT, DELETE ON "place_access_reveals" TO "opengewerk_app";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "place_access_deliveries" TO "opengewerk_app";--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "place_accesses"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
-- A showing and a delivery are logged as they are written. That the pass of
-- the deadlines removes them a year later the log does not copy, as for a
-- task (0101): what goes stands there as a count (`retention_removals`).
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE ON "place_access_reveals"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE ON "place_access_deliveries"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "stamp_sync_columns" BEFORE INSERT OR UPDATE ON "place_accesses"
	FOR EACH ROW EXECUTE FUNCTION "stamp_sync_columns"();--> statement-breakpoint
CREATE TRIGGER "stamp_sync_columns" BEFORE INSERT OR UPDATE ON "place_access_reveals"
	FOR EACH ROW EXECUTE FUNCTION "stamp_sync_columns"();--> statement-breakpoint

-- A way into the property itself names it a second time, for the key of its
-- area; one into a room takes the area of the room (ADR 0003, addendum of #306).
CREATE TRIGGER "area_from_the_property" BEFORE INSERT OR UPDATE OF "property_id", "room_id" ON "place_accesses"
	FOR EACH ROW EXECUTE FUNCTION "area_from_the_property"('room_id');--> statement-breakpoint

-- A showing and a delivery stand where their access stands, whatever wrote
-- them: the pull of the foundation names no place, and a device names none
-- it could get wrong.
CREATE FUNCTION "place_access_row_placed"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	SELECT a.property_id, a.area_id INTO new.property_id, new.area_id
	  FROM public.place_accesses a
	 WHERE a.tenant_id = new.tenant_id AND a.id = new.access_id;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "place_access_row_placed" BEFORE INSERT ON "place_access_reveals"
	FOR EACH ROW EXECUTE FUNCTION "place_access_row_placed"();--> statement-breakpoint
CREATE TRIGGER "place_access_row_placed" BEFORE INSERT ON "place_access_deliveries"
	FOR EACH ROW EXECUTE FUNCTION "place_access_row_placed"();--> statement-breakpoint

-- Who saw a code, from the request and from nothing else: a device that named
-- somebody could put its showing under another's name. Whoever owns the
-- tables, who restores a backup, writes what it names.
CREATE FUNCTION "record_place_access_revealer"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF current_user <> 'opengewerk_app' THEN
		RETURN new;
	END IF;

	-- Without a person the column stays empty, which it may not be.
	new.user_id := nullif(current_setting('app.user_id', true), '');

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "record_place_access_revealer" BEFORE INSERT ON "place_access_reveals"
	FOR EACH ROW EXECUTE FUNCTION "record_place_access_revealer"();--> statement-breakpoint

-- A showing and a delivery stay as they were written. Each goes a year after
-- it was written, by the clock of the server (the kind
-- `access_reveal`, which an operator may lengthen), with the pass of the
-- deadlines and nothing else. Whoever owns the tables, who removes a tenant,
-- is not held. What follows the place of its access, its property and its
-- area, moves with it, and the columns of the sync with that change.
CREATE FUNCTION "place_access_trace_kept"() RETURNS trigger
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

		IF public.session_is_the_deadline_run()
		   AND public.record_retention_ended('access_reveal', (old.created_at AT TIME ZONE 'Europe/Berlin')::date) THEN
			RETURN old;
		END IF;
	END IF;

	RAISE EXCEPTION 'Wer einen Code gesehen hat und welches Gerät einen bekam, bleibt, wie es geschrieben wurde. Nach einem Jahr löscht es der Fristenlauf.'
		USING ERRCODE = 'HT021';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "place_access_trace_kept" BEFORE UPDATE OR DELETE ON "place_access_reveals"
	FOR EACH ROW EXECUTE FUNCTION "place_access_trace_kept"();--> statement-breakpoint
CREATE TRIGGER "place_access_trace_kept" BEFORE UPDATE OR DELETE ON "place_access_deliveries"
	FOR EACH ROW EXECUTE FUNCTION "place_access_trace_kept"();--> statement-breakpoint

-- A way in is marked, never deleted, and its sealed value goes the moment it
-- is: nothing keeps the code of a way that is no more.
CREATE FUNCTION "place_access_forgets_its_value"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF tg_op = 'DELETE' THEN
		IF current_user <> 'opengewerk_app' THEN
			RETURN old;
		END IF;

		RAISE EXCEPTION 'Ein Zugang wird als entfernt markiert und nicht gelöscht.'
			USING ERRCODE = 'HT022';
	END IF;

	IF old.deleted_at IS NULL AND new.deleted_at IS NOT NULL THEN
		DELETE FROM public.secrets
		 WHERE tenant_id = new.tenant_id AND purpose = 'place_access' AND record_id = new.id;
		new.value_set_at := NULL;
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "place_access_forgets_its_value" BEFORE UPDATE OR DELETE ON "place_accesses"
	FOR EACH ROW EXECUTE FUNCTION "place_access_forgets_its_value"();--> statement-breakpoint

-- The ways into a marked property or room are marked with it, at the same
-- moment, and their values go with them. A room marked because its floor or
-- building was takes its ways along the same way. In every area, and back to
-- what it was afterwards: a way into a room of a building with an area of its
-- own is out of sight of somebody who holds only the area of the property,
-- and its code would outlive the property.
CREATE FUNCTION "mark_place_accesses_below"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	areas text;
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	areas := current_setting('app.all_areas', true);
	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.place_accesses SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.place_accesses SET deleted_at = new.deleted_at
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "place_accesses_follow_deletion" AFTER UPDATE OF "deleted_at" ON "properties"
	FOR EACH ROW EXECUTE FUNCTION "mark_place_accesses_below"();--> statement-breakpoint
CREATE TRIGGER "place_accesses_follow_deletion" AFTER UPDATE OF "deleted_at" ON "rooms"
	FOR EACH ROW EXECUTE FUNCTION "mark_place_accesses_below"();--> statement-breakpoint

-- The years of a kind now know the showings of a code (#654): a year, which
-- an operator may lengthen.
CREATE OR REPLACE FUNCTION "record_retention_years"(p_kind text) RETURNS integer
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT coalesce(
		(SELECT CASE p_kind
		          WHEN 'activity' THEN s.activity_years
		          WHEN 'defect' THEN s.defect_years
		          WHEN 'task' THEN s.task_years
		          WHEN 'reading_person' THEN s.reading_person_years
		          WHEN 'booking_person' THEN s.booking_person_years
		          WHEN 'access_reveal' THEN s.access_reveal_years
		        END
		   FROM public.record_retention_settings s
		  WHERE s.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid),
		CASE p_kind
		  WHEN 'activity' THEN 6
		  WHEN 'defect' THEN 5
		  WHEN 'task' THEN 1
		  WHEN 'reading_person' THEN 3
		  WHEN 'booking_person' THEN 3
		  WHEN 'access_reveal' THEN 1
		END)
$$;--> statement-breakpoint

-- The rights to the codes (#654) for the shipped roles of the operators that
-- are there: seeing and showing them for all four, keeping them from the
-- Objektleitung on (decided on 11.12.2026). Both are new in the catalogue, so
-- no row can have lost them.
ALTER TABLE "tenant_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
UPDATE "tenant_roles" AS "role"
   SET "rights" = "role"."rights" || "missing"."rights",
       "updated_at" = now()
  FROM (
	SELECT "held"."id",
	       array_agg("shipped"."right" ORDER BY "shipped"."position") AS "rights"
	  FROM "tenant_roles" AS "held"
	  JOIN (
		VALUES
			('management', ARRAY['code.reveal', 'code.write']::text[]),
			('technical_management', ARRAY['code.reveal', 'code.write']::text[]),
			('site_management', ARRAY['code.reveal', 'code.write']::text[]),
			('technician', ARRAY['code.reveal']::text[])
	  ) AS "version" ("key", "rights") ON "version"."key" = "held"."key"
	 CROSS JOIN LATERAL unnest("version"."rights") WITH ORDINALITY AS "shipped" ("right", "position")
	 WHERE "shipped"."right" <> ALL ("held"."rights")
	 GROUP BY "held"."id"
  ) AS "missing"
 WHERE "missing"."id" = "role"."id";--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;
