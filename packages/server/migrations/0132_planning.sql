CREATE TABLE "unavailabilities" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unavailabilities_days_shaped" CHECK ("unavailabilities"."ends_on" >= "unavailabilities"."starts_on" and "unavailabilities"."ends_on" < "unavailabilities"."starts_on" + 366)
);
--> statement-breakpoint
ALTER TABLE "unavailabilities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "planned_from" text;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "planned_until" text;--> statement-breakpoint
ALTER TABLE "unavailabilities" ADD CONSTRAINT "unavailabilities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unavailabilities" ADD CONSTRAINT "unavailabilities_of_somebody_here" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "unavailabilities_user_idx" ON "unavailabilities" USING btree ("tenant_id","user_id","ends_on");--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_planned_time_shaped" CHECK (("activities"."planned_from" is null and "activities"."planned_until" is null)
        or ("activities"."kind" = 'work_order'
          and "activities"."planned_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and "activities"."planned_until" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and "activities"."planned_from" < "activities"."planned_until"));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "unavailabilities" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("unavailabilities"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("unavailabilities"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Who entered a day as not available comes from the request, never from the
-- client; an entry is written once and goes as a whole, it is not changed.
ALTER TABLE "unavailabilities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "unavailabilities" TO "opengewerk_app";--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "unavailabilities"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
CREATE FUNCTION "unavailability_entered"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	new.created_by := nullif(current_setting('app.user_id', true), '');

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "unavailability_entered" BEFORE INSERT ON "unavailabilities"
	FOR EACH ROW EXECUTE FUNCTION "unavailability_entered"();
