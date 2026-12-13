-- The pass a round of a plan was made for (#658), apart from the day it is
-- due: a round moved to another day still holds its pass, so that the plan
-- makes no second round for it and a move onto the day of another pass does
-- not collide with it.
ALTER TABLE "activities" DROP CONSTRAINT "activities_planned_time_shaped";--> statement-breakpoint
DROP INDEX "activities_once_per_pass";--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "round_pass_on" date;--> statement-breakpoint
-- The rounds there are took their pass from their due day. As owner under
-- FORCE the update would meet no row, and the triggers of the application
-- would refuse a round emptied after its retention and stamp every round
-- anew for the devices: the column is the server's, no change of anybody's.
ALTER TABLE "activities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "activities" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "activities" SET "round_pass_on" = "due_on" WHERE "round_plan_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ENABLE TRIGGER USER;--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "activities_once_per_pass" ON "activities" USING btree ("tenant_id","round_plan_id","round_pass_on") WHERE "activities"."round_plan_id" is not null and "activities"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_round_pass_known" CHECK ("activities"."round_plan_id" is null or "activities"."round_pass_on" is not null);--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_planned_time_shaped" CHECK (("activities"."planned_from" is null and "activities"."planned_until" is null)
        or ("activities"."kind" = 'work_order'
          and "activities"."planned_from" is not null
          and "activities"."planned_until" is not null
          and "activities"."planned_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and "activities"."planned_until" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and "activities"."planned_from" < "activities"."planned_until"));--> statement-breakpoint
-- The pass is written by the database: on a new round from the day it is
-- due, and it stays as it is from then on, whatever an update sends.
CREATE FUNCTION "activity_round_pass"() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		new.round_pass_on := old.round_pass_on;
	END IF;

	IF new.round_plan_id IS NULL THEN
		new.round_pass_on := NULL;
	ELSIF new.round_pass_on IS NULL THEN
		new.round_pass_on := new.due_on;
	END IF;

	RETURN new;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "activity_round_pass" BEFORE INSERT OR UPDATE ON "activities"
	FOR EACH ROW EXECUTE FUNCTION "activity_round_pass"();
