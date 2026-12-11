-- Takes back 0125_vehicles: the plate, the person and the mark of a vehicle at a store.
ALTER TABLE "stores" DROP CONSTRAINT "stores_plate_fits";--> statement-breakpoint
ALTER TABLE "stores" DROP CONSTRAINT "stores_vehicle_has_a_plate";--> statement-breakpoint
ALTER TABLE "stores" DROP CONSTRAINT "stores_user_works_here";--> statement-breakpoint
ALTER TABLE "stores" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "stores" DROP COLUMN "plate";--> statement-breakpoint
ALTER TABLE "stores" DROP COLUMN "vehicle";
