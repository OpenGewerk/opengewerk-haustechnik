-- Takes back 0128_locking_systems: the locking systems, their keys, the rooms
-- each locks, their copies and the labels of the copies, and the two rights
-- to the keys.
ALTER TABLE "tenant_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
UPDATE "tenant_roles" SET "rights" = array_remove(array_remove("rights", 'key.read'), 'key.write'), "updated_at" = now()
 WHERE 'key.read' = ANY ("rights") OR 'key.write' = ANY ("rights");--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TRIGGER IF EXISTS "keys_follow_deletion" ON "properties";--> statement-breakpoint
DROP TRIGGER IF EXISTS "keys_follow_deletion" ON "rooms";--> statement-breakpoint
DROP TABLE "key_copy_labels";--> statement-breakpoint
DROP TABLE "key_copies";--> statement-breakpoint
DROP TABLE "key_rooms";--> statement-breakpoint
DROP TABLE "keys";--> statement-breakpoint
DROP TABLE "locking_systems";--> statement-breakpoint
DROP FUNCTION IF EXISTS "mark_keys_below"();
