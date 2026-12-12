-- Takes back 0129_key_issues: the handings out of the copies of the keys and
-- their ends, the columns of the sync at the keys, their copies and labels,
-- and the right to hand copies out.
ALTER TABLE "tenant_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT set_config('app.reason', 'migration', true);--> statement-breakpoint
UPDATE "tenant_roles" SET "rights" = array_remove("rights", 'key.issue'), "updated_at" = now()
 WHERE 'key.issue' = ANY ("rights");--> statement-breakpoint
SELECT set_config('app.reason', '', true);--> statement-breakpoint
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retention_removals" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DELETE FROM "retention_removals" WHERE "kind" = 'key_receipt';--> statement-breakpoint
ALTER TABLE "retention_removals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retention_removals" DROP CONSTRAINT "retention_removals_kind_known";--> statement-breakpoint
ALTER TABLE "retention_removals" ADD CONSTRAINT "retention_removals_kind_known" CHECK ("kind" in ('activity', 'defect', 'task', 'reading_person', 'booking_person', 'access_reveal'));--> statement-breakpoint
DROP TRIGGER IF EXISTS "key_copy_kept_while_out" ON "key_copies";--> statement-breakpoint
DROP FUNCTION IF EXISTS "key_copy_kept_while_out"();--> statement-breakpoint
DROP TABLE "key_returns";--> statement-breakpoint
DROP TABLE "key_issues";--> statement-breakpoint
DROP FUNCTION IF EXISTS "key_issue_placed"();--> statement-breakpoint
DROP FUNCTION IF EXISTS "key_return_placed"();--> statement-breakpoint
DROP FUNCTION IF EXISTS "key_copy_lost"();--> statement-breakpoint
DROP FUNCTION IF EXISTS "key_issue_kept"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "stamp_sync_columns" ON "keys";--> statement-breakpoint
DROP TRIGGER IF EXISTS "stamp_sync_columns" ON "key_copies";--> statement-breakpoint
DROP TRIGGER IF EXISTS "stamp_sync_columns" ON "key_copy_labels";--> statement-breakpoint
ALTER TABLE "keys" DROP COLUMN "version", DROP COLUMN "updated_by", DROP COLUMN "device_id", DROP COLUMN "change_sequence";--> statement-breakpoint
ALTER TABLE "key_copies" DROP COLUMN "version", DROP COLUMN "updated_by", DROP COLUMN "device_id", DROP COLUMN "change_sequence";--> statement-breakpoint
ALTER TABLE "key_copy_labels" DROP COLUMN "version", DROP COLUMN "updated_by", DROP COLUMN "device_id", DROP COLUMN "change_sequence";
