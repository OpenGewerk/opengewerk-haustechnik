import {
  type Actor,
  type Database,
  holdTenantWrites,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'

/**
 * The work of a background run inside one tenant, in every area of it.
 *
 * A transaction without a person sees no row with a place (ADR 0003, point
 * 10): the functions behind the policy read the areas of the person, and
 * there is none. A run that works for nobody, the deadlines, the reminders,
 * says that it needs every area, here or, in a run of the foundation, with
 * `openEveryArea`. No route calls either: a route works for the person who
 * asked, and sees what they see.
 * A test of this package holds the list of the files that may.
 */
export function inEveryArea<Result>(
  database: Database,
  actor: Actor,
  work: (tx: TenantTransaction) => Promise<Result>,
): Promise<Result> {
  return database.forTenant(actor, async (tx) => {
    await openEveryArea(tx)

    return work(tx)
  })
}

/**
 * The same for a run of the foundation, which opens its transactions itself and
 * asks the application what to do first in each: the one that takes what nobody
 * filed (#776). Without it, it sees no row that names a file and takes every old
 * one for unfiled, under the lock of the tenant; only the keys keep them then.
 */
export async function openEveryArea(tx: TenantTransaction): Promise<void> {
  // Local to the transaction, like the tenant the foundation sets: the
  // connection goes back to the pool without it.
  await tx.execute(sql`select set_config('app.all_areas', 'on', true)`)
}

/**
 * The pass of the deadlines that removes what has passed its own retention
 * (#412), in every area, and saying that it is that pass (#542): the database
 * lets a done task go and a person at a reading, a booking or a material
 * become nobody only for the transaction that says so, without a person, and
 * no longer for any transaction that merely has none. It holds the tenant
 * before the rows it removes, as every request that changes something does
 * (#736, `tenantFirst`). No route calls it, and a test of this package holds
 * the files that do.
 */
export function asTheDeadlineRun<Result>(
  database: Database,
  actor: Actor,
  work: (tx: TenantTransaction) => Promise<Result>,
): Promise<Result> {
  return inEveryArea(database, actor, async (tx) => {
    await tx.execute(sql`select set_config('app.deadline_run', 'on', true)`)
    await holdTenantWrites(tx)

    return work(tx)
  })
}
