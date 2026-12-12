import { keyLimits } from '@opengewerk/haustechnik-domain'
import {
  labelCodeShaped,
  labelColumns,
  labelIsValid,
  primaryId,
  reference,
  tenantIsolation,
  timestamps,
} from '@opengewerk/platform-server'
import { tenantColumn } from '@opengewerk/platform-server/schema'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

import { withinAreas } from './areas.js'
import { onNoAsset, withinLimits } from './limit-policies.js'
import { properties, rooms } from './locations.js'

const deletedAt = () => timestamp('deleted_at', { withTimezone: true })

/**
 * The locking systems of the properties (#655, section 4.13 of the concept):
 * one belongs to exactly one property and stands in its area (decided on
 * 11.12.2026). Kept in the office, from the Objektleitung on (`key.write`).
 * Its keys, their rooms, their copies and the labels of the copies follow it
 * into another area, and a marked property marks its locking systems with it,
 * in every area.
 */
export const lockingSystems = pgTable(
  'locking_systems',
  {
    id: primaryId<'locking-system'>(),
    ...tenantColumn,
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('locking_systems_tenant_id_key').on(table.tenantId, table.id),
    // For the keys, which follow their system into its area and property.
    unique('locking_systems_area_key').on(table.tenantId, table.id, table.areaId),
    unique('locking_systems_place').on(table.tenantId, table.id, table.propertyId),
    // In the area of its property, and with it into another (ADR 0003).
    foreignKey({
      columns: [table.tenantId, table.propertyId, table.areaId],
      foreignColumns: [properties.tenantId, properties.id, properties.areaId],
      name: 'locking_systems_follow_their_property',
    }).onUpdate('cascade'),
    index('locking_systems_property_idx').on(table.tenantId, table.propertyId),
    check(
      'locking_systems_name_shaped',
      sql`char_length(btrim(${table.name})) between 1 and ${sql.raw(String(keyLimits.lockingSystemName))}`,
    ),
    check(
      'locking_systems_description_bounded',
      sql`${table.description} is null or char_length(${table.description}) <= ${sql.raw(String(keyLimits.lockingSystemDescription))}`,
    ),
  ],
)

/**
 * A key of a locking system: its number, once among the keys of the system
 * that are not removed, what it is called and whether it locks every room of
 * the property, as a master key does. Otherwise its rooms stand in
 * `key_rooms`.
 */
export const keys = pgTable(
  'keys',
  {
    id: primaryId<'key'>(),
    ...tenantColumn,
    lockingSystemId: reference<'locking-system'>('locking_system_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    number: text('number').notNull(),
    name: text('name').notNull(),
    locksEveryRoom: boolean('locks_every_room').notNull().default(false),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('keys_tenant_id_key').on(table.tenantId, table.id),
    unique('keys_area_key').on(table.tenantId, table.id, table.areaId),
    unique('keys_place').on(table.tenantId, table.id, table.propertyId),
    foreignKey({
      columns: [table.tenantId, table.lockingSystemId, table.areaId],
      foreignColumns: [lockingSystems.tenantId, lockingSystems.id, lockingSystems.areaId],
      name: 'keys_follow_their_system',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.lockingSystemId, table.propertyId],
      foreignColumns: [lockingSystems.tenantId, lockingSystems.id, lockingSystems.propertyId],
      name: 'keys_at_the_property_of_their_system',
    }).onUpdate('cascade'),
    // Once in the system for good, a removed key included: the number names
    // the copies, "T-03/2", on their labels and receipts.
    uniqueIndex('keys_number_once').on(
      table.tenantId,
      table.lockingSystemId,
      sql`lower(btrim(${table.number}))`,
    ),
    check(
      'keys_number_shaped',
      sql`char_length(btrim(${table.number})) between 1 and ${sql.raw(String(keyLimits.keyNumber))} and position('/' in ${table.number}) = 0`,
    ),
    check(
      'keys_name_shaped',
      sql`char_length(btrim(${table.name})) between 1 and ${sql.raw(String(keyLimits.keyName))}`,
    ),
  ],
)

/**
 * A room a key locks. The room is one of the property of the key; it may
 * stand in another area, in a building with an area of its own, and the row
 * stands in the area of its key. A list and not a record: changing what a
 * key locks deletes the rows of the rooms it no longer locks and adds the new
 * ones, and a removed key or room takes its rows along; the log keeps them.
 */
