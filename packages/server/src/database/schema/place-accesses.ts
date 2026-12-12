import { accessDesignationMaxLength, accessHintMaxLength } from '@opengewerk/haustechnik-domain'
import {
  primaryId,
  reference,
  syncColumns,
  tenantIsolation,
  timestamps,
} from '@opengewerk/platform-server'
import { memberships, tenantColumn } from '@opengewerk/platform-server/schema'
import { sql } from 'drizzle-orm'
import { check, foreignKey, index, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core'

import { areaFromPropertyColumn, areaFromTheProperty, withinAreas } from './areas.js'
import { onNoAsset, withinLimits } from './limit-policies.js'
import { properties, rooms } from './locations.js'

/**
 * The ways into a property or a room of it (#654, sections 4.1 and 4.13 of
 * the concept): the key safe in the yard, the code of the alarm, the lock of
 * the server room. What each opens and a hint stand here and in the change
 * log; the value does not. It is sealed in `secrets` under the purpose
 * `place_access` and the id of this row, with the building block of the
 * foundation (`accessValues`), and `value_set_at` is all the log learns of it:
 * that it was set, and when. The database sets that moment, a millisecond at
 * least after the one before, so that the delivery to a device tells every
 * value from the one before it.
 *
 * Kept in the office at the routes of the property, with `code.write`; a
 * device reads the rows and writes none. Which device gets which value, the
 * pull decides (`sync/place-accesses.ts`). In the areas of the property, or of
 * the building of its room (ADR 0003); outside every limit of an access from
 * outside (#339). Deleting marks the row and forgets the sealed value at once,
 * and a property or a room that is marked takes its ways in along.
 */
export const placeAccesses = pgTable(
  'place_accesses',
  {
    id: primaryId<'place-access'>(),
    ...tenantColumn,
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    areaFromPropertyId: areaFromPropertyColumn(),
    roomId: reference<'room'>('room_id'),
    designation: text('designation').notNull(),
    hint: text('hint'),
    valueSetAt: timestamp('value_set_at', { withTimezone: true }),
    ...timestamps,
    ...syncColumns,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('place_accesses_tenant_id_key').on(table.tenantId, table.id),
    // For the rows of a showing and a delivery, which follow the access.
    unique('place_accesses_area_key').on(table.tenantId, table.id, table.areaId),
    unique('place_accesses_place').on(table.tenantId, table.id, table.propertyId),
    // The area of what the row hangs on (ADR 0003, addendum of #306).
    foreignKey({
      columns: [table.tenantId, table.roomId, table.areaId],
      foreignColumns: [rooms.tenantId, rooms.id, rooms.areaId],
      name: 'place_accesses_follow_their_room',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.areaFromPropertyId, table.areaId],
      foreignColumns: [properties.tenantId, properties.id, properties.areaId],
      name: 'place_accesses_follow_their_property',
    }).onUpdate('cascade'),
    areaFromTheProperty('place_accesses_area_from_the_property', table, [table.roomId]),
    foreignKey({
      columns: [table.tenantId, table.roomId, table.propertyId],
      foreignColumns: [rooms.tenantId, rooms.id, rooms.propertyId],
      name: 'place_accesses_at_a_room_of_their_property',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
      name: 'place_accesses_of_a_property',
    }).onUpdate('cascade'),
    index('place_accesses_property_idx').on(table.tenantId, table.propertyId),
    index('place_accesses_room_idx').on(table.tenantId, table.roomId),
    // What `accessProblem` asks before anything reaches this table.
    check(
      'place_accesses_designation_shaped',
      sql`char_length(btrim(${table.designation})) between 1 and ${sql.raw(String(accessDesignationMaxLength))}`,
    ),
    check(
      'place_accesses_hint_bounded',
      sql`${table.hint} is null or char_length(${table.hint}) <= ${sql.raw(String(accessHintMaxLength))}`,
    ),
  ],
)

/**
 * Every time the value of an access was shown (#654), one row each: on the
 * device of somebody on site, written through the outbox and so also without
 * a network, or by the route that hands the value to the office. Who it was
 * the database writes from the request, and the row is never changed. Its
 * place follows the access. A year after it reached the server it goes, by
 * the clock of the server, with the pass of the deadlines (decided on
 * 11.12.2026).
 */
export const placeAccessReveals = pgTable(
  'place_access_reveals',
  {
    id: primaryId<'place-access-reveal'>(),
    ...tenantColumn,
    accessId: reference<'place-access'>('access_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    userId: text('user_id').notNull(),
    revealedAt: timestamp('revealed_at', { withTimezone: true }).notNull(),
    // Which value was shown, by when it was set: the route writes the one it
    // opened, a device the one it held.
    valueSetAt: timestamp('value_set_at', { withTimezone: true }),
    ...timestamps,
    ...syncColumns,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    foreignKey({
      columns: [table.tenantId, table.accessId, table.areaId],
      foreignColumns: [placeAccesses.tenantId, placeAccesses.id, placeAccesses.areaId],
      name: 'place_access_reveals_follow_their_access',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.accessId, table.propertyId],
      foreignColumns: [placeAccesses.tenantId, placeAccesses.id, placeAccesses.propertyId],
      name: 'place_access_reveals_at_their_property',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.userId],
      foreignColumns: [memberships.tenantId, memberships.userId],
      name: 'place_access_reveals_person_works_here',
    }).onDelete('restrict'),
    index('place_access_reveals_access_idx').on(table.tenantId, table.accessId),
    index('place_access_reveals_person_idx').on(table.tenantId, table.userId),
    index('place_access_reveals_revealed_idx').on(table.tenantId, table.revealedAt),
  ],
)

/**
 * Which device got which value of which access, for which person (#654): a
 * row the first time a pull hands that value to that device, never changed
 * after. A showing written on a device is taken only for a value that device
 * got this way (`accessDelivery` of the foundation), whatever became of the
 * work at the property since. Written by the pull and by nothing else, not in
 * the sync. Its place follows the access.
 */
export const placeAccessDeliveries = pgTable(
  'place_access_deliveries',
  {
    id: primaryId<'place-access-delivery'>(),
    ...tenantColumn,
    accessId: reference<'place-access'>('access_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    userId: text('user_id').notNull(),
    deviceId: text('device_id').notNull(),
    valueSetAt: timestamp('value_set_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    // The key the delivery of the foundation writes against, and nothing else.
    unique('place_access_deliveries_once').on(
      table.tenantId,
      table.accessId,
      table.userId,
      table.deviceId,
      table.valueSetAt,
    ),
    foreignKey({
      columns: [table.tenantId, table.accessId, table.areaId],
      foreignColumns: [placeAccesses.tenantId, placeAccesses.id, placeAccesses.areaId],
      name: 'place_access_deliveries_follow_their_access',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.accessId, table.propertyId],
      foreignColumns: [placeAccesses.tenantId, placeAccesses.id, placeAccesses.propertyId],
      name: 'place_access_deliveries_at_their_property',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.userId],
      foreignColumns: [memberships.tenantId, memberships.userId],
      name: 'place_access_deliveries_person_works_here',
    }).onDelete('restrict'),
    index('place_access_deliveries_person_idx').on(table.tenantId, table.userId),
  ],
)
