CREATE TABLE "key_copies" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"lost_at" timestamp with time zone,
	"lost_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "key_copies_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "key_copies_area_key" UNIQUE("tenant_id","id","area_id"),
	CONSTRAINT "key_copies_place" UNIQUE("tenant_id","id","property_id"),
	CONSTRAINT "key_copies_number_once" UNIQUE("tenant_id","key_id","number"),
	CONSTRAINT "key_copies_number_shaped" CHECK ("key_copies"."number" between 1 and 999),
	CONSTRAINT "key_copies_lost_with_a_reason" CHECK (("key_copies"."lost_at" is null) = ("key_copies"."lost_reason" is null) and ("key_copies"."lost_reason" is null or char_length(btrim("key_copies"."lost_reason")) between 1 and 500))
);
--> statement-breakpoint
ALTER TABLE "key_copies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "key_copy_labels" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"copy_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"code" text NOT NULL,
	"blocked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "key_copy_labels_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "key_copy_labels_code_shaped" CHECK ("key_copy_labels"."code" ~ '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{16}$')
);
--> statement-breakpoint
ALTER TABLE "key_copy_labels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "key_rooms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "key_rooms_tenant_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "key_rooms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"locking_system_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"locks_every_room" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "keys_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "keys_area_key" UNIQUE("tenant_id","id","area_id"),
	CONSTRAINT "keys_place" UNIQUE("tenant_id","id","property_id"),
	CONSTRAINT "keys_number_shaped" CHECK (char_length(btrim("keys"."number")) between 1 and 20 and position('/' in "keys"."number") = 0),
	CONSTRAINT "keys_name_shaped" CHECK (char_length(btrim("keys"."name")) between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "locking_systems" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "locking_systems_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "locking_systems_area_key" UNIQUE("tenant_id","id","area_id"),
	CONSTRAINT "locking_systems_place" UNIQUE("tenant_id","id","property_id"),
	CONSTRAINT "locking_systems_name_shaped" CHECK (char_length(btrim("locking_systems"."name")) between 1 and 120),
	CONSTRAINT "locking_systems_description_bounded" CHECK ("locking_systems"."description" is null or char_length("locking_systems"."description") <= 200)
);
--> statement-breakpoint
ALTER TABLE "locking_systems" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copies" ADD CONSTRAINT "key_copies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_copies" ADD CONSTRAINT "key_copies_follow_their_key" FOREIGN KEY ("tenant_id","key_id","area_id") REFERENCES "public"."keys"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_copies" ADD CONSTRAINT "key_copies_at_the_property_of_their_key" FOREIGN KEY ("tenant_id","key_id","property_id") REFERENCES "public"."keys"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_copy_labels" ADD CONSTRAINT "key_copy_labels_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_copy_labels" ADD CONSTRAINT "key_copy_labels_follow_their_copy" FOREIGN KEY ("tenant_id","copy_id","area_id") REFERENCES "public"."key_copies"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_copy_labels" ADD CONSTRAINT "key_copy_labels_at_the_property_of_their_copy" FOREIGN KEY ("tenant_id","copy_id","property_id") REFERENCES "public"."key_copies"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_rooms" ADD CONSTRAINT "key_rooms_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_rooms" ADD CONSTRAINT "key_rooms_follow_their_key" FOREIGN KEY ("tenant_id","key_id","area_id") REFERENCES "public"."keys"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_rooms" ADD CONSTRAINT "key_rooms_at_the_property_of_their_key" FOREIGN KEY ("tenant_id","key_id","property_id") REFERENCES "public"."keys"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_rooms" ADD CONSTRAINT "key_rooms_at_a_room_of_their_property" FOREIGN KEY ("tenant_id","room_id","property_id") REFERENCES "public"."rooms"("tenant_id","id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keys" ADD CONSTRAINT "keys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keys" ADD CONSTRAINT "keys_follow_their_system" FOREIGN KEY ("tenant_id","locking_system_id","area_id") REFERENCES "public"."locking_systems"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "keys" ADD CONSTRAINT "keys_at_the_property_of_their_system" FOREIGN KEY ("tenant_id","locking_system_id","property_id") REFERENCES "public"."locking_systems"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "locking_systems" ADD CONSTRAINT "locking_systems_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "locking_systems" ADD CONSTRAINT "locking_systems_follow_their_property" FOREIGN KEY ("tenant_id","property_id","area_id") REFERENCES "public"."properties"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "key_copy_labels_code_once" ON "key_copy_labels" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "key_copy_labels_one_valid_per_copy" ON "key_copy_labels" USING btree ("tenant_id","copy_id") WHERE "key_copy_labels"."blocked_at" is null and "key_copy_labels"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "key_rooms_once" ON "key_rooms" USING btree ("tenant_id","key_id","room_id") WHERE "key_rooms"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "key_rooms_room_idx" ON "key_rooms" USING btree ("tenant_id","room_id");--> statement-breakpoint
CREATE UNIQUE INDEX "keys_number_once" ON "keys" USING btree ("tenant_id","locking_system_id",lower(btrim("number"))) WHERE "keys"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "locking_systems_property_idx" ON "locking_systems" USING btree ("tenant_id","property_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "key_copies" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("key_copies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("key_copies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "key_copies" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "key_copies" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "key_copies"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "key_copies"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "key_copy_labels" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("key_copy_labels"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("key_copy_labels"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "key_copy_labels" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "key_copy_labels" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "key_copy_labels"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "key_copy_labels"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "key_rooms" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("key_rooms"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("key_rooms"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "key_rooms" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "key_rooms" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "key_rooms"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "key_rooms"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "keys" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("keys"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("keys"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "keys" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "keys" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "keys"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "keys"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "locking_systems" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("locking_systems"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("locking_systems"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "locking_systems" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "locking_systems" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "locking_systems"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "locking_systems"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint

-- The locking systems of the properties (#655): their keys, the rooms each
-- locks, their copies and the labels of the copies. Kept in the office; rows
-- are marked, never deleted.
ALTER TABLE "locking_systems" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "keys" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_rooms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copy_labels" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "locking_systems" TO "opengewerk_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "keys" TO "opengewerk_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "key_rooms" TO "opengewerk_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "key_copies" TO "opengewerk_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "key_copy_labels" TO "opengewerk_app";--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "locking_systems"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "keys"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "key_rooms"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "key_copies"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "key_copy_labels"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint

-- What hangs below a marked property, locking system, key, copy or room is
-- marked with it, at the same moment and in every area, and the setting is
-- back as it was afterwards (#701).
CREATE FUNCTION "mark_keys_below"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	areas text := current_setting('app.all_areas', true);
BEGIN
	IF old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN NULL;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	IF tg_table_name = 'properties' THEN
		UPDATE public.locking_systems SET deleted_at = new.deleted_at, updated_at = now()
		 WHERE tenant_id = new.tenant_id AND property_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'locking_systems' THEN
		UPDATE public.keys SET deleted_at = new.deleted_at, updated_at = now()
		 WHERE tenant_id = new.tenant_id AND locking_system_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'keys' THEN
		UPDATE public.key_rooms SET deleted_at = new.deleted_at, updated_at = now()
		 WHERE tenant_id = new.tenant_id AND key_id = new.id AND deleted_at IS NULL;
		UPDATE public.key_copies SET deleted_at = new.deleted_at, updated_at = now()
		 WHERE tenant_id = new.tenant_id AND key_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'key_copies' THEN
		UPDATE public.key_copy_labels SET deleted_at = new.deleted_at, updated_at = now()
		 WHERE tenant_id = new.tenant_id AND copy_id = new.id AND deleted_at IS NULL;
	ELSIF tg_table_name = 'rooms' THEN
		UPDATE public.key_rooms SET deleted_at = new.deleted_at, updated_at = now()
		 WHERE tenant_id = new.tenant_id AND room_id = new.id AND deleted_at IS NULL;
	END IF;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);

	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "keys_follow_deletion" AFTER UPDATE OF "deleted_at" ON "properties"
	FOR EACH ROW EXECUTE FUNCTION "mark_keys_below"();--> statement-breakpoint
CREATE TRIGGER "keys_follow_deletion" AFTER UPDATE OF "deleted_at" ON "locking_systems"
	FOR EACH ROW EXECUTE FUNCTION "mark_keys_below"();--> statement-breakpoint
CREATE TRIGGER "keys_follow_deletion" AFTER UPDATE OF "deleted_at" ON "keys"
	FOR EACH ROW EXECUTE FUNCTION "mark_keys_below"();--> statement-breakpoint
CREATE TRIGGER "keys_follow_deletion" AFTER UPDATE OF "deleted_at" ON "key_copies"
	FOR EACH ROW EXECUTE FUNCTION "mark_keys_below"();--> statement-breakpoint
CREATE TRIGGER "keys_follow_deletion" AFTER UPDATE OF "deleted_at" ON "rooms"
	FOR EACH ROW EXECUTE FUNCTION "mark_keys_below"();--> statement-breakpoint

-- The rights to the locking systems (#655) for the shipped roles of the
-- operators that are there: reading and keeping them from the Objektleitung on
-- (decided on 11.12.2026). Both are new in the catalogue, so no row can have
-- lost them.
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
			('management', ARRAY['key.read', 'key.write']::text[]),
			('technical_management', ARRAY['key.read', 'key.write']::text[]),
			('site_management', ARRAY['key.read', 'key.write']::text[])
	  ) AS "version" ("key", "rights") ON "version"."key" = "held"."key"
	 CROSS JOIN LATERAL unnest("version"."rights") WITH ORDINALITY AS "shipped" ("right", "position")
	 WHERE "shipped"."right" <> ALL ("held"."rights")
	 GROUP BY "held"."id"
  ) AS "missing"
 WHERE "missing"."id" = "role"."id";--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;
