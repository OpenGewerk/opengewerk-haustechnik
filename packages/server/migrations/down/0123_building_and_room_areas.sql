-- Takes back 0123_building_and_room_areas: the checks and the columns of the
-- areas. The areas entered since go with them.
ALTER TABLE "rooms" DROP CONSTRAINT "rooms_area_shaped";--> statement-breakpoint
ALTER TABLE "buildings" DROP CONSTRAINT "buildings_net_area_shaped";--> statement-breakpoint
ALTER TABLE "buildings" DROP CONSTRAINT "buildings_gross_area_shaped";--> statement-breakpoint
ALTER TABLE "rooms" DROP COLUMN "area_centi";--> statement-breakpoint
ALTER TABLE "buildings" DROP COLUMN "net_area_centi";--> statement-breakpoint
ALTER TABLE "buildings" DROP COLUMN "gross_area_centi";
