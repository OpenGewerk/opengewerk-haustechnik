-- Takes back 0139 (#734). Nothing is lost with an index; the timeline of the
-- version after it reads slower without it.
DROP INDEX "defects_found_in_activity_idx";