export const keyRooms = pgTable(
  'key_rooms',
  {
    id: primaryId<'key-room'>(),
    ...tenantColumn,
    keyId: reference<'key'>('key_id').notNull(),
    roomId: reference<'room'>('room_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    ...timestamps,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('key_rooms_tenant_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.keyId, table.areaId],
      foreignColumns: [keys.tenantId, keys.id, keys.areaId],
      name: 'key_rooms_follow_their_key',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.keyId, table.propertyId],
      foreignColumns: [keys.tenantId, keys.id, keys.propertyId],
      name: 'key_rooms_at_the_property_of_their_key',
    }).onUpdate('cascade'),
    // Not along with a building that moves to another property: the key
    // stays with its locking system, so the move is held up while the key
    // locks the room (#655). A row goes when the room is no longer chosen.
    foreignKey({
      columns: [table.tenantId, table.roomId, table.propertyId],
      foreignColumns: [rooms.tenantId, rooms.id, rooms.propertyId],
      name: 'key_rooms_at_a_room_of_their_property',
    }),
    uniqueIndex('key_rooms_once').on(table.tenantId, table.keyId, table.roomId),
    index('key_rooms_room_idx').on(table.tenantId, table.roomId),
  ],
)

/**
 * A copy of a key, with its own number among the copies of the key: "T-03/2".
 * Numbers are never taken twice, also not after a copy was lost. A copy that
 * is lost keeps its row with when and why; it is not deleted, and handing it
 * out is refused (#656).
 */
export const keyCopies = pgTable(
  'key_copies',
  {
    id: primaryId<'key-copy'>(),
    ...tenantColumn,
    keyId: reference<'key'>('key_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    number: integer('number').notNull(),
    lostAt: timestamp('lost_at', { withTimezone: true }),
    lostReason: text('lost_reason'),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('key_copies_tenant_id_key').on(table.tenantId, table.id),
    unique('key_copies_area_key').on(table.tenantId, table.id, table.areaId),
    unique('key_copies_place').on(table.tenantId, table.id, table.propertyId),
    unique('key_copies_number_once').on(table.tenantId, table.keyId, table.number),
    foreignKey({
      columns: [table.tenantId, table.keyId, table.areaId],
      foreignColumns: [keys.tenantId, keys.id, keys.areaId],
      name: 'key_copies_follow_their_key',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.keyId, table.propertyId],
      foreignColumns: [keys.tenantId, keys.id, keys.propertyId],
      name: 'key_copies_at_the_property_of_their_key',
    }).onUpdate('cascade'),
    check(
      'key_copies_number_shaped',
      sql`${table.number} between 1 and ${sql.raw(String(keyLimits.copyNumber))}`,
    ),
    // Lost with a reason, or not lost at all.
    check(
      'key_copies_lost_with_a_reason',
      sql`(${table.lostAt} is null) = (${table.lostReason} is null) and (${table.lostReason} is null or char_length(btrim(${table.lostReason})) between 1 and ${sql.raw(String(keyLimits.lostReason))})`,
    ),
  ],
)

/**
 * The label on a copy (#655), printed like the labels of the shelves (#326):
 * so that a copy is found on site by a scan. One that still opens something
 * per copy; it follows its copy into another area.
 */
export const keyCopyLabels = pgTable(
  'key_copy_labels',
  {
    id: primaryId<'key-copy-label'>(),
    ...tenantColumn,
    copyId: reference<'key-copy'>('copy_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    ...labelColumns(),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('key_copy_labels_tenant_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.copyId, table.areaId],
      foreignColumns: [keyCopies.tenantId, keyCopies.id, keyCopies.areaId],
      name: 'key_copy_labels_follow_their_copy',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.copyId, table.propertyId],
      foreignColumns: [keyCopies.tenantId, keyCopies.id, keyCopies.propertyId],
      name: 'key_copy_labels_at_the_property_of_their_copy',
    }).onUpdate('cascade'),
    uniqueIndex('key_copy_labels_code_once').on(table.code),
    uniqueIndex('key_copy_labels_one_valid_per_copy')
      .on(table.tenantId, table.copyId)
      .where(labelIsValid(table.blockedAt, table.deletedAt)),
    labelCodeShaped('key_copy_labels_code_shaped', table.code),
  ],
)
