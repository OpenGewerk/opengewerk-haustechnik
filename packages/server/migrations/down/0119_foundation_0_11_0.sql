-- Back to the database of the foundation 0.10.0, as 0118 left it. Run as the
-- superuser, like every rollback. The marks of the conflicts go; they are no
-- record of anything, only what was measured of values the conflicts keep
-- themselves.
ALTER TABLE "sync_conflicts" DROP COLUMN IF EXISTS "kept_marks";
