import type { IsoDate, TenantId } from '@opengewerk/haustechnik-domain'
import type { Database } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'

import { asTheDeadlineRun } from '../database/every-area.js'
import { unavailabilities } from '../database/schema/index.js'

/**
 * Entries of "nicht verfügbar" whose last day is more than ninety days past
 * go (#658): the board needs no history of absences. On the pass of the
 * deadlines, which works for nobody.
 */
export function removePastUnavailabilities(
  database: Database,
  tenantId: TenantId,
  today: IsoDate,
): Promise<number> {
  return asTheDeadlineRun(database, { tenantId, reason: 'retention.removal' }, async (tx) => {
    const gone = await tx
      .delete(unavailabilities)
      .where(sql`${unavailabilities.endsOn} < ${today}::date - 90`)
      .returning({ id: unavailabilities.id })

    return gone.length
  })
}
