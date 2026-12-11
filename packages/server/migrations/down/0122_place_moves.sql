-- Takes back 0122_place_moves: the triggers on rooms, assets, buildings,
-- properties and labels, their function and the table of the moves.
DROP TRIGGER "place_moved" ON "labels";--> statement-breakpoint
DROP TRIGGER "place_moved" ON "properties";--> statement-breakpoint
DROP TRIGGER "place_moved" ON "buildings";--> statement-breakpoint
DROP TRIGGER "place_moved" ON "assets";--> statement-breakpoint
DROP TRIGGER "place_moved" ON "rooms";--> statement-breakpoint
DROP FUNCTION "place_moved"();--> statement-breakpoint
DROP TABLE "place_moves";
