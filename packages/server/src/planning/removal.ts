import type { IsoDate, TenantId } from '@opengewerk/haustechnik-domain'
import type { Database } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'

import { asTheDeadlineRun, inEveryArea } from '../database/every-area.js'
import { unavailabilities } from '../database/schema/index.js'

/**
 * Entries of "nicht verfügbar" whose last day is ninety days past or more
 * go (#658): the board needs no history of absences. On the pass of the
 * deadlines, which works for nobody. Asked first, without the locks of the
 * tenant (#739): on most passes nothing goes, and nobody waits for that.
 */
export async function removePastUnavailabilities(
  database: Database,
  tenantId: TenantId,
  today: IsoDate,
): Promise<number> {
  const actor = { tenantId, reason: 'retention.removal' }
  const past = sql`${unavailabilities.endsOn} <= ${today}::date - 90`
  const found = await inEveryArea(database, actor, (tx) =>
    tx.select({ id: unavailabilities.id }).from(unavailabilities).where(past).limit(1),
  )

  if (found.length === 0) {
    return 0
  }

  return asTheDeadlineRun(database, actor, async (tx) => {
    const gone = await tx
      .delete(unavailabilities)
      .where(past)
      .returning({ id: unavailabilities.id })

    return gone.length
  })
}
