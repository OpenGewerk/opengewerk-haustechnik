-- Rolling the outliers of the meters back to how 0123 left the database.
--
-- What it costs an installation that runs it: every hint of an outlier, seen
-- or not, and the multiple a measuring point named for itself. The readings
-- stay; the hints come back with the next pass after the update again. The
-- occasion of push stays in its type: PostgreSQL takes no value out of an
-- enum, and a value nobody writes does no harm; so does a switch for it under
-- "Konto", which stays.

DROP TABLE "meter_outliers";--> statement-breakpoint
DROP FUNCTION "meter_outlier_kept"();--> statement-breakpoint
ALTER TABLE "meter_points" DROP CONSTRAINT "meter_points_outlier_factor_shaped";--> statement-breakpoint
ALTER TABLE "meter_points" DROP COLUMN "outlier_factor_tenths";
