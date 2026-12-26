-- The state a duty was left as it is in (#724). The states share the keys and
-- often the values of their rules, so a decision kept as a version and a value
-- looked the same once the asset stood in another state, and the report said
-- nothing of a duty that is not one of that state.
--
-- A decision from before has none and needs none in the state of its duty; in
-- another state the duty is told of once more.
--
-- **Fits the version before it**: the column is empty where nobody names it.
ALTER TABLE "duties" ADD COLUMN "kept_state" "federal_state";--> statement-breakpoint
ALTER TABLE "duties" ADD CONSTRAINT "duties_kept_state_with_version" CHECK ("duties"."kept_state" is null or "duties"."kept_version" is not null);
