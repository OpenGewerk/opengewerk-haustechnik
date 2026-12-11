-- Takes back 0122_place_moves: the triggers on rooms, assets and buildings, their
-- function and the table of the moves.
DROP TRIGGER "place_moved" ON "buildings";--> statement-breakpoint
DROP TRIGGER "place_moved" ON "assets";--> statement-breakpoint
DROP TRIGGER "place_moved" ON "rooms";--> statement-breakpoint
DROP FUNCTION "place_moved"();--> statement-breakpoint
DROP TABLE "place_moves";
