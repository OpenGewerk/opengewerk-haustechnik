-- Takes back 0132_planning: the days a person is not available and the time
-- of day of a work order.
DROP TABLE IF EXISTS "unavailabilities";--> statement-breakpoint
DROP FUNCTION IF EXISTS "unavailability_entered"();--> statement-breakpoint
ALTER TABLE "activities" DROP CONSTRAINT IF EXISTS "activities_planned_time_shaped";--> statement-breakpoint
ALTER TABLE "activities" DROP COLUMN IF EXISTS "planned_until";--> statement-breakpoint
ALTER TABLE "activities" DROP COLUMN IF EXISTS "planned_from";
