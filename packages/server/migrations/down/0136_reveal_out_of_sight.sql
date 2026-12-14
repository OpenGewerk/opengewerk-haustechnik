-- Takes back 0136_reveal_out_of_sight: a code shown out of sight is again
-- refused by the sync, and the owner no longer reads the ways in.
DROP FUNCTION IF EXISTS "code_shown_out_of_sight"(uuid, uuid, timestamp with time zone, timestamp with time zone);--> statement-breakpoint
DROP POLICY IF EXISTS "written_by_the_owner" ON "place_access_reveals";--> statement-breakpoint
DROP POLICY IF EXISTS "readable_by_the_owner" ON "place_access_reveals";--> statement-breakpoint
DROP POLICY IF EXISTS "readable_by_the_owner" ON "place_access_deliveries";--> statement-breakpoint
DROP POLICY IF EXISTS "readable_by_the_owner" ON "place_accesses";
