CREATE TABLE "key_issues" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"copy_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"recipient_kind" text NOT NULL,
	"recipient_user_id" text,
	"contractor_id" uuid,
	"person_name" text NOT NULL,
	"due_on" date,
	"path" text NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	"device_info" text,
	"issued_by" text NOT NULL,
	"state" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"device_id" text,
	"deleted_at" timestamp with time zone,
	"change_sequence" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "key_issues_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "key_issues_area_key" UNIQUE("tenant_id","id","area_id"),
	CONSTRAINT "key_issues_place" UNIQUE("tenant_id","id","property_id"),
	CONSTRAINT "key_issues_recipient_kind_shaped" CHECK ("key_issues"."recipient_kind" in ('staff', 'contractor')),
	CONSTRAINT "key_issues_recipient_named" CHECK (("key_issues"."recipient_kind" = 'staff' and "key_issues"."recipient_user_id" is not null and "key_issues"."contractor_id" is null)
        or ("key_issues"."recipient_kind" = 'contractor' and "key_issues"."contractor_id" is not null and "key_issues"."recipient_user_id" is null)),
	CONSTRAINT "key_issues_person_name_shaped" CHECK ("key_issues"."person_name" = btrim("key_issues"."person_name") and char_length("key_issues"."person_name") between 1 and 200),
	CONSTRAINT "key_issues_path_shaped" CHECK ("key_issues"."path" ~ '^(M[0-9]{1,4},[0-9]{1,4}(L[0-9]{1,4},[0-9]{1,4})*)+$'
    and char_length("key_issues"."path") <= 40000),
	CONSTRAINT "key_issues_device_info_shaped" CHECK ("key_issues"."device_info" is null or ("key_issues"."device_info" = btrim("key_issues"."device_info") and char_length("key_issues"."device_info") between 1 and 500))
);
--> statement-breakpoint
ALTER TABLE "key_issues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "key_returns" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"copy_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ended_on" date NOT NULL,
	"path" text,
	"lost_reason" text,
	"recorded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"device_id" text,
	"deleted_at" timestamp with time zone,
	"change_sequence" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "key_returns_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "key_returns_kind_shaped" CHECK ("key_returns"."kind" in ('returned', 'lost')),
	CONSTRAINT "key_returns_signed_or_explained" CHECK (("key_returns"."kind" = 'returned' and "key_returns"."path" is not null and "key_returns"."lost_reason" is null)
        or ("key_returns"."kind" = 'lost' and "key_returns"."path" is null and "key_returns"."lost_reason" is not null)),
	CONSTRAINT "key_returns_path_shaped" CHECK ("key_returns"."path" is null or ("key_returns"."path" ~ '^(M[0-9]{1,4},[0-9]{1,4}(L[0-9]{1,4},[0-9]{1,4})*)+$'
    and char_length("key_returns"."path") <= 40000)),
	CONSTRAINT "key_returns_reason_shaped" CHECK ("key_returns"."lost_reason" is null or ("key_returns"."lost_reason" = btrim("key_returns"."lost_reason") and char_length("key_returns"."lost_reason") between 1 and 500))
);
--> statement-breakpoint
ALTER TABLE "key_returns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copies" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "key_copies" ADD COLUMN "updated_by" text;--> statement-breakpoint
ALTER TABLE "key_copies" ADD COLUMN "device_id" text;--> statement-breakpoint
ALTER TABLE "key_copies" ADD COLUMN "change_sequence" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "key_copy_labels" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "key_copy_labels" ADD COLUMN "updated_by" text;--> statement-breakpoint
ALTER TABLE "key_copy_labels" ADD COLUMN "device_id" text;--> statement-breakpoint
ALTER TABLE "key_copy_labels" ADD COLUMN "change_sequence" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "keys" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "keys" ADD COLUMN "updated_by" text;--> statement-breakpoint
ALTER TABLE "keys" ADD COLUMN "device_id" text;--> statement-breakpoint
ALTER TABLE "keys" ADD COLUMN "change_sequence" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Keys, copies and labels made before they travel get their place in the
-- stream of their operator, or a device would never read them: it asks for
-- what came after a number, and 0 comes after none. As owner under FORCE the
-- update would meet no row, so the tables open for it and close again.
ALTER TABLE "keys" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copies" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copy_labels" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "keys" SET "change_sequence" = public.next_sync_sequence("tenant_id");--> statement-breakpoint
UPDATE "key_copies" SET "change_sequence" = public.next_sync_sequence("tenant_id");--> statement-breakpoint
UPDATE "key_copy_labels" SET "change_sequence" = public.next_sync_sequence("tenant_id");--> statement-breakpoint
ALTER TABLE "keys" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_copy_labels" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_follow_their_copy" FOREIGN KEY ("tenant_id","copy_id","area_id") REFERENCES "public"."key_copies"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_at_the_property_of_their_copy" FOREIGN KEY ("tenant_id","copy_id","property_id") REFERENCES "public"."key_copies"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_to_a_contractor_here" FOREIGN KEY ("tenant_id","contractor_id") REFERENCES "public"."contractors"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_to_somebody_here" FOREIGN KEY ("tenant_id","recipient_user_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_by_somebody_here" FOREIGN KEY ("tenant_id","issued_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_returns" ADD CONSTRAINT "key_returns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_returns" ADD CONSTRAINT "key_returns_follow_their_issue" FOREIGN KEY ("tenant_id","issue_id","area_id") REFERENCES "public"."key_issues"("tenant_id","id","area_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_returns" ADD CONSTRAINT "key_returns_at_the_property_of_their_issue" FOREIGN KEY ("tenant_id","issue_id","property_id") REFERENCES "public"."key_issues"("tenant_id","id","property_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "key_returns" ADD CONSTRAINT "key_returns_by_somebody_here" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "key_issues_copy_idx" ON "key_issues" USING btree ("tenant_id","copy_id");--> statement-breakpoint
CREATE INDEX "key_issues_recipient_idx" ON "key_issues" USING btree ("tenant_id","recipient_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "key_returns_once" ON "key_returns" USING btree ("tenant_id","issue_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "key_issues" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("key_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("key_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "key_issues" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "key_issues" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "key_issues"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "key_issues"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "key_returns" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("key_returns"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("key_returns"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "key_returns" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "key_returns" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "key_returns"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL)) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "key_returns"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL));
-- The keys, their copies and labels go to the devices of whoever hands out
-- copies (#656), and so do the handings out and their ends.
ALTER TABLE "key_issues" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_returns" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A handing out and its end are written once; they go, receipt and all, when
-- the Leitung confirms the proposal three years after the end of the year the
-- copy came back or was lost, which `key_issue_kept` alone lets through.
GRANT SELECT, INSERT, UPDATE, DELETE ON "key_issues" TO "opengewerk_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "key_returns" TO "opengewerk_app";--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "key_issues"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "key_returns"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE TRIGGER "stamp_sync_columns" BEFORE INSERT OR UPDATE ON "keys"
	FOR EACH ROW EXECUTE FUNCTION "stamp_sync_columns"();--> statement-breakpoint
CREATE TRIGGER "stamp_sync_columns" BEFORE INSERT OR UPDATE ON "key_copies"
	FOR EACH ROW EXECUTE FUNCTION "stamp_sync_columns"();--> statement-breakpoint
CREATE TRIGGER "stamp_sync_columns" BEFORE INSERT OR UPDATE ON "key_copy_labels"
	FOR EACH ROW EXECUTE FUNCTION "stamp_sync_columns"();--> statement-breakpoint
CREATE TRIGGER "stamp_sync_columns" BEFORE INSERT OR UPDATE ON "key_issues"
	FOR EACH ROW EXECUTE FUNCTION "stamp_sync_columns"();--> statement-breakpoint
CREATE TRIGGER "stamp_sync_columns" BEFORE INSERT OR UPDATE ON "key_returns"
	FOR EACH ROW EXECUTE FUNCTION "stamp_sync_columns"();--> statement-breakpoint

-- A handing out stands where its copy stands and names the key of it,
-- whatever wrote it, and who handed it out is the person of the request:
-- a device names neither. The copy is held until the row is written, and it
-- goes out only when it is there, not lost and not out already. Whoever owns
-- the tables, who restores a backup, writes what it names.
CREATE FUNCTION "key_issue_placed"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	copy record;
BEGIN
	IF current_user <> 'opengewerk_app' THEN
		RETURN new;
	END IF;

	SELECT c.key_id, c.property_id, c.area_id, c.lost_at, c.deleted_at, c.created_at INTO copy
	  FROM public.key_copies c
	 WHERE c.tenant_id = new.tenant_id AND c.id = new.copy_id
	   FOR UPDATE;

	-- A copy out of reach is left to the line between the tenants and the
	-- areas, which refuses the row as it would any other.
	IF NOT FOUND THEN
		RETURN new;
	END IF;

	IF copy.deleted_at IS NOT NULL THEN
		RAISE EXCEPTION 'Dieses Exemplar gibt es nicht oder nicht mehr.'
			USING ERRCODE = 'HT023';
	END IF;

	IF copy.lost_at IS NOT NULL THEN
		RAISE EXCEPTION 'Ein verlorenes Exemplar wird nicht mehr ausgegeben.'
			USING ERRCODE = 'HT023';
	END IF;

	-- Signed neither ahead of the server, which would hold the copy out until
	-- then, nor long ago or before the copy was made, which would bring the
	-- receipt early to its three years.
	IF new.signed_at > now() + interval '10 minutes'
	   OR new.signed_at < greatest(copy.created_at - interval '10 minutes', now() - interval '30 days') THEN
		RAISE EXCEPTION 'Der Zeitpunkt der Unterschrift liegt in der Zukunft, über dreißig Tage zurück oder vor dem Anlegen des Exemplars.'
			USING ERRCODE = 'HT027';
	END IF;

	IF EXISTS (
		SELECT 1 FROM public.key_issues i
		 WHERE i.tenant_id = new.tenant_id AND i.copy_id = new.copy_id AND i.deleted_at IS NULL
		   AND NOT EXISTS (SELECT 1 FROM public.key_returns r
		                    WHERE r.tenant_id = i.tenant_id AND r.issue_id = i.id)
	) THEN
		RAISE EXCEPTION 'Dieses Exemplar ist schon ausgegeben. Erst zurücknehmen, dann wieder ausgeben.'
			USING ERRCODE = 'HT023';
	END IF;

	new.key_id := copy.key_id;
	new.property_id := copy.property_id;
	new.area_id := copy.area_id;
	-- Without a person the column stays empty, which it may not be.
	new.issued_by := nullif(current_setting('app.user_id', true), '');
	new.state := NULL;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "key_issue_placed" BEFORE INSERT ON "key_issues"
	FOR EACH ROW EXECUTE FUNCTION "key_issue_placed"();--> statement-breakpoint

-- The end of a handing out stands where the handing out stands, names its
-- copy and the person of the request. A loss marks the copy lost with its
-- reason and blocks its label, in the same statement.
CREATE FUNCTION "key_return_placed"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	-- A row of another tenant is left to the line between the tenants.
	IF current_user <> 'opengewerk_app'
	   OR new.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid THEN
		RETURN new;
	END IF;

	SELECT i.copy_id, i.property_id, i.area_id INTO new.copy_id, new.property_id, new.area_id
	  FROM public.key_issues i
	 WHERE i.tenant_id = new.tenant_id AND i.id = new.issue_id AND i.deleted_at IS NULL;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'Diese Ausgabe gibt es nicht oder nicht mehr.'
			USING ERRCODE = 'HT026';
	END IF;

	new.recorded_by := nullif(current_setting('app.user_id', true), '');

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "key_return_placed" BEFORE INSERT ON "key_returns"
	FOR EACH ROW EXECUTE FUNCTION "key_return_placed"();--> statement-breakpoint
CREATE FUNCTION "key_copy_lost"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF new.kind = 'lost' THEN
		UPDATE public.key_copies
		   SET lost_at = (new.ended_on::timestamp AT TIME ZONE 'Europe/Berlin'), lost_reason = new.lost_reason
		 WHERE tenant_id = new.tenant_id AND id = new.copy_id AND lost_at IS NULL;
		UPDATE public.key_copy_labels SET blocked_at = now()
		 WHERE tenant_id = new.tenant_id AND copy_id = new.copy_id
		   AND blocked_at IS NULL AND deleted_at IS NULL;
	END IF;

	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "key_copy_lost" AFTER INSERT ON "key_returns"
	FOR EACH ROW EXECUTE FUNCTION "key_copy_lost"();--> statement-breakpoint

-- A copy that is out stays (#656): marked removed, its handing out could no
-- longer be taken back and would never reach the proposal to delete it. That
-- holds for the route of the copy and for every removal above it, the key,
-- its system and its property, which mark the copy through
-- `mark_keys_below`, in every area. Whoever owns the tables is not held.
CREATE FUNCTION "key_copy_kept_while_out"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF current_user <> 'opengewerk_app' OR old.deleted_at IS NOT NULL OR new.deleted_at IS NULL THEN
		RETURN new;
	END IF;

	IF EXISTS (
		SELECT 1 FROM public.key_issues i
		 WHERE i.tenant_id = new.tenant_id AND i.copy_id = new.id AND i.deleted_at IS NULL
		   AND NOT EXISTS (SELECT 1 FROM public.key_returns r
		                    WHERE r.tenant_id = i.tenant_id AND r.issue_id = i.id)
	) THEN
		RAISE EXCEPTION 'Hier hängt ein ausgegebenes Exemplar eines Schlüssels. Erst zurücknehmen oder als verloren eintragen, dann entfernen.'
			USING ERRCODE = 'HT025';
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "key_copy_kept_while_out" BEFORE UPDATE OF "deleted_at" ON "key_copies"
	FOR EACH ROW EXECUTE FUNCTION "key_copy_kept_while_out"();--> statement-breakpoint

-- Receipts deleted after their three years are counted like the other
-- removals, so that a device that holds them lets them go as well.
ALTER TABLE "retention_removals" DROP CONSTRAINT "retention_removals_kind_known";--> statement-breakpoint
ALTER TABLE "retention_removals" ADD CONSTRAINT "retention_removals_kind_known" CHECK ("kind" in ('activity', 'defect', 'task', 'reading_person', 'booking_person', 'access_reveal', 'key_receipt'));--> statement-breakpoint

-- A handing out and its end stay as they were written. What follows the
-- place of the copy, its property and its area, moves with it, with the
-- columns of the sync; the receipt is frozen once, by the server, on a row
-- that has none. Both go only together, when the Leitung confirms (the
-- reason `key_receipt.removal`) and the receipt is past its three years from
-- the end of the year its copy came back or was lost; one that is open stays.
-- Whoever owns the tables, who removes a tenant, is not held.
CREATE FUNCTION "key_issue_kept"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	moving text[] := ARRAY['property_id', 'area_id', 'updated_at', 'version', 'updated_by', 'device_id', 'change_sequence'];
	ended date;
BEGIN
	IF tg_op = 'UPDATE' THEN
		IF (to_jsonb(new) - moving) = (to_jsonb(old) - moving) THEN
			RETURN new;
		END IF;

		IF tg_table_name = 'key_issues' AND old.state IS NULL AND new.state IS NOT NULL
		   AND (to_jsonb(new) - moving - 'state') = (to_jsonb(old) - moving - 'state') THEN
			RETURN new;
		END IF;
	END IF;

	IF tg_op = 'DELETE' THEN
		IF current_user <> 'opengewerk_app' THEN
			RETURN old;
		END IF;

		IF current_setting('app.reason', true) = 'key_receipt.removal' THEN
			-- A return names its handing out; a handing out is named by its return.
			IF tg_table_name = 'key_issues' THEN
				SELECT r.ended_on INTO ended
				  FROM public.key_returns r
				 WHERE r.tenant_id = old.tenant_id AND r.issue_id = old.id;
			ELSE
				ended := old.ended_on;
			END IF;

			IF ended IS NOT NULL
			   AND make_date(extract(year FROM ended)::int + 3, 12, 31) < (now() AT TIME ZONE 'Europe/Berlin')::date THEN
				RETURN old;
			END IF;
		END IF;
	END IF;

	RAISE EXCEPTION 'Eine Ausgabe und ihre Rückgabe bleiben, wie sie geschrieben wurden. Drei Jahre nach dem Ende des Jahres der Rückgabe schlägt die Anwendung vor, sie zu löschen.'
		USING ERRCODE = 'HT024';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "key_issue_kept" BEFORE UPDATE OR DELETE ON "key_issues"
	FOR EACH ROW EXECUTE FUNCTION "key_issue_kept"();--> statement-breakpoint
CREATE TRIGGER "key_issue_kept" BEFORE UPDATE OR DELETE ON "key_returns"
	FOR EACH ROW EXECUTE FUNCTION "key_issue_kept"();--> statement-breakpoint

-- The right to hand copies out and take them back (#656) for the shipped
-- roles of the operators that are there, from the Objektleitung on (decided
-- on 11.12.2026). New in the catalogue, so no row can have lost it.
ALTER TABLE "tenant_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
UPDATE "tenant_roles"
   SET "rights" = "rights" || ARRAY['key.issue']::text[], "updated_at" = now()
 WHERE "key" IN ('management', 'technical_management', 'site_management')
   AND NOT ('key.issue' = ANY ("rights"));--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;
