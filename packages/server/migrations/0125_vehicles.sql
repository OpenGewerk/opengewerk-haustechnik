-- A store may be a vehicle with its number plate, given to a person who
-- works here or to nobody (#653). The key onto the memberships checks the
-- rows a store has already; an installation migrates as the owner of the
-- tables under FORCE, where PostgreSQL checks a key only against what the
-- policies show, so both tables go without FORCE for it and get it back.
ALTER TABLE "stores" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "vehicle" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "plate" text;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "user_id" text;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_user_works_here" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_vehicle_has_a_plate" CHECK ("stores"."vehicle" = ("stores"."plate" is not null) and ("stores"."user_id" is null or "stores"."vehicle"));--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_plate_fits" CHECK ("stores"."plate" is null or char_length("stores"."plate") between 1 and 12);;--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stores" FORCE ROW LEVEL SECURITY;
