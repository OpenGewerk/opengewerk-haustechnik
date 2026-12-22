import type { RecordRetentionKind, TenantId } from '@opengewerk/haustechnik-domain'
import type { Database, TenantTransaction } from '@opengewerk/platform-server'
import { type SQL, sql } from 'drizzle-orm'

import { asTheDeadlineRun, inEveryArea } from '../database/every-area.js'
import {
  placeAccessDeliveries,
  placeAccessReveals,
  retentionRemovals,
  tasks,
} from '../database/schema/index.js'

/** The kinds that go without a confirmation, and how many of each went. */
export type Removed = Readonly<
  Record<
    Extract<RecordRetentionKind, 'task' | 'reading_person' | 'booking_person' | 'access_reveal'>,
    number
  >
>

/** What goes, by its table: what its retention has ended for. */
const ended = {
  tasks: sql`${tasks.status} = 'done'
             and public.record_retention_ended('task', coalesce(${tasks.doneOn}, (${tasks.updatedAt} at time zone 'Europe/Berlin')::date))`,
  readings: sql`recorded_by is not null
                and public.record_retention_ended('reading_person', read_on)`,
  bookings: sql`booked_by is not null
                and public.record_retention_ended('booking_person', (booked_at at time zone 'Europe/Berlin')::date)`,
  materials: sql`taken_by is not null
                 and public.record_retention_ended('booking_person', (taken_at at time zone 'Europe/Berlin')::date)`,
  reveals: sql`public.record_retention_ended('access_reveal', (${placeAccessReveals.createdAt} at time zone 'Europe/Berlin')::date)`,
  deliveries: sql`public.record_retention_ended('access_reveal', (${placeAccessDeliveries.createdAt} at time zone 'Europe/Berlin')::date)
                  and not exists (select 1 from place_accesses a
                                   where a.id = ${placeAccessDeliveries.accessId}
                                     and a.deleted_at is null
                                     and a.value_set_at = ${placeAccessDeliveries.valueSetAt})`,
} as const

/** Whether anything goes. */
async function anythingEnded(tx: TenantTransaction): Promise<boolean> {
  const { rows } = await tx.execute<{ anything: boolean }>(sql`
    select exists (select 1 from ${tasks} where ${ended.tasks})
        or exists (select 1 from meter_readings where ${ended.readings})
        or exists (select 1 from stock_movements where ${ended.bookings})
        or exists (select 1 from work_order_materials where ${ended.materials})
        or exists (select 1 from ${placeAccessReveals} where ${ended.reveals})
        or exists (select 1 from ${placeAccessDeliveries} where ${ended.deliveries}) as anything`)

  return rows[0]?.anything === true
}

/** How many rows a statement that returns its rows touched. */
async function touched(tx: TenantTransaction, statement: SQL): Promise<number> {
  const { rows } = await tx.execute(statement)

  return rows.length
}

/**
 * What goes without a confirmation once its retention has ended (#412,
 * section 2.6 of the concept, decided on 21.10.2026): a task a year after it
 * was done, and the person at a meter reading, at a booking in a store and at
 * the material taken for a work order three years after it, an operator's
 * longer years counting. The reading, the booking and the material stay.
 * A showing of a code goes a year after it reached the server, by its clock
 * and not by that of a device that may be wrong (#654, decided on
 * 11.12.2026). Which device got which code goes a year after it got it, but
 * not while the code still holds: a device may hold it that long, and a
 * showing it makes without a network is taken only against that delivery.
 *
 * Runs after the pass of the deadlines, for nobody, in every area and as that
 * pass, which the database asks for (#542). The
 * database counts each end itself (`record_retention_ended`) and refuses the
 * same statements on every other way, for somebody, or before the end; the
 * conditions here only pick what it lets through. What went is written as a
 * count per kind, nothing of what it was.
 *
 * Asks first whether anything goes, and holds nobody for it (#736): the pass
 * comes every minute, looks through every reading, booking and material, and
 * hardly ever finds something.
 */
export async function removeAfterRetention(
  database: Database,
  tenantId: TenantId,
): Promise<Removed> {
  const actor = { tenantId, reason: 'retention.removal' }

  if (!(await inEveryArea(database, actor, anythingEnded))) {
    return { task: 0, reading_person: 0, booking_person: 0, access_reveal: 0 }
  }

  return asTheDeadlineRun(database, actor, async (tx) => {
    const removed: Removed = {
      task: (await tx.delete(tasks).where(ended.tasks).returning({ id: tasks.id })).length,
      reading_person: await touched(
        tx,
        sql`update meter_readings set recorded_by = null where ${ended.readings} returning id`,
      ),
      booking_person:
        (await touched(
          tx,
          sql`update stock_movements set booked_by = null where ${ended.bookings} returning id`,
        )) +
        (await touched(
          tx,
          sql`update work_order_materials set taken_by = null where ${ended.materials} returning id`,
        )),
      access_reveal:
        (
          await tx
            .delete(placeAccessReveals)
            .where(ended.reveals)
            .returning({ id: placeAccessReveals.id })
        ).length +
        (
          await tx
            .delete(placeAccessDeliveries)
            .where(ended.deliveries)
            .returning({ id: placeAccessDeliveries.id })
        ).length,
    }
    const counted = Object.entries(removed).filter(([, count]) => count > 0)

    if (counted.length > 0) {
      await tx
        .insert(retentionRemovals)
        .values(counted.map(([kind, count]) => ({ tenantId, kind, removedCount: count })))
    }

    return removed
  })
}
