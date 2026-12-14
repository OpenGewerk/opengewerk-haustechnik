-- Takes back 0135_costs: the settings of the view of costs go, and with them
-- the cost centres, the amounts at the work orders of contractors and the
-- flat rates of the contracts.
DROP FUNCTION IF EXISTS "contract_item_rank"(uuid);--> statement-breakpoint
DROP FUNCTION IF EXISTS "contract_items_counted"(uuid);--> statement-breakpoint
DROP POLICY IF EXISTS "readable_by_the_owner" ON "contract_items";--> statement-breakpoint
DROP TABLE IF EXISTS "cost_settings";--> statement-breakpoint
ALTER TABLE "work_orders" DROP CONSTRAINT IF EXISTS "work_orders_contractor_amount_shaped";--> statement-breakpoint
ALTER TABLE "work_orders" DROP COLUMN IF EXISTS "contractor_amount_cents";--> statement-breakpoint
ALTER TABLE "assets" DROP CONSTRAINT IF EXISTS "assets_cost_center_shaped";--> statement-breakpoint
ALTER TABLE "assets" DROP COLUMN IF EXISTS "cost_center";--> statement-breakpoint
ALTER TABLE "contracts" DROP CONSTRAINT IF EXISTS "contracts_annual_flat_shaped";--> statement-breakpoint
ALTER TABLE "contracts" DROP COLUMN IF EXISTS "annual_flat_cents";--> statement-breakpoint
ALTER TABLE "buildings" DROP CONSTRAINT IF EXISTS "buildings_cost_center_shaped";--> statement-breakpoint
ALTER TABLE "buildings" DROP COLUMN IF EXISTS "cost_center";
