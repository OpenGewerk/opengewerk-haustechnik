import { primaryId, timestamps, writtenByTriggerOnly } from '@opengewerk/platform-server'
import { tenantColumn } from '@opengewerk/platform-server/schema'
import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, unique } from 'drizzle-orm/pg-core'

/**
 * A room, an asset, a building, a property or a label that moved to another
 * place or area, or an asset whose kind changed (#616, #693). Its
 * properties and buildings do not change for whoever saw it, so a pull would
 * leave it out from then on without the device ever hearing of it. The
 * database writes a row for each such move, which lies in no area: every
 * device of the operator reads how many there were and the last one, and asks
 * for its places from the start once that changes. A record that is made
 * changes nothing here, so taking stock on site does not send every device
 * back to the start.
 */
export const placeMoves = pgTable(
  'place_moves',
  {
    id: primaryId<'place-move'>(),
    ...tenantColumn,
    kind: text('kind').notNull(),
    ...timestamps,
  },
  (table) => [
    // Written by the trigger on rooms, assets, buildings, properties and labels alone (`place_moved`), which
    // runs as the owner of the tables; the application reads its own tenant
    // and writes nothing, as in the change log.
    ...writtenByTriggerOnly(table.tenantId),
    unique('place_moves_tenant_id_key').on(table.tenantId, table.id),
    check(
      'place_moves_kind_known',
      sql`${table.kind} in ('room', 'asset', 'asset_kind', 'building', 'label', 'property')`,
    ),
    index('place_moves_tenant_idx').on(table.tenantId, table.createdAt),
  ],
)
