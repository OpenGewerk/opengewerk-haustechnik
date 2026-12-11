-- The outliers of the meters (#651, section 4.9 of the concept): a consumption
-- per day above a multiple of the mean of the six months before, as a hint at
-- the measuring point, in the Lagebild and in a list. Decided on 11.12.2026.
--
-- - `meter_outliers` holds the hint, written once per measuring point and key
--   date by the pass of the deadlines with what it found then. A person marks
--   it seen; the pass withdraws one that is no outlier any more. Nothing else
--   of a row changes, and the trigger `meter_outlier_kept` holds that: the
--   figures are what the pass found, not what somebody writes later. Area and
--   property follow the asset by the key, as everywhere.
-- - No name in the row: who marked it seen stands in the change log.
-- - No `DELETE`: a hint stays, seen or withdrawn.
-- - `push_kind` gets the occasion `meter_outlier`, told to whoever cares for
--   the meters of the area (`asset.write`) and switched off under "Konto".
-- - `meter_points.outlier_factor_tenths` is the multiple of a measuring point
--   that names its own, 1,1 to 100 in tenths; none is twice the mean.
ALTER TYPE "public"."push_kind" ADD VALUE IF NOT EXISTS 'meter_outlier' BEFORE 'test';--> statement-breakpoint
CREATE TABLE "meter_outliers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"key_date" date NOT NULL,
	"since" date NOT NULL,
	"days" integer NOT NULL,
	"milli" bigint NOT NULL,
	"per_day_milli" double precision NOT NULL,
	"mean_per_day_milli" double precision NOT NULL,
	"factor_tenths" smallint NOT NULL,
	"seen_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meter_outliers_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "meter_outliers_once_per_key_date" UNIQUE("tenant_id","asset_id","key_date"),
	CONSTRAINT "meter_outliers_period" CHECK ("meter_outliers"."since" < "meter_outliers"."key_date" and "meter_outliers"."days" > 0),
	CONSTRAINT "meter_outliers_figures_shaped" CHECK ("meter_outliers"."milli" between 0 and 999999999999999 and "meter_outliers"."per_day_milli" between 0 and 999999999999999 and "meter_outliers"."mean_per_day_milli" between 0 and 999999999999999),
	CONSTRAINT "meter_outliers_factor_shaped" CHECK ("meter_outliers"."factor_tenths" between 11 and 1000)
);
--> statement-breakpoint
ALTER TABLE "meter_outliers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meter_points" ADD COLUMN "outlier_factor_tenths" smallint;--> statement-breakpoint
ALTER TABLE "meter_outliers" ADD CONSTRAINT "meter_outliers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_outliers" ADD CONSTRAINT "meter_outliers_follow_their_asset" FOREIGN KEY ("tenant_id","asset_id","area_id") REFERENCES "public"."assets"("tenant_id","id","area_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "meter_outliers" ADD CONSTRAINT "meter_outliers_of_an_asset_of_their_property" FOREIGN KEY ("tenant_id","asset_id","property_id") REFERENCES "public"."assets"("tenant_id","id","property_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "meter_outliers_created_idx" ON "meter_outliers" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "meter_points" ADD CONSTRAINT "meter_points_outlier_factor_shaped" CHECK ("meter_points"."outlier_factor_tenths" is null or "meter_points"."outlier_factor_tenths" between 11 and 1000);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "meter_outliers" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("meter_outliers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("meter_outliers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "within_areas" ON "meter_outliers" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[])) WITH CHECK ((SELECT session_sees_all_areas()) OR area_id = ANY ((SELECT session_areas())::uuid[]));--> statement-breakpoint
CREATE POLICY "within_limits" ON "meter_outliers" AS RESTRICTIVE FOR ALL TO "opengewerk_app" USING (((SELECT session_limit_properties()) IS NULL OR "meter_outliers"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL OR ("meter_outliers"."asset_id" IS NOT NULL AND EXISTS (SELECT 1 FROM public.assets a WHERE a.id = "meter_outliers"."asset_id" AND a.kind = ANY ((SELECT session_limit_asset_kinds())::text[]))))) WITH CHECK (((SELECT session_limit_properties()) IS NULL OR "meter_outliers"."property_id" = ANY ((SELECT session_limit_properties())::uuid[])) AND ((SELECT session_limit_asset_kinds()) IS NULL OR ("meter_outliers"."asset_id" IS NOT NULL AND EXISTS (SELECT 1 FROM public.assets a WHERE a.id = "meter_outliers"."asset_id" AND a.kind = ANY ((SELECT session_limit_asset_kinds())::text[])))));--> statement-breakpoint
CREATE FUNCTION "meter_outlier_kept"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF (new.id, new.tenant_id, new.asset_id, new.key_date, new.since, new.days, new.milli,
	    new.per_day_milli, new.mean_per_day_milli, new.factor_tenths, new.created_at)
	   IS DISTINCT FROM
	   (old.id, old.tenant_id, old.asset_id, old.key_date, old.since, old.days, old.milli,
	    old.per_day_milli, old.mean_per_day_milli, old.factor_tenths, old.created_at)
	   OR (old.seen_at IS NOT NULL AND new.seen_at IS DISTINCT FROM old.seen_at)
	   OR (old.withdrawn_at IS NOT NULL AND new.withdrawn_at IS DISTINCT FROM old.withdrawn_at) THEN
		RAISE EXCEPTION 'Ein Hinweis auf einen Ausreißer bleibt, wie er festgestellt wurde.'
			USING ERRCODE = 'check_violation';
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "meter_outlier_kept" BEFORE UPDATE ON "meter_outliers"
	FOR EACH ROW EXECUTE FUNCTION "meter_outlier_kept"();--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "meter_outliers"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
ALTER TABLE "meter_outliers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "meter_outliers" TO "opengewerk_app";
