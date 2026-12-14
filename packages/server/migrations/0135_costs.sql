-- The view of costs (#660, section 4.16 of the concept): what the operator
-- set for it, one row per operator and none as shipped, which is the view
-- switched off; the cost centre of a building and of an asset; the amount a
-- contractor's work on a work order cost; and the flat rate per year of a
-- contract. Amounts are in cents, figures for the view and no bookkeeping.
-- Nothing is set for the rows there are.
--
-- Everything down to the policies comes from the schema; FORCE, the grants,
-- the trigger of the audit log and the function are written by hand.
CREATE TABLE "cost_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"standard_rate_cents" integer,
	"trade_rates_cents" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_settings_once" UNIQUE("tenant_id"),
	CONSTRAINT "cost_settings_standard_rate_shaped" CHECK ("cost_settings"."standard_rate_cents" is null or "cost_settings"."standard_rate_cents" between 0 and 1000000),
	CONSTRAINT "cost_settings_enabled_with_a_rate" CHECK (not "cost_settings"."enabled" or "cost_settings"."standard_rate_cents" is not null),
	CONSTRAINT "cost_settings_trade_rates_shaped" CHECK (jsonb_typeof("cost_settings"."trade_rates_cents") = 'object')
);
--> statement-breakpoint
ALTER TABLE "cost_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "buildings" ADD COLUMN "cost_center" text;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "annual_flat_cents" integer;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "cost_center" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "contractor_amount_cents" integer;--> statement-breakpoint
ALTER TABLE "cost_settings" ADD CONSTRAINT "cost_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_cost_center_shaped" CHECK ("buildings"."cost_center" is null or ("buildings"."cost_center" = btrim("buildings"."cost_center") and char_length("buildings"."cost_center") between 1 and 40));--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_annual_flat_shaped" CHECK ("contracts"."annual_flat_cents" is null or "contracts"."annual_flat_cents" between 0 and 2000000000);--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_cost_center_shaped" CHECK ("assets"."cost_center" is null or ("assets"."cost_center" = btrim("assets"."cost_center") and char_length("assets"."cost_center") between 1 and 40));--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_contractor_amount_shaped" CHECK ("work_orders"."contractor_amount_cents" is null or "work_orders"."contractor_amount_cents" between 0 and 2000000000);--> statement-breakpoint
CREATE POLICY "readable_by_the_owner" ON "contract_items" AS PERMISSIVE FOR SELECT TO current_user USING (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cost_settings" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("cost_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("cost_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "cost_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "cost_settings" TO "opengewerk_app";--> statement-breakpoint
CREATE TRIGGER "audit_changes" AFTER INSERT OR UPDATE OR DELETE ON "cost_settings"
	FOR EACH ROW EXECUTE FUNCTION "record_change"();--> statement-breakpoint
-- How many buildings and assets a contract covers in every area of its
-- operator, so that its flat rate per year is spread over all of them while
-- whoever reads the costs sees the shares of their own areas only. Runs as
-- the owner, past the policy of the areas; it hands out one count, for the
-- operator of the transaction, never a row.
CREATE FUNCTION "contract_items_counted"(contract uuid) RETURNS integer
	LANGUAGE sql
	STABLE
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT count(*)::integer
	  FROM public.contract_items i
	 WHERE i.contract_id = contract
	   AND i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "contract_items_counted"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "contract_items_counted"(uuid) TO "opengewerk_app";--> statement-breakpoint
-- The place of an item among all items of its contract, in the order of
-- their ids: how many come before it. The share of the flat rate follows from
-- it, so that an item gets the same cents whatever else the reader sees.
-- Runs as the owner like the count above; it hands out one number for an
-- item of the operator of the transaction, never a row.
CREATE FUNCTION "contract_item_rank"(item uuid) RETURNS integer
	LANGUAGE sql
	STABLE
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
AS $$
	SELECT count(*)::integer
	  FROM public.contract_items me
	  JOIN public.contract_items i ON i.contract_id = me.contract_id AND i.tenant_id = me.tenant_id
	 WHERE me.id = item
	   AND me.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
	   AND i.id < me.id
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "contract_item_rank"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "contract_item_rank"(uuid) TO "opengewerk_app";
