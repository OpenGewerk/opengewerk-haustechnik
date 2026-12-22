import { type Operation, syncPolicies } from '@opengewerk/haustechnik-domain'
import { idArray, isUuid, type TenantTransaction } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'

import { holdActivities } from '../activities/holding.js'

/** The fields by which a record names the activity it is made in. */
const namesAnActivity: readonly string[] = ['activityId', 'foundInActivityId']

/** The records a device changes after they were made and that hang on an activity. */
const changedInAnActivity = Object.entries(syncPolicies)
  .filter(([, policy]) => policy.gateFrom?.entity === 'activities' && policy.change === 'merge')
  .map(([entity]) => entity)

/**
 * Holds every activity a transmission is about before its first operation
 * writes anything (#734), in the order the office holds them in: the
 * activities it changes, those a record is made in, and those the records
 * hang on that it changes, a result or an answer. A device sends the asset
 * first and its collective activity after it, or the last results and then
 * the one signature, and came to the second holding the counter of the sync.
 *
 * Held also where the sender does not see an activity: that is asked after
 * this, by each operation, and an activity is held for this transmission
 * alone and only where the person may change it.
 */
export async function holdTheirActivities({
  tx,
  operations,
}: {
  readonly tx: TenantTransaction
  readonly operations: readonly Operation[]
}): Promise<void> {
  const ids = operations.flatMap((operation) => [
    ...(operation.entity === 'activities' ? [operation.recordId] : []),
    // One for each field: a change that repeats a field is refused after this,
    // and a list as long as its body would be more than a statement takes.
    ...namesAnActivity
      .map((field) => operation.patches.find((patch) => patch.field === field)?.to)
      .filter((to): to is string => typeof to === 'string'),
  ])

  for (const entity of changedInAnActivity) {
    const changed = operations
      .filter((operation) => operation.entity === entity && operation.kind !== 'create')
      .map((operation) => operation.recordId)
      .filter(isUuid)

    if (changed.length > 0) {
      const { rows } = await tx.execute<{ activity_id: string }>(
        sql`select activity_id from ${sql.identifier(entity)} where id = any(${idArray(changed)})`,
      )

      ids.push(...rows.map((row) => row.activity_id))
    }
  }

  await holdActivities(tx, ids)
}
