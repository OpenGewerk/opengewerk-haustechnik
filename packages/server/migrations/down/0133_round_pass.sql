-- Takes back 0133_round_pass: the pass of a round goes, one round per due day
-- of its plan again, and a time of a work order needs no longer both halves.
-- It stops where two rounds of a plan lie on one day, see below.
-- Two rounds of a plan on one day, one of them moved there, would break the
-- index of before: the taking back stops and says so, before it changes
-- anything. As owner under FORCE the count would see no row.
ALTER TABLE "activities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE
	twice record;
BEGIN
	SELECT "round_plan_id", "due_on" INTO twice FROM "activities"
	 WHERE "round_plan_id" IS NOT NULL AND "deleted_at" IS NULL
	 GROUP BY "tenant_id", "round_plan_id", "due_on"
	HAVING count(*) > 1
	 LIMIT 1;

	IF FOUND THEN
		RAISE EXCEPTION 'Zwei Rundgänge des Plans % liegen am %. Vor der Rücknahme einen davon auf einen anderen Tag legen oder entfernen.',
			twice.round_plan_id, twice.due_on;
	END IF;
END;
$$;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TRIGGER IF EXISTS "activity_round_pass" ON "activities";--> statement-breakpoint
DROP FUNCTION IF EXISTS "activity_round_pass"();--> statement-breakpoint
ALTER TABLE "activities" DROP CONSTRAINT IF EXISTS "activities_round_pass_known";--> statement-breakpoint
ALTER TABLE "activities" DROP CONSTRAINT IF EXISTS "activities_planned_time_shaped";--> statement-breakpoint
DROP INDEX IF EXISTS "activities_once_per_pass";--> statement-breakpoint
ALTER TABLE "activities" DROP COLUMN IF EXISTS "round_pass_on";--> statement-breakpoint
CREATE UNIQUE INDEX "activities_once_per_pass" ON "activities" USING btree ("tenant_id","round_plan_id","due_on") WHERE "activities"."round_plan_id" is not null and "activities"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_planned_time_shaped" CHECK (("activities"."planned_from" is null and "activities"."planned_until" is null)
        or ("activities"."kind" = 'work_order'
          and "activities"."planned_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and "activities"."planned_until" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and "activities"."planned_from" < "activities"."planned_until"));
