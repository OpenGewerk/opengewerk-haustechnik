import { type Identity, isAllowed } from '@opengewerk/haustechnik-domain'
import {
  accessDelivery,
  accessValues,
  type FoundIdentity,
  type SyncCheck,
  type SyncInsert,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'

import { placeAccessDeliveries, placeAccesses } from '../database/schema/index.js'
import { secretsOfOperators } from '../secrets/store.js'

type Check = SyncCheck<FoundIdentity<Identity>>

/**
 * The sealed values of the ways into a property or a room (#654), with the
 * building block of the foundation: kept in the secrets of the operator under
 * the purpose `place_access` and the id of the access.
 */
export const placeAccessValues = accessValues(secretsOfOperators, 'place_access')

/**
 * What a device learns of the value of each way in, and which value it gets:
 * the building block of the foundation, told that a row names its place by
 * its property and a showing its access by `accessId`.
 */
export const placeAccessDelivery = accessDelivery({
  entity: 'place_accesses',
  placeField: 'propertyId',
  accessField: 'accessId',
  accesses: {
    table: placeAccesses,
    id: placeAccesses.id,
    valueSetAt: placeAccesses.valueSetAt,
  },
  deliveries: {
    table: placeAccessDeliveries,
    tenantId: placeAccessDeliveries.tenantId,
    accessId: placeAccessDeliveries.accessId,
    userId: placeAccessDeliveries.userId,
    deviceId: placeAccessDeliveries.deviceId,
    valueSetAt: placeAccessDeliveries.valueSetAt,
  },
  values: placeAccessValues,
})

/**
 * The properties where the person has open work, whose ways in their device
 * holds with the value (decided on 11.12.2026): a round, an inspection, a
 * work order or any other activity that is open or begun, and either theirs,
 * as the one responsible, the one doing it or one working on the order, or
 * nobody's yet, neither with a person nor with anybody working on it, nor
 * given to a contractor, as every device of the area holds it. One that is done, or that went to
 * somebody else, takes the value off the device with the next exchange. Only
 * properties with a way in that has a code count: work elsewhere changes
 * nothing a device holds, and the narrowing of the ways in stays as it is.
 */
export async function propertiesWithOpenWork(
  tx: TenantTransaction,
  userId: string,
): Promise<ReadonlySet<string>> {
  const { rows } = await tx.execute<{ property_id: string }>(sql`
    select distinct property_id from activities
     where deleted_at is null
       and property_id in (select a.property_id from place_accesses a
                            where a.deleted_at is null and a.value_set_at is not null)
       and status in ('open', 'started')
       and (responsible_user_id = ${userId} or performer_user_id = ${userId}
            or (responsible_user_id is null and performer_user_id is null
                and coalesce(performer::text, 'own_staff') <> 'contractor'
                and not exists (select 1 from work_order_participants p
                                 where p.activity_id = activities.id and p.deleted_at is null))
            or id = any(array(select activity_id from work_order_participants
                               where user_id = ${userId} and deleted_at is null)))`)

  return new Set(rows.map((row) => row.property_id))
}

/**
 * A showing names a value its device can have shown (#654): whoever keeps the
 * ways in sees any at the route, anybody else only a value a pull once handed
 * that very device (`place_access_deliveries`). Any other would be a trace of
 * something that never was.
 */
export const revealedOnSite: Check = async ({ tx, operation, values, sender }) => {
  // Out of sight, the function of the database asks it (`writtenOutOfSight`).
  if (
    operation.entity !== 'place_access_reveals' ||
    operation.kind !== 'create' ||
    outOfSight(values)
  ) {
    return null
  }

  const refusal = await placeAccessDelivery.refusal(
    tx,
    sender,
    values,
    isAllowed(sender, 'code.write'),
  )

  return refusal ? { kind: 'conflict', reason: refusal.reason, fields: refusal.fields } : null
}

/** Whether the access of a showing is out of the sight of its person now: its place is left open (`revealPlace`). */
function outOfSight(values: Readonly<Record<string, unknown>>): boolean {
  return values['propertyId'] === undefined || values['areaId'] === undefined
}

/**
 * A showing whose access the person no longer sees (#702), written by the
 * function of the database that takes person and device from the session and
 * writes the trace only where a pull handed that very device that very value.
 * Every other showing, and every other operation, the sync writes as always.
 */
export const writtenOutOfSight = async (
  { tx, operation, values }: Parameters<Check>[0],
  recordId: string,
): Promise<SyncInsert> => {
  if (
    operation.entity !== 'place_access_reveals' ||
    operation.kind !== 'create' ||
    !outOfSight(values)
  ) {
    return undefined
  }

  const shown = values['revealedAt']
  const valueSet = values['valueSetAt']
  const asTime = (value: unknown) =>
    value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null
  const { rows } = await tx.execute<{ answer: string }>(sql`
    select code_shown_out_of_sight(
      ${recordId}::uuid,
      ${values['accessId'] as string}::uuid,
      ${asTime(shown)}::timestamptz,
      ${asTime(valueSet)}::timestamptz
    ) as answer`)
  const answer = rows[0]?.answer

  return answer === 'written' || answer === 'taken'
    ? answer
    : { kind: 'conflict', reason: 'record_missing', fields: ['accessId', 'valueSetAt'] }
}
