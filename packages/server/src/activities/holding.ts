import { idArray, isUuid, type TenantTransaction } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'

/**
 * Holds activities until the transaction ends, before it writes anything
 * (#734): those named, and with a collective activity (#342) all of its
 * parts, whoever signs, plans or closes it. Always in one order, which a way
 * that holds more than one by itself follows: the collective activities
 * first, then the others, each by their ids.
 *
 * Every logged write takes the counter of the sync and the chain of the log.
 * A transaction that wrote first and came to an activity afterwards waited
 * for whoever held it, who waited for the counter in turn, and PostgreSQL
 * ended one of the two: the device or the office was asked to try again.
 *
 * With the lock an update takes, as the gate of the sync and a signature
 * take it. An id of no activity, and one the person may not change, holds
 * nothing: what is done to it says so.
 */
export async function holdActivities(tx: TenantTransaction, ids: readonly string[]): Promise<void> {
  const named = [...new Set(ids)].filter(isUuid)

  if (named.length === 0) {
    return
  }

  await tx.execute(sql`
    select id from activities
     where id = any(${idArray(named)}) or collective_id = any(${idArray(named)})
     order by collective_kind is null, id
       for no key update`)
}
