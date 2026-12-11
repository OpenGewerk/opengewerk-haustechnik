-- The areas of buildings and rooms (#649): a building carries its gross floor
-- area and its net room area after DIN 277, a room one area, each in
-- hundredths of a square metre. The net room area is what the consumption per
-- square metre is reckoned on (#650). Nothing is set for the rows there are;
-- an area nobody entered is a gap, never a nought.
ALTER TABLE "buildings" ADD COLUMN "gross_area_centi" integer;--> statement-breakpoint
ALTER TABLE "buildings" ADD COLUMN "net_area_centi" integer;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "area_centi" integer;--> statement-breakpoint
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_gross_area_shaped" CHECK ("buildings"."gross_area_centi" is null or "buildings"."gross_area_centi" between 0 and 1000000000);--> statement-breakpoint
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_net_area_shaped" CHECK ("buildings"."net_area_centi" is null or "buildings"."net_area_centi" between 0 and 1000000000);--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_area_shaped" CHECK ("rooms"."area_centi" is null or "rooms"."area_centi" between 0 and 1000000000);
