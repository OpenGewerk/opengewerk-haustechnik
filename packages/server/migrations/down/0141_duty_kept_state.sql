-- Takes back 0141 (#724). What it costs an installation that runs it: the
-- state each decision to leave a duty as it is was made in. The decisions
-- themselves stay, with their reason.
ALTER TABLE "duties" DROP COLUMN "kept_state";
