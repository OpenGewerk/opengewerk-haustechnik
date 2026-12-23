import type { Actor, Database, TenantTransaction } from '@opengewerk/platform-server'
import { auditChains } from '@opengewerk/platform-server/schema'

import { dayInGermany } from '../today.js'

/**
 * What a plan stands on: how far the change log of the tenant has come, which
 * every change to what a plan reads moves, and the day it is, which says what
 * has ended.
 */
async function groundOf(tx: TenantTransaction): Promise<string> {
  const [chain] = await tx.select({ next: auditChains.nextSequence }).from(auditChains)

  return `${dayInGermany()} ${String(chain?.next)}`
}

/**
 * Takes a table over by a plan worked out before the tenant is held (#739).
 *
 * Working the plan out reads whatever the tenant has and holds every line
 * against it, and a change that waits for the import waits for that as well.
 * So the plan is made first, where nobody waits for it, and a table that is
 * refused holds nobody up at all. Once the import holds the tenant, the plan
 * still stands where the change log has not moved since, on the same day:
 * everything a plan reads is in the log, and whoever changed something
 * meanwhile moved it. Otherwise the plan is made once more, as it always was,
 * under the locks.
 */
export async function takenOver<Plan, Result>(
  database: Database,
  actor: Actor,
  planned: (tx: TenantTransaction) => Promise<Plan>,
  write: (tx: TenantTransaction, plan: Plan) => Promise<Result>,
): Promise<Result> {
  const ahead = await database.readingTenant(actor, async (tx) => ({
    ground: await groundOf(tx),
    plan: await planned(tx),
  }))

  return database.forTenant(actor, async (tx) =>
    write(tx, (await groundOf(tx)) === ahead.ground ? ahead.plan : await planned(tx)),
  )
}
