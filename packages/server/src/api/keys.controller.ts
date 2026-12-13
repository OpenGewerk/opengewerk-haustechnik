import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common'
import {
  byNameIn,
  byNumberIn,
  distinctRoomTitles,
  type HandedOut,
  type Key,
  type KeyCopyEntry,
  keyCopiesProblem,
  keyCopyName,
  keyIssueOverdue,
  keyLimits,
  type KeyEntry,
  type KeyId,
  type KeyPage,
  everyRoomHeld,
  keyProblem,
  type KeyRoomName,
  type LockingSystem,
  type LockingSystemEntry,
  type LockingSystemId,
  type LockingSystemPage,
  lockingSystemProblem,
  type Property,
  type PropertyId,
  roomTitle,
  type RoomId,
} from '@opengewerk/haustechnik-domain'
import {
  CurrentIdentity,
  Database,
  isUniqueViolation,
  isUuid,
  pick,
  tableAnswer,
  tableFormatOf,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { and, count, desc, eq, inArray, isNull, max, sql, type SQL } from 'drizzle-orm'

import {
  buildings,
  contractors,
  floors,
  keyCopies,
  keyCopyLabels,
  keyIssues,
  keyReturns,
  keyRooms,
  keys,
  lockingSystems,
  properties,
  rooms,
} from '../database/schema/index.js'
import { dayInGermany } from '../today.js'
import { RequiresPermission } from './authorization.js'
import { type Asking, refuseOutsideItsArea } from './places.js'

// The locking systems of the properties (#655, section 4.13 of the concept):
// each of exactly one property, its keys with a number and the rooms each locks, and the
// copies of a key, each with a number of its own. Read by whoever may read
// the keys (`key.read`), kept by whoever may keep them (`key.write`, from the
// Objektleitung on), both in the own areas, which the database decides. Kept
// in the office only and with a connection; nothing of it goes to a device
// before #656.

const missingProperty = 'Diese Liegenschaft gibt es nicht oder nicht mehr.'
const missingSystem = 'Diese Schließanlage gibt es nicht oder nicht mehr.'
const missingKey = 'Diesen Schlüssel gibt es nicht oder nicht mehr.'
const missingCopy = 'Dieses Exemplar gibt es nicht oder nicht mehr.'
const missingRoom = 'Einen der Räume gibt es an der Liegenschaft nicht oder nicht mehr.'
const numberTaken =
  'Diese Nummer trägt schon ein Schlüssel der Schließanlage, oder ein entfernter trug sie; sie bleibt vergeben.'
const copiesMeanwhile =
  'Währenddessen hat jemand anderes Exemplare angelegt. Bitte noch einmal versuchen.'

/** Text, a sentence for anything else, null for an empty one where `empty` allows it. */
function textOf(name: string, value: unknown, empty: 'null' | 'kept'): string | null | undefined {
  if (value === undefined) {
    return undefined
  }

  if (value === null) {
    return empty === 'null' ? null : ''
  }

  if (typeof value !== 'string') {
    throw new BadRequestException(`${name} ist Text.`)
  }

  const trimmed = value.trim()

  return trimmed === '' && empty === 'null' ? null : trimmed
}

/** What a form of a locking system sends, checked for its shape. */
function systemFrom(body: unknown) {
  const said = pick(body, ['propertyId', 'name', 'description'] as const)

  if (said.propertyId !== undefined && typeof said.propertyId !== 'string') {
    throw new BadRequestException('propertyId ist die Kennung der Liegenschaft.')
  }

  return {
    propertyId: said.propertyId as string | undefined,
    name: textOf('name', said.name, 'kept'),
    description: textOf('description', said.description, 'null'),
  }
}

/** What a form of a key sends, checked for its shape. */
function keyFrom(body: unknown) {
  const said = pick(body, ['number', 'name', 'locksEveryRoom', 'roomIds', 'copies'] as const)

  if (said.locksEveryRoom !== undefined && typeof said.locksEveryRoom !== 'boolean') {
    throw new BadRequestException('locksEveryRoom ist wahr oder falsch.')
  }

  if (
    said.roomIds !== undefined &&
    (!Array.isArray(said.roomIds) || said.roomIds.some((id) => typeof id !== 'string'))
  ) {
    throw new BadRequestException('roomIds ist eine Liste von Kennungen.')
  }

  if (said.copies !== undefined && typeof said.copies !== 'number') {
    throw new BadRequestException('copies ist eine Zahl.')
  }

  return {
    number: textOf('number', said.number, 'kept'),
    name: textOf('name', said.name, 'kept'),
    locksEveryRoom: said.locksEveryRoom as boolean | undefined,
    roomIds:
      said.roomIds === undefined ? undefined : [...new Set(said.roomIds as readonly string[])],
    copies: said.copies as number | undefined,
  }
}

/** A row without the moment of its last change, which stays on the server (#157). */
function handedOut<Row extends { readonly updatedAt: Date }>(row: Row): Omit<Row, 'updatedAt'> {
  const { updatedAt: _left, ...rest } = row

  return rest
}

/** Says a problem of the rules as the answer of the route. */
function refuseProblem(problem: string | null): void {
  if (problem !== null) {
    throw new UnprocessableEntityException(problem)
  }
}

/**
 * The property, there for the person asking and in their own area, held
 * until the change is written: a move of the property to another area or its
 * removal waits for the change, or the change for it. The property is locked
 * before its locking system, as removing it does (the property, then its
 * systems by trigger), so the two never wait on each other the other way
 * round. Asked again under the lock, where the area may have changed.
 */
async function heldProperty(tx: TenantTransaction, propertyId: string): Promise<Property> {
  if (!isUuid(propertyId)) {
    throw new NotFoundException(missingProperty)
  }

  const read = () =>
    tx
      .select()
      .from(properties)
      .where(and(eq(properties.id, propertyId as PropertyId), isNull(properties.deletedAt)))

  const [seen] = await read()

  if (seen === undefined) {
    throw new NotFoundException(missingProperty)
  }

  await refuseOutsideItsArea(tx, seen as Property)

  const [held] = await read().for('share')

  if (held === undefined) {
    throw new NotFoundException(missingProperty)
  }

  await refuseOutsideItsArea(tx, held as Property)

  return held as Property
}

/** A locking system that is there for the person asking, or the sentence that it is not. */
async function systemOf(tx: TenantTransaction, id: string) {
  if (!isUuid(id)) {
    throw new NotFoundException(missingSystem)
  }

  const [system] = await tx
    .select()
    .from(lockingSystems)
    .where(and(eq(lockingSystems.id, id as LockingSystemId), isNull(lockingSystems.deletedAt)))

  if (system === undefined) {
    throw new NotFoundException(missingSystem)
  }

  return system
}

/** The locking system to change, held after its property, which `heldProperty` holds first. */
async function heldSystem(tx: TenantTransaction, id: string, lock: 'share' | 'no key update') {
  const seen = await systemOf(tx, id)

  await heldProperty(tx, seen.propertyId)

  const [held] = await tx
    .select()
    .from(lockingSystems)
    .where(and(eq(lockingSystems.id, seen.id), isNull(lockingSystems.deletedAt)))
    .for(lock)

  if (held === undefined) {
    throw new NotFoundException(missingSystem)
  }

  return held
}

/** A key that is there for the person asking, or the sentence that it is not. */
async function keyOf(tx: TenantTransaction, id: string) {
  if (!isUuid(id)) {
    throw new NotFoundException(missingKey)
  }

  const [key] = await tx
    .select()
    .from(keys)
    .where(and(eq(keys.id, id as KeyId), isNull(keys.deletedAt)))

  if (key === undefined) {
    throw new NotFoundException(missingKey)
  }

  return key
}

/** The key to change, held after its property and its system, in that order. */
export async function heldKey(tx: TenantTransaction, id: string) {
  const seen = await keyOf(tx, id)

  await heldSystem(tx, seen.lockingSystemId, 'share')

  const [held] = await tx
    .select()
    .from(keys)
    .where(and(eq(keys.id, seen.id), isNull(keys.deletedAt)))
    .for('no key update')

  if (held === undefined) {
    throw new NotFoundException(missingKey)
  }

  return held
}

/**
 * The rooms a form names, each a room of the property that the person asking
 * sees, held until the key is written: a room removed meanwhile would
 * otherwise stand in the list of a key.
 */
async function roomsAt(
  tx: TenantTransaction,
  propertyId: PropertyId,
  roomIds: readonly string[],
): Promise<readonly RoomId[]> {
  if (roomIds.length === 0) {
    return []
  }

  if (roomIds.some((id) => !isUuid(id))) {
    throw new UnprocessableEntityException(missingRoom)
  }

  const found = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(
      and(
        inArray(rooms.id, roomIds as RoomId[]),
        eq(rooms.propertyId, propertyId),
        isNull(rooms.deletedAt),
      ),
    )
    .for('share')

  if (found.length !== roomIds.length) {
    throw new UnprocessableEntityException(missingRoom)
  }

  return found.map((room) => room.id)
}

/** The rooms each of these keys locks: those the person sees by name, the others counted. */
async function roomsOfKeys(
  tx: TenantTransaction,
  keyIds: readonly KeyId[],
): Promise<ReadonlyMap<string, { rooms: KeyRoomName[]; hidden: number }>> {
  const held = new Map<string, { rooms: KeyRoomName[]; hidden: number }>()

  if (keyIds.length === 0) {
    return held
  }

  // The room joined as the person sees it: a room in an area they do not
  // hold stays out of the join and is only counted (2.8 of the concept).
  const rows = await tx
    .select({
      keyId: keyRooms.keyId,
      roomId: keyRooms.roomId,
      number: rooms.number,
      name: rooms.name,
    })
    .from(keyRooms)
    .leftJoin(rooms, and(eq(rooms.id, keyRooms.roomId), isNull(rooms.deletedAt)))
    .where(inArray(keyRooms.keyId, [...keyIds]))

  for (const row of rows) {
    const entry = held.get(row.keyId) ?? { rooms: [], hidden: 0 }

    if (row.number === null && row.name === null) {
      entry.hidden += 1
    } else {
      entry.rooms.push({ id: row.roomId, name: roomTitle(row) })
    }

    held.set(row.keyId, entry)
  }

  for (const entry of held.values()) {
    entry.rooms.sort((left, right) => byNameIn(left.name, right.name))
  }

  return held
}

/** How many copies each of these keys has, lost ones included. */
async function copiesOfKeys(
  tx: TenantTransaction,
  keyIds: readonly KeyId[],
): Promise<ReadonlyMap<string, number>> {
  if (keyIds.length === 0) {
    return new Map()
  }

  const rows = await tx
    .select({ keyId: keyCopies.keyId, copies: count() })
    .from(keyCopies)
    .where(and(inArray(keyCopies.keyId, [...keyIds]), isNull(keyCopies.deletedAt)))
    .groupBy(keyCopies.keyId)

  return new Map(rows.map((row) => [row.keyId, row.copies]))
}

/** The keys of a locking system as its page lists them, by number. */
/**
 * How many rooms of a property lie in areas the person does not see (#705):
 * a key that locks every room locks them as well, and a page says how many
 * without naming one. Counted by the database in every area, and only for a
 * property the person sees.
 */
async function roomsOutOfSight(tx: TenantTransaction, propertyId: PropertyId): Promise<number> {
  const { rows } = await tx.execute<{ counted: number; seen: number }>(
    sql`select property_rooms_counted(${propertyId}::uuid) as counted,
               (select count(*)::int from rooms r
                 where r.property_id = ${propertyId}::uuid and r.deleted_at is null) as seen`,
  )
  const row = rows[0]

  return row === undefined ? 0 : Math.max(0, Number(row.counted) - Number(row.seen))
}

async function keysOf(tx: TenantTransaction, systemId: LockingSystemId): Promise<KeyEntry[]> {
  const found = await tx
    .select()
    .from(keys)
    .where(and(eq(keys.lockingSystemId, systemId), isNull(keys.deletedAt)))
  const locks = await roomsOfKeys(
    tx,
    found.map((key) => key.id),
  )
  const copies = await copiesOfKeys(
    tx,
    found.map((key) => key.id),
  )
  // A key that locks every room has no rows of its rooms: those out of sight
  // are counted over the property, once for the system.
  const master = found.find((key) => key.locksEveryRoom)
  const outOfSight = master === undefined ? 0 : await roomsOutOfSight(tx, master.propertyId)

  return found
    .map((key) => ({
      id: key.id,
      number: key.number,
      name: key.name,
      locksEveryRoom: key.locksEveryRoom,
      rooms: locks.get(key.id)?.rooms ?? [],
      hiddenRooms: key.locksEveryRoom ? outOfSight : (locks.get(key.id)?.hidden ?? 0),
      copies: copies.get(key.id) ?? 0,
    }))
    .sort((left, right) => byNumberIn(left, right))
}

/** The name of a property for a page, as the person asking may read it. */
async function propertyName(tx: TenantTransaction, propertyId: PropertyId): Promise<string> {
  const [property] = await tx
    .select({ name: properties.name })
    .from(properties)
    .where(eq(properties.id, propertyId))

  return property?.name ?? 'Liegenschaft'
}

/**
 * Writes the rooms a key locks: deletes the rows of the rooms it no longer
 * locks among those the person asking sees, adds the new ones, and leaves the
 * rows of rooms in an area they do not hold as they are. A key that locks
 * every room has no rows at all, the hidden ones included.
 */
async function writeRooms(
  tx: TenantTransaction,
  identity: Asking,
  key: { id: KeyId; propertyId: PropertyId; areaId: Key['areaId'] },
  locksEveryRoom: boolean,
  wanted: readonly RoomId[],
): Promise<void> {
  const held = await tx
    .select({ id: keyRooms.id, roomId: keyRooms.roomId, seen: rooms.id })
    .from(keyRooms)
    .leftJoin(rooms, and(eq(rooms.id, keyRooms.roomId), isNull(rooms.deletedAt)))
    .where(eq(keyRooms.keyId, key.id))
  const gone = held.filter(
    (row) => locksEveryRoom || (row.seen !== null && !wanted.includes(row.roomId)),
  )

  if (gone.length > 0) {
    await tx.delete(keyRooms).where(
      inArray(
        keyRooms.id,
        gone.map((row) => row.id),
      ),
    )
  }

  const there = new Set(held.map((row) => row.roomId))
  const added = locksEveryRoom ? [] : wanted.filter((roomId) => !there.has(roomId))

  if (added.length > 0) {
    await tx.insert(keyRooms).values(
      added.map((roomId) => ({
        tenantId: identity.tenantId,
        keyId: key.id,
        roomId,
        propertyId: key.propertyId,
        areaId: key.areaId,
      })),
    )
  }
}

/** Makes this many copies of a key, numbered after the highest it ever had. */
async function makeCopies(
  tx: TenantTransaction,
  identity: Asking,
  key: { id: KeyId; propertyId: PropertyId; areaId: Key['areaId'] },
  wanted: number,
): Promise<void> {
  // Numbers are never taken twice: a removed copy keeps its number.
  const [highest] = await tx
    .select({ number: max(keyCopies.number) })
    .from(keyCopies)
    .where(eq(keyCopies.keyId, key.id))
  const [live] = await tx
    .select({ held: count() })
    .from(keyCopies)
    .where(and(eq(keyCopies.keyId, key.id), isNull(keyCopies.deletedAt)))
  const after = highest?.number ?? 0

  refuseProblem(keyCopiesProblem(wanted, live?.held ?? 0))
  refuseProblem(
    after + wanted > keyLimits.copyNumber
      ? 'Die Nummern der Exemplare dieses Schlüssels sind aufgebraucht.'
      : null,
  )

  await tx.insert(keyCopies).values(
    Array.from({ length: wanted }, (_, index) => ({
      tenantId: identity.tenantId,
      keyId: key.id,
      propertyId: key.propertyId,
      areaId: key.areaId,
      number: after + index + 1,
    })),
  )
}

/**
 * Refuses removing what still has a copy out (#656): a copy that is handed
 * out is taken back first, or recorded as lost. `where` names the copies.
 */
async function refuseWhileOut(tx: TenantTransaction, where: SQL | undefined, what: string) {
  const [out] = await tx
    .select({ id: keyIssues.id })
    .from(keyIssues)
    .innerJoin(keyCopies, eq(keyCopies.id, keyIssues.copyId))
    .leftJoin(keyReturns, eq(keyReturns.issueId, keyIssues.id))
    .where(and(where, isNull(keyIssues.deletedAt), isNull(keyReturns.id)))
    .limit(1)

  if (out !== undefined) {
    throw new ConflictException(
      `${what} hat ein ausgegebenes Exemplar. Erst zurücknehmen oder als verloren eintragen, dann entfernen.`,
    )
  }
}

/** A unique number or copy number taken meanwhile, said as a sentence. */
function sayTaken(error: unknown): never {
  if (isUniqueViolation(error, 'keys_number_once')) {
    throw new ConflictException(numberTaken)
  }

  if (isUniqueViolation(error, 'key_copies_number_once')) {
    throw new ConflictException(copiesMeanwhile)
  }

  throw error
}

/**
 * The locking systems (#655): the list of those in the own areas, making one
 * at a property, and the page of one with its keys. The plan of a system as
 * a matrix, keys against rooms, is the table to hand out (decided on
 * 11.12.2026), not a screen of its own.
 */
@Controller('locking-systems')
export class LockingSystemsController {
  constructor(private readonly database: Database) {}

  @Get()
  @RequiresPermission('key.read')
  list(@CurrentIdentity() identity: Asking): Promise<LockingSystemEntry[]> {
    return this.database.forTenant(identity, async (tx) => {
      const systems = await tx
        .select({ system: lockingSystems, property: properties.name })
        .from(lockingSystems)
        .innerJoin(properties, eq(properties.id, lockingSystems.propertyId))
        .where(isNull(lockingSystems.deletedAt))
      const keyCounts = await tx
        .select({ systemId: keys.lockingSystemId, keys: count() })
        .from(keys)
        .where(isNull(keys.deletedAt))
        .groupBy(keys.lockingSystemId)
      const copyCounts = await tx
        .select({ systemId: keys.lockingSystemId, copies: count() })
        .from(keyCopies)
        .innerJoin(keys, eq(keys.id, keyCopies.keyId))
        .where(and(isNull(keyCopies.deletedAt), isNull(keys.deletedAt)))
        .groupBy(keys.lockingSystemId)
      const keysOfSystem = new Map(keyCounts.map((row) => [row.systemId, row.keys]))
      const copiesOfSystem = new Map(copyCounts.map((row) => [row.systemId, row.copies]))

      return systems
        .map(({ system, property }) => ({
          id: system.id,
          propertyId: system.propertyId,
          property,
          name: system.name,
          description: system.description,
          keys: keysOfSystem.get(system.id) ?? 0,
          copies: copiesOfSystem.get(system.id) ?? 0,
        }))
        .sort(
          (left, right) =>
            byNameIn(left.property, right.property) || byNameIn(left.name, right.name),
        )
    })
  }

  @Post()
  @RequiresPermission('key.write')
  create(
    @CurrentIdentity() identity: Asking,
    @Body() body: unknown,
  ): Promise<HandedOut<LockingSystem>> {
    const said = systemFrom(body)

    if (said.propertyId === undefined) {
      throw new BadRequestException('propertyId ist die Kennung der Liegenschaft.')
    }

    const values = { name: said.name ?? '', description: said.description ?? null }

    refuseProblem(lockingSystemProblem(values))

    return this.database.forTenant(identity, async (tx) => {
      const property = await heldProperty(tx, said.propertyId as string)
      const [created] = await tx
        .insert(lockingSystems)
        .values({
          tenantId: identity.tenantId,
          propertyId: property.id,
          areaId: property.areaId,
          ...values,
        })
        .returning()

      return handedOut(created as LockingSystem)
    })
  }

  @Get(':id')
  @RequiresPermission('key.read')
  page(@CurrentIdentity() identity: Asking, @Param('id') id: string): Promise<LockingSystemPage> {
    return this.database.readingTenant(identity, async (tx) => {
      const system = await systemOf(tx, id)

      return {
        system: handedOut(system as LockingSystem),
        property: await propertyName(tx, system.propertyId),
        keys: await keysOf(tx, system.id),
        everyRoomOpen: (await roomsOutOfSight(tx, system.propertyId)) === 0,
      }
    })
  }

  /** The plan of the system as a table, keys against rooms, `?format=xlsx` or `csv`. */
  @Get(':id/table')
  @RequiresPermission('key.read')
  @Header('Cache-Control', 'no-store')
  table(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<StreamableFile> {
    const format = tableFormatOf(query)
    const today = dayInGermany()

    return this.database.readingTenant(identity, async (tx) => {
      const system = await systemOf(tx, id)
      const listed = await keysOf(tx, system.id)
      // Every room of the property the person sees, as a column: a master
      // key marks each of them, a room no key names stands empty.
      const seen = await tx
        .select({
          id: rooms.id,
          number: rooms.number,
          name: rooms.name,
          building: buildings.name,
          floor: floors.name,
        })
        .from(rooms)
        .leftJoin(buildings, eq(buildings.id, rooms.buildingId))
        .leftJoin(floors, eq(floors.id, rooms.floorId))
        .where(and(eq(rooms.propertyId, system.propertyId), isNull(rooms.deletedAt)))
      // Two rooms of one name say their building, and their floor where needed.
      const titles = distinctRoomTitles(
        seen.map((room) => ({
          id: room.id,
          title: roomTitle(room),
          building: room.building,
          floor: room.floor,
        })),
      )
      const columns = [...titles.entries()].sort((left, right) => byNameIn(left[1], right[1]))

      return tableAnswer(
        {
          name: system.name,
          columns: [
            'Nummer',
            'Bezeichnung',
            'Exemplare',
            'Alle Räume',
            ...columns.map(([, name]) => name),
            'Räume in anderen Bereichen',
          ],
          rows: listed.map((key) => {
            const locked = new Set<string>(key.rooms.map((room) => room.id))

            return [
              key.number,
              key.name,
              key.copies,
              key.locksEveryRoom ? 'ja' : '',
              ...columns.map(([roomId]) => (key.locksEveryRoom || locked.has(roomId) ? 'x' : '')),
              key.hiddenRooms,
            ]
          }),
        },
        format,
        today,
      )
    })
  }

  @Patch(':id')
  @RequiresPermission('key.write')
  update(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HandedOut<LockingSystem>> {
    const said = systemFrom(body)

    if (said.propertyId !== undefined) {
      throw new UnprocessableEntityException(
        'Eine Schließanlage bleibt an ihrer Liegenschaft. Legen Sie an der anderen eine neue an.',
      )
    }

    return this.database.forTenant(identity, async (tx) => {
      const system = await heldSystem(tx, id, 'no key update')
      const values = {
        name: said.name ?? system.name,
        description: said.description === undefined ? system.description : said.description,
      }

      refuseProblem(lockingSystemProblem(values))

      const [updated] = await tx
        .update(lockingSystems)
        .set(values)
        .where(eq(lockingSystems.id, system.id))
        .returning()

      return handedOut(updated as LockingSystem)
    })
  }

  /** Marked as removed, and with it, by the database, its keys, their rooms and copies. */
  @Delete(':id')
  @RequiresPermission('key.write')
  remove(@CurrentIdentity() identity: Asking, @Param('id') id: string) {
    return this.database.forTenant(identity, async (tx) => {
      const system = await heldSystem(tx, id, 'no key update')

      await refuseWhileOut(
        tx,
        inArray(
          keyCopies.keyId,
          tx.select({ id: keys.id }).from(keys).where(eq(keys.lockingSystemId, system.id)),
        ),
        'Ein Schlüssel dieser Schließanlage',
      )

      await tx
        .update(lockingSystems)
        .set({ deletedAt: new Date() })
        .where(eq(lockingSystems.id, system.id))

      return { removed: system.id }
    })
  }

  /** A new key of the system, with the rooms it locks and its first copies. */
  @Post(':id/keys')
  @RequiresPermission('key.write')
  async createKey(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HandedOut<Key>> {
    const said = keyFrom(body)
    const values = {
      number: said.number ?? '',
      name: said.name ?? '',
      locksEveryRoom: said.locksEveryRoom ?? false,
      roomIds: said.roomIds ?? [],
    }

    refuseProblem(keyProblem(values))
    refuseProblem(keyCopiesProblem(said.copies ?? 1, 0))

    try {
      return await this.database.forTenant(identity, async (tx) => {
        const system = await heldSystem(tx, id, 'share')

        // A new key for every room says as much about rooms out of sight as a switch to it (#707).
        if (values.locksEveryRoom && (await roomsOutOfSight(tx, system.propertyId)) > 0) {
          refuseProblem(everyRoomHeld)
        }

        const locked = await roomsAt(tx, system.propertyId, values.roomIds)
        const [created] = await tx
          .insert(keys)
          .values({
            tenantId: identity.tenantId,
            lockingSystemId: system.id,
            propertyId: system.propertyId,
            areaId: system.areaId,
            number: values.number,
            name: values.name,
            locksEveryRoom: values.locksEveryRoom,
          })
          .returning()
        const key = created as Key

        await writeRooms(tx, identity, key, key.locksEveryRoom, locked)
        await makeCopies(tx, identity, key, said.copies ?? 1)

        return handedOut(key)
      })
    } catch (error) {
      sayTaken(error)
    }
  }
}

/**
 * A key of a locking system (#655): its page with the rooms it locks and its
 * copies, changing and removing it, and making further copies. A copy that
 * is lost stays, with its state (#656); removing one is for a copy made in
 * error.
 */
@Controller('keys')
export class KeysController {
  constructor(private readonly database: Database) {}

  @Get(':id')
  @RequiresPermission('key.read')
  page(@CurrentIdentity() identity: Asking, @Param('id') id: string): Promise<KeyPage> {
    return this.database.readingTenant(identity, async (tx) => {
      const key = await keyOf(tx, id)
      const system = await systemOf(tx, key.lockingSystemId)
      const locks = (await roomsOfKeys(tx, [key.id])).get(key.id)
      const copies = await tx
        .select()
        .from(keyCopies)
        .where(and(eq(keyCopies.keyId, key.id), isNull(keyCopies.deletedAt)))
      const labelled =
        copies.length === 0
          ? []
          : await tx
              .select({ copyId: keyCopyLabels.copyId, id: keyCopyLabels.id })
              .from(keyCopyLabels)
              .where(
                and(
                  inArray(
                    keyCopyLabels.copyId,
                    copies.map((copy) => copy.id),
                  ),
                  isNull(keyCopyLabels.blockedAt),
                  isNull(keyCopyLabels.deletedAt),
                ),
              )
      const labelOf = new Map(labelled.map((row) => [row.copyId, row.id]))
      // The handings out of the copies (#656), the newest first by when the
      // server wrote them, not by the clock of a device; an open one goes
      // first all the same.
      const issued =
        copies.length === 0
          ? []
          : await tx
              .select({
                issue: keyIssues,
                ended: keyReturns.id,
                firm: contractors.name,
              })
              .from(keyIssues)
              .leftJoin(keyReturns, eq(keyReturns.issueId, keyIssues.id))
              .leftJoin(contractors, eq(contractors.id, keyIssues.contractorId))
              .where(
                and(
                  inArray(
                    keyIssues.copyId,
                    copies.map((copy) => copy.id),
                  ),
                  isNull(keyIssues.deletedAt),
                ),
              )
              .orderBy(desc(keyIssues.createdAt), desc(keyIssues.id))
      const today = dayInGermany()
      const openOf = new Map<string, KeyCopyEntry['issue']>()
      const receiptOf = new Map<string, string>()

      for (const { issue, ended, firm } of issued) {
        if (!receiptOf.has(issue.copyId)) {
          receiptOf.set(issue.copyId, issue.id)
        }

        if (ended === null && !openOf.has(issue.copyId)) {
          receiptOf.set(issue.copyId, issue.id)
          openOf.set(issue.copyId, {
            id: issue.id,
            // As the receipt says it, which names a person of the operator
            // by their account.
            recipient:
              issue.state?.recipient ??
              (issue.recipientKind === 'contractor'
                ? [issue.personName, firm].filter(Boolean).join(', ')
                : issue.personName),
            since: issue.signedAt.toISOString(),
            dueOn: issue.dueOn,
            overdue: keyIssueOverdue(issue, false, today),
          })
        }
      }

      const outOfSight = await roomsOutOfSight(tx, key.propertyId)

      return {
        key: handedOut(key as Key),
        system: { id: system.id, name: system.name },
        property: await propertyName(tx, key.propertyId),
        rooms: locks?.rooms ?? [],
        hiddenRooms: key.locksEveryRoom ? outOfSight : (locks?.hidden ?? 0),
        everyRoomOpen: outOfSight === 0,
        copies: copies
          .sort((left, right) => left.number - right.number)
          .map((copy): KeyCopyEntry => ({
            id: copy.id,
            number: copy.number,
            name: keyCopyName(key.number, copy.number),
            lostAt: copy.lostAt === null ? null : copy.lostAt.toISOString(),
            lostReason: copy.lostReason,
            labelId: labelOf.get(copy.id) ?? null,
            issue: openOf.get(copy.id) ?? null,
            receiptId: receiptOf.get(copy.id) ?? null,
          })),
      }
    })
  }

  @Patch(':id')
  @RequiresPermission('key.write')
  async update(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HandedOut<Key>> {
    const said = keyFrom(body)

    if (said.copies !== undefined) {
      throw new UnprocessableEntityException(
        'Weitere Exemplare entstehen an der Seite des Schlüssels, nicht beim Ändern.',
      )
    }

    try {
      return await this.database.forTenant(identity, async (tx) => {
        const key = await heldKey(tx, id)
        const values = {
          number: said.number ?? key.number,
          name: said.name ?? key.name,
          locksEveryRoom: said.locksEveryRoom ?? key.locksEveryRoom,
          roomIds: said.roomIds ?? [],
        }

        refuseProblem(keyProblem(values))

        // Every room or some: switching says something about the rooms in an
        // area the person does not hold, which they leave as they are (#705).
        if (
          values.locksEveryRoom !== key.locksEveryRoom &&
          (await roomsOutOfSight(tx, key.propertyId)) > 0
        ) {
          refuseProblem(everyRoomHeld)
        }

        // The number names the copies on their labels: once a label of a
        // copy is printed, removed copies and blocked labels included, the
        // key keeps it, so that "T-03/2" names one piece for good. Before,
        // a mistyped number can still be put right.
        if (values.number.trim() !== key.number.trim()) {
          const [printed] = await tx
            .select({ labels: count() })
            .from(keyCopyLabels)
            .innerJoin(keyCopies, eq(keyCopies.id, keyCopyLabels.copyId))
            .where(eq(keyCopies.keyId, key.id))

          refuseProblem(
            (printed?.labels ?? 0) > 0
              ? 'Die Etiketten dieses Schlüssels sind gedruckt, er behält seine Nummer: sie steht darauf.'
              : null,
          )
        }

        const [updated] = await tx
          .update(keys)
          .set({ number: values.number, name: values.name, locksEveryRoom: values.locksEveryRoom })
          .where(eq(keys.id, key.id))
          .returning()

        // The rooms are written when the form names them, or when the key
        // now locks every room, which leaves no row of a room.
        if (said.roomIds !== undefined || values.locksEveryRoom) {
          const locked = await roomsAt(tx, key.propertyId, values.roomIds)

          await writeRooms(tx, identity, key, values.locksEveryRoom, locked)
        }

        return handedOut(updated as Key)
      })
    } catch (error) {
      sayTaken(error)
    }
  }

  /** Marked as removed, and with it, by the database, its rooms, copies and their labels. */
  @Delete(':id')
  @RequiresPermission('key.write')
  remove(@CurrentIdentity() identity: Asking, @Param('id') id: string) {
    return this.database.forTenant(identity, async (tx) => {
      const key = await heldKey(tx, id)

      await refuseWhileOut(tx, eq(keyCopies.keyId, key.id), 'Dieser Schlüssel')
      await tx.update(keys).set({ deletedAt: new Date() }).where(eq(keys.id, key.id))

      return { removed: key.id }
    })
  }

  /** Further copies of the key, numbered after the highest it ever had. */
  @Post(':id/copies')
  @RequiresPermission('key.write')
  async createCopies(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ readonly made: number }> {
    const { count: wanted } = pick(body, ['count'] as const)

    if (typeof wanted !== 'number') {
      throw new BadRequestException('count ist die Zahl der Exemplare.')
    }

    refuseProblem(keyCopiesProblem(wanted, 0))

    try {
      return await this.database.forTenant(identity, async (tx) => {
        const key = await heldKey(tx, id)

        await makeCopies(tx, identity, key, wanted)

        return { made: wanted }
      })
    } catch (error) {
      sayTaken(error)
    }
  }

  /** A copy made in error, marked as removed with its label; its number is not taken again. */
  @Delete(':id/copies/:copyId')
  @RequiresPermission('key.write')
  removeCopy(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Param('copyId') copyId: string,
  ) {
    return this.database.forTenant(identity, async (tx) => {
      const key = await heldKey(tx, id)

      if (!isUuid(copyId)) {
        throw new NotFoundException(missingCopy)
      }

      // Held first, so that a handing out from a device that comes in
      // meanwhile waits for this, and is then refused for a copy gone.
      await tx
        .select({ id: keyCopies.id })
        .from(keyCopies)
        .where(and(eq(keyCopies.id, copyId as KeyCopyEntry['id']), eq(keyCopies.keyId, key.id)))
        .for('update')

      // A copy that was ever handed out keeps its receipt, and so its row (#656).
      const [issued] = await tx
        .select({ id: keyIssues.id })
        .from(keyIssues)
        .where(eq(keyIssues.copyId, copyId as KeyCopyEntry['id']))
        .limit(1)

      if (issued !== undefined) {
        throw new ConflictException(
          'Ein Exemplar, das schon ausgegeben war, bleibt mit seinen Quittungen stehen.',
        )
      }

      const removed = await tx
        .update(keyCopies)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(keyCopies.id, copyId as KeyCopyEntry['id']),
            eq(keyCopies.keyId, key.id),
            isNull(keyCopies.deletedAt),
            // A lost copy stays with its state (#656).
            isNull(keyCopies.lostAt),
          ),
        )
        .returning({ id: keyCopies.id })

      if (removed.length === 0) {
        throw new NotFoundException(
          'Dieses Exemplar gibt es nicht mehr, oder es ist verloren gemeldet und bleibt stehen.',
        )
      }

      return { removed: copyId }
    })
  }
}
