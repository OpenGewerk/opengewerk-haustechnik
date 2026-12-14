import { costLimits } from '@opengewerk/haustechnik-domain'
import { primaryId, tenantIsolation, timestamps } from '@opengewerk/platform-server'
import { tenantColumn } from '@opengewerk/platform-server/schema'
import { sql } from 'drizzle-orm'
import { boolean, check, integer, jsonb, pgTable, unique } from 'drizzle-orm/pg-core'

/**
 * What an operator set for the view of costs (#660, section 4.16 of the
 * concept): whether it is switched on, the rate per hour for all trades and
 * one per trade where it differs, in cents. One row per operator, none as
 * shipped, which is the view switched off. It does not travel to the devices:
 * nobody reckons costs on site.
 */
export const costSettings = pgTable(
  'cost_settings',
  {
    id: primaryId<'cost-setting'>(),
    ...tenantColumn,
    enabled: boolean('enabled').notNull().default(false),
    standardRateCents: integer('standard_rate_cents'),
    tradeRatesCents: jsonb('trade_rates_cents')
      .$type<Readonly<Record<string, number>>>()
      .notNull()
      .default({}),
    ...timestamps,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    unique('cost_settings_once').on(table.tenantId),
    check(
      'cost_settings_standard_rate_shaped',
      sql`${table.standardRateCents} is null or ${table.standardRateCents} between 0 and ${sql.raw(String(costLimits.rateCents))}`,
    ),
    // Switched on, the view has a rate for every trade.
    check(
      'cost_settings_enabled_with_a_rate',
      sql`not ${table.enabled} or ${table.standardRateCents} is not null`,
    ),
    check(
      'cost_settings_trade_rates_shaped',
      sql`jsonb_typeof(${table.tradeRatesCents}) = 'object'`,
    ),
  ],
)
