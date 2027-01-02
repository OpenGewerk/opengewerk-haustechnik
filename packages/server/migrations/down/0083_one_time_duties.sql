-- Takes the duties that fall due once out again, back to how 0082 left things.
-- Run as the superuser, like every rollback. It fails while a duty falls due
-- once, as it should: a confirmed duty is never removed to take a kind away.
-- PostgreSQL removes no value from an enum, so the type is made anew without
-- "once", which no row names any more. It goes to the owner of the tables: the
-- next update adds the value again as that owner (#778).
ALTER TABLE "duties" DROP CONSTRAINT IF EXISTS "duties_counted_from_once";--> statement-breakpoint
ALTER TABLE "duties" DROP CONSTRAINT IF EXISTS "duties_due_day_once";--> statement-breakpoint
ALTER TABLE "duties" DROP CONSTRAINT IF EXISTS "duties_interval_one_unit";--> statement-breakpoint
ALTER TABLE "duties" ADD CONSTRAINT "duties_interval_one_unit" CHECK (("duties"."interval_days" is null) <> ("duties"."interval_months" is null));--> statement-breakpoint
ALTER TABLE "duties" DROP COLUMN IF EXISTS "counted_from";--> statement-breakpoint
ALTER TABLE "duties" DROP COLUMN IF EXISTS "due_on";--> statement-breakpoint
ALTER TABLE "duties" DROP CONSTRAINT "duties_betrsichv_in_months";--> statement-breakpoint
ALTER TYPE "public"."duty_counting" RENAME TO "duty_counting_before";--> statement-breakpoint
CREATE TYPE "public"."duty_counting" AS ENUM('from_performance', 'from_due', 'betrsichv');--> statement-breakpoint
ALTER TABLE "duties" ALTER COLUMN "counting" TYPE "public"."duty_counting" USING "counting"::text::"public"."duty_counting";--> statement-breakpoint
DROP TYPE "public"."duty_counting_before";--> statement-breakpoint
ALTER TABLE "duties" ADD CONSTRAINT "duties_betrsichv_in_months" CHECK ("duties"."counting" <> 'betrsichv' or "duties"."interval_months" is not null);--> statement-breakpoint
DO $$
DECLARE
	owner name := (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'tenants');
BEGIN
	EXECUTE format('ALTER TYPE "public"."duty_counting" OWNER TO %I', owner);
END
$$;
