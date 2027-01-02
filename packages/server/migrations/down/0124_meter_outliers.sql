-- Rolling the outliers of the meters back to how 0123 left the database.
--
-- What it costs an installation that runs it: every hint of an outlier, seen
-- or not, and the multiple a measuring point named for itself. The readings
-- stay; the hints come back with the next pass after the update again. The
-- occasion of push stays in its type, as a value nobody writes does no harm,
-- and so do its messages; both go with the rollback of 0062, which makes the
-- type anew (#778). A switch for it under "Konto" stays.

DROP TABLE "meter_outliers";--> statement-breakpoint
DROP FUNCTION "meter_outlier_kept"();--> statement-breakpoint
ALTER TABLE "meter_points" DROP CONSTRAINT "meter_points_outlier_factor_shaped";--> statement-breakpoint
ALTER TABLE "meter_points" DROP COLUMN "outlier_factor_tenths";
