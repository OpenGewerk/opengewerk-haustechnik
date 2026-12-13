-- The overview of the keys handed out (#657): the deadline of the return of
-- a copy follows its handing out by `key_issue_id`, without a key to it like
-- the activity, and the right to the overview for the Leitung and the
-- Technische Leitung of the operators that are there (decided on 11.12.2026).
ALTER TABLE "deadlines" DROP CONSTRAINT "deadlines_follow_one_source";--> statement-breakpoint
ALTER TABLE "deadlines" ADD COLUMN "key_issue_id" uuid;--> statement-breakpoint
CREATE INDEX "deadlines_key_issue_idx" ON "deadlines" USING btree ("tenant_id","key_issue_id");--> statement-breakpoint
ALTER TABLE "deadlines" ADD CONSTRAINT "deadlines_follow_one_source" CHECK (num_nonnulls("deadlines"."duty_id", "deadlines"."defect_id", "deadlines"."round_plan_id", "deadlines"."meter_property_id", "deadlines"."attachment_id", "deadlines"."contract_id", "deadlines"."warranty_asset_id", "deadlines"."warranty_order_id", "deadlines"."delegation_id", "deadlines"."qualification_id", "deadlines"."evidence_id", "deadlines"."activity_id", "deadlines"."member_user_id", "deadlines"."key_issue_id") = 1);;--> statement-breakpoint
-- The copies of the person asking (#657), as "Konto" lists them: their own
-- data, also in an area they do not see, and nobody else's. It runs as
-- whoever calls it, so the line between the tenants holds; the areas are
-- opened for this one read of the rows that name the person of the request,
-- and closed again before it returns.
CREATE FUNCTION "own_key_issues"() RETURNS TABLE(
	"issue_id" uuid, "copy" text, "key_name" text, "property" text, "signed_at" timestamp with time zone, "due_on" date
)
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
	areas text := current_setting('app.all_areas', true);
	asking text := nullif(current_setting('app.user_id', true), '');
BEGIN
	IF asking IS NULL THEN
		RETURN;
	END IF;

	PERFORM set_config('app.all_areas', 'on', true);

	RETURN QUERY
	SELECT i.id, i.state->>'copy', i.state->'key'->>'name', i.state->>'property', i.signed_at, i.due_on
	  FROM public.key_issues i
	 WHERE i.recipient_user_id = asking AND i.deleted_at IS NULL AND i.state IS NOT NULL
	   AND NOT EXISTS (SELECT 1 FROM public.key_returns r WHERE r.tenant_id = i.tenant_id AND r.issue_id = i.id)
	 ORDER BY i.signed_at DESC;

	PERFORM set_config('app.all_areas', coalesce(areas, ''), true);
END;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "own_key_issues"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "own_key_issues"() TO "opengewerk_app";--> statement-breakpoint
ALTER TABLE "tenant_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
UPDATE "tenant_roles"
   SET "rights" = "rights" || ARRAY['key.overview']::text[], "updated_at" = now()
 WHERE "key" IN ('management', 'technical_management')
   AND NOT ('key.overview' = ANY ("rights"));--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The deadline of a return moves with its handing out and goes with it once
-- the receipt is removed after its retention. Both tables open for the key
-- and close again: as owner under FORCE, PostgreSQL checks it only against
-- what the policies show.
ALTER TABLE "deadlines" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_issues" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deadlines" ADD CONSTRAINT "deadlines_follow_their_key_issue" FOREIGN KEY ("tenant_id","key_issue_id","area_id") REFERENCES "public"."key_issues"("tenant_id","id","area_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "deadlines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_issues" FORCE ROW LEVEL SECURITY;
