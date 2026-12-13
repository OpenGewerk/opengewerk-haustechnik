import { primaryId, tenantIsolation, timestamps } from '@opengewerk/platform-server'
import { memberships, tenantColumn } from '@opengewerk/platform-server/schema'
import { sql } from 'drizzle-orm'
import { check, date, foreignKey, index, pgTable, text } from 'drizzle-orm/pg-core'

/**
 * The days a person is not available for the planning of the work (#658,
 * section 4.14): from a day to a day, without a reason. The board says only
 * that nothing is to be given out on these days. It belongs to the person,
 * not to a place, and so to no area; who reads it, the server decides (the
 * people of a board for whoever gives out work there, the own entries for
 * the person). An entry goes ninety days after its last day.
 */
export const unavailabilities = pgTable(
  'unavailabilities',
  {
    id: primaryId<'unavailability'>(),
    ...tenantColumn,
    userId: text('user_id').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    // Who entered it: the database's to write, from the request.
    createdBy: text('created_by'),
    ...timestamps,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    foreignKey({
      columns: [table.tenantId, table.userId],
      foreignColumns: [memberships.tenantId, memberships.userId],
      name: 'unavailabilities_of_somebody_here',
    }),
    index('unavailabilities_user_idx').on(table.tenantId, table.userId, table.endsOn),
    check(
      'unavailabilities_days_shaped',
      sql`${table.endsOn} >= ${table.startsOn} and ${table.endsOn} < ${table.startsOn} + 366`,
    ),
  ],
)
