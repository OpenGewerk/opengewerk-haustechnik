-- Rolling the fault reports back to how 0061 left the database.
--
-- What it costs an installation that runs it: every fault report with its
-- category, accepting, merging and rejecting, the link to the work order and
-- the defect it made, and the two rights "Störungen melden" and "Störungen
-- annehmen" in the rows of the roles. The row of the Melder goes where no
-- membership names it; one that a membership names stays, with nothing left
-- but push on the own devices, so that no access names a role that is gone.
-- The push messages of the two occasions go as well, with those of an outlier
-- (0124) and of an infected file (0137), whose values stayed until here.
--
-- PostgreSQL does not take a value out of an enum, so the type is made anew
-- without them. It goes to the owner of the tables: the rollback runs as the
-- superuser, and the next update adds the values again as that owner (#778).

ALTER TABLE "tenant_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
UPDATE "tenant_roles"
   SET "rights" = array_remove(array_remove("rights", 'fault.report'), 'fault.accept'),
       "updated_at" = now()
 WHERE 'fault.report' = ANY ("rights") OR 'fault.accept' = ANY ("rights");--> statement-breakpoint
DELETE FROM "tenant_roles" AS "role"
 WHERE "role"."key" = 'reporter'
   AND NOT EXISTS (
	SELECT 1 FROM "memberships"
	 WHERE "memberships"."tenant_id" = "role"."tenant_id"
	   AND 'reporter' = ANY ("memberships"."roles"));--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "fault_reports";--> statement-breakpoint
DROP TABLE "fault_categories";--> statement-breakpoint
ALTER TYPE "public"."push_kind" RENAME TO "push_kind_before";--> statement-breakpoint
CREATE TYPE "public"."push_kind" AS ENUM('deadline_due', 'assigned', 'task_due', 'waiting', 'work_order_rejected', 'test');--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
DELETE FROM "push_outbox" WHERE "kind"::text <> ALL (enum_range(NULL::"public"."push_kind")::text[]);--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "push_outbox" ALTER COLUMN "kind" TYPE "public"."push_kind" USING "kind"::text::"public"."push_kind";--> statement-breakpoint
DROP TYPE "public"."push_kind_before";--> statement-breakpoint
DO $$
DECLARE
	owner name := (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'tenants');
BEGIN
	EXECUTE format('ALTER TYPE "public"."push_kind" OWNER TO %I', owner);
END
$$;
