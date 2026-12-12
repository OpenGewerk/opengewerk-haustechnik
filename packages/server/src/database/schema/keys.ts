import {
  keyIssueLimits,
  type KeyIssueState,
  keyLimits,
  type KeyRecipientKind,
  type KeyReturnKind,
  longestSignaturePath,
} from '@opengewerk/haustechnik-domain'
import {
  labelCodeShaped,
  labelColumns,
  labelIsValid,
  primaryId,
  reference,
  syncColumns,
  tenantIsolation,
  timestamps,
} from '@opengewerk/platform-server'
import { memberships, tenantColumn } from '@opengewerk/platform-server/schema'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  date,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

import { withinAreas } from './areas.js'
import { contractors } from './contractors.js'
import { onNoAsset, withinLimits } from './limit-policies.js'
import { optionalTrimmed, properties, rooms, trimmed } from './locations.js'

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
 * A key of a locking system: its number, once among the keys of the system,
 * a removed one included, what it is called and whether it locks every room of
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
    ...syncColumns,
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
    ...syncColumns,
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
    ...syncColumns,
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

/** The shape `signaturePathIsValid` checks in `domain`, as for every signature. */
const signaturePath = (path: unknown) =>
  sql`${path} ~ '^(M[0-9]{1,4},[0-9]{1,4}(L[0-9]{1,4},[0-9]{1,4})*)+$'
    and char_length(${path}) <= ${sql.raw(String(longestSignaturePath))}`

/**
 * A copy handed out (#656, section 4.13 of the concept): to a person of the
 * operator or to a contractor, with the name of who takes it, a day to bring
 * it back if wanted, and the signature, taken in the office or on the device,
 * also without a network. Who handed it out is the person signed in, which
 * the server writes, and the receipt is frozen in `state` once the row is
 * written. Never changed; a trigger refuses a change but for the area that
 * follows the copy and the frozen receipt, written once. A copy has one
 * handing out open at a time.
 */
export const keyIssues = pgTable(
  'key_issues',
  {
    id: primaryId<'key-issue'>(),
    ...tenantColumn,
    copyId: reference<'key-copy'>('copy_id').notNull(),
    // The key of the copy, written by the database from it; it hangs on the
    // copy, not on the key, so no key of its own holds it.
    keyId: reference<'key'>('key_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    recipientKind: text('recipient_kind').$type<KeyRecipientKind>().notNull(),
    recipientUserId: text('recipient_user_id'),
    contractorId: reference<'contractor'>('contractor_id'),
    personName: text('person_name').notNull(),
    dueOn: date('due_on', { mode: 'string' }),
    path: text('path').notNull(),
    signedAt: timestamp('signed_at', { withTimezone: true }).notNull(),
    deviceInfo: text('device_info'),
    issuedBy: text('issued_by').notNull(),
    state: jsonb('state').$type<KeyIssueState>(),
    ...timestamps,
    ...syncColumns,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('key_issues_tenant_id_key').on(table.tenantId, table.id),
    unique('key_issues_area_key').on(table.tenantId, table.id, table.areaId),
    unique('key_issues_place').on(table.tenantId, table.id, table.propertyId),
    foreignKey({
      columns: [table.tenantId, table.copyId, table.areaId],
      foreignColumns: [keyCopies.tenantId, keyCopies.id, keyCopies.areaId],
      name: 'key_issues_follow_their_copy',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.copyId, table.propertyId],
      foreignColumns: [keyCopies.tenantId, keyCopies.id, keyCopies.propertyId],
      name: 'key_issues_at_the_property_of_their_copy',
    }).onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId, table.contractorId],
      foreignColumns: [contractors.tenantId, contractors.id],
      name: 'key_issues_to_a_contractor_here',
    }),
    foreignKey({
      columns: [table.tenantId, table.recipientUserId],
      foreignColumns: [memberships.tenantId, memberships.userId],
      name: 'key_issues_to_somebody_here',
    }),
    foreignKey({
      columns: [table.tenantId, table.issuedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
      name: 'key_issues_by_somebody_here',
    }),
    index('key_issues_copy_idx').on(table.tenantId, table.copyId),
    index('key_issues_recipient_idx').on(table.tenantId, table.recipientUserId),
    check(
      'key_issues_recipient_kind_shaped',
      sql`${table.recipientKind} in ('staff', 'contractor')`,
    ),
    // To a person of the operator or to a firm, and only to the one named.
    check(
      'key_issues_recipient_named',
      sql`(${table.recipientKind} = 'staff' and ${table.recipientUserId} is not null and ${table.contractorId} is null)
        or (${table.recipientKind} = 'contractor' and ${table.contractorId} is not null and ${table.recipientUserId} is null)`,
    ),
    check('key_issues_person_name_shaped', trimmed(table.personName, keyIssueLimits.personName)),
    check('key_issues_path_shaped', signaturePath(table.path)),
    check(
      'key_issues_device_info_shaped',
      optionalTrimmed(table.deviceInfo, keyIssueLimits.deviceInfo),
    ),
  ],
)

/**
 * The end of a handing out (#656): brought back, with the signature of who
 * takes it back, or lost, with the reason; one per handing out, written in
 * the office and never changed, and gone with its handing out when the
 * Leitung confirms the receipt is past its three years. A loss marks the copy lost and blocks its
 * label, in the same transaction.
 */
export const keyReturns = pgTable(
  'key_returns',
  {
    id: primaryId<'key-return'>(),
    ...tenantColumn,
    issueId: reference<'key-issue'>('issue_id').notNull(),
    // The copy of its handing out, written by the database from it.
    copyId: reference<'key-copy'>('copy_id').notNull(),
    propertyId: reference<'property'>('property_id').notNull(),
    areaId: reference<'area'>('area_id').notNull(),
    kind: text('kind').$type<KeyReturnKind>().notNull(),
    endedOn: date('ended_on', { mode: 'string' }).notNull(),
    path: text('path'),
    lostReason: text('lost_reason'),
    recordedBy: text('recorded_by').notNull(),
    ...timestamps,
    ...syncColumns,
  },
  (table) => [
    tenantIsolation(table.tenantId),
    withinAreas(),
    withinLimits(table.propertyId, onNoAsset()),
    unique('key_returns_tenant_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.issueId, table.areaId],
      foreignColumns: [keyIssues.tenantId, keyIssues.id, keyIssues.areaId],
      name: 'key_returns_follow_their_issue',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.tenantId, table.issueId, table.propertyId],
      foreignColumns: [keyIssues.tenantId, keyIssues.id, keyIssues.propertyId],
      name: 'key_returns_at_the_property_of_their_issue',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.tenantId, table.recordedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
      name: 'key_returns_by_somebody_here',
    }),
    uniqueIndex('key_returns_once').on(table.tenantId, table.issueId),
    check('key_returns_kind_shaped', sql`${table.kind} in ('returned', 'lost')`),
    // Back with a signature, or lost with a reason.
    check(
      'key_returns_signed_or_explained',
      sql`(${table.kind} = 'returned' and ${table.path} is not null and ${table.lostReason} is null)
        or (${table.kind} = 'lost' and ${table.path} is null and ${table.lostReason} is not null)`,
    ),
    check('key_returns_path_shaped', sql`${table.path} is null or (${signaturePath(table.path)})`),
    check(
      'key_returns_reason_shaped',
      optionalTrimmed(table.lostReason, keyIssueLimits.lostReason),
    ),
  ],
)
