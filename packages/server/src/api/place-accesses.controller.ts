import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common'
import {
  accessProblem,
  type AreaId,
  type PlaceAccessId,
  type Property,
  type PropertyId,
  type RevealedAccess,
  type RoomId,
} from '@opengewerk/haustechnik-domain'
import {
  CurrentIdentity,
  Database,
  isUuid,
  pick,
  type SecretKey,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { and, asc, eq, isNull, type SQL, sql } from 'drizzle-orm'

import { placeAccesses, placeAccessReveals, properties, rooms } from '../database/schema/index.js'
import { SEALING, type Sealing } from '../secrets/sealing.js'
import { placeAccessValues } from '../sync/place-accesses.js'
import { RequiresPermission } from './authorization.js'
import { type Asking, placeOf, refuseOutsideItsArea } from './places.js'

const missingProperty = 'Diese Liegenschaft gibt es nicht oder nicht mehr.'
const missingAccess = 'Diesen Zugang gibt es nicht oder nicht mehr.'
const missingRoom = 'Diesen Raum gibt es an der Liegenschaft nicht oder nicht mehr.'

/** A way in as the office reads it: what it opens, its hint, and whether it has a code. */
export interface ListedPlaceAccess {
  readonly id: string
  readonly propertyId: string
  readonly roomId: string | null
  /** The name of the room, for a way into one. */
  readonly room: string | null
  readonly designation: string
  readonly hint: string | null
  readonly valueSetAt: string | null
}

/** What a form sends, checked for its shape; the rules of a way in are the foundation's. */
function accessFrom(body: unknown, creating: boolean) {
  const { designation, hint, value, roomId } = pick(body, [
    'designation',
    'hint',
    'value',
    'roomId',
  ] as const)

  if (creating && typeof designation !== 'string') {
    throw new BadRequestException('designation ist, was der Zugang öffnet.')
  }

  for (const [name, field] of [
    ['designation', designation],
    ['hint', hint],
    ['value', value],
    ['roomId', roomId],
  ] as const) {
    if (field !== undefined && field !== null && typeof field !== 'string') {
      throw new BadRequestException(`${name} ist Text.`)
    }
  }

  return {
    designation: typeof designation === 'string' ? designation.trim() : undefined,
    hint:
      hint === undefined
        ? undefined
        : typeof hint === 'string' && hint.trim() !== ''
          ? hint.trim()
          : null,
    // An empty value keeps the one there is; it never empties it.
    value: typeof value === 'string' && value !== '' ? value : undefined,
    roomId: roomId === undefined ? undefined : typeof roomId === 'string' ? roomId : null,
  }
}

/**
 * The moment a value is set, by the clock of the database in milliseconds and
 * at least a millisecond after the moment before: the delivery to a device
 * tells every value from the one before it by this (as in the application
 * for trades, opengewerk/opengewerk#1271).
 */
function valueSetNow(again: boolean): SQL<Date> {
  const now = sql`date_trunc('milliseconds', clock_timestamp())`

  return again
    ? sql<Date>`greatest(${now}, ${placeAccesses.valueSetAt} + interval '1 millisecond')`
    : sql<Date>`${now}`
}

/** The room a way in names, on the property and there for the person asking, with its area. */
async function roomAt(
  tx: TenantTransaction,
  propertyId: string,
  roomId: string,
): Promise<{ id: RoomId; areaId: AreaId }> {
  if (!isUuid(roomId)) {
    throw new BadRequestException(missingRoom)
  }

  const [room] = await tx
    .select({ id: rooms.id, areaId: rooms.areaId })
    .from(rooms)
    .where(
      and(
        eq(rooms.id, roomId as RoomId),
        eq(rooms.propertyId, propertyId as PropertyId),
        isNull(rooms.deletedAt),
      ),
    )
    .for('share')

  if (room === undefined) {
    throw new BadRequestException(missingRoom)
  }

  return room
}

/** Refuses a change of a way in to whoever does not hold the area of its property (#309). */
async function refuseOutsideThePropertyOf(tx: TenantTransaction, propertyId: string) {
  const [property] = await tx
    .select()
    .from(properties)
    .where(and(eq(properties.id, propertyId as PropertyId), isNull(properties.deletedAt)))

  if (property === undefined) {
    throw new NotFoundException(missingProperty)
  }

  await refuseOutsideItsArea(tx, property as Property)

  // Held until the change is written, and asked again under the lock: a
  // move of the property to another area waits for it, or it for the move.
  // The property is locked before the way in, as removing or moving the
  // property does (it, then its ways in by trigger), so the two never wait
  // on each other the other way round.
  const [held] = await tx
    .select()
    .from(properties)
    .where(and(eq(properties.id, propertyId as PropertyId), isNull(properties.deletedAt)))
    .for('share')

  if (held === undefined) {
    throw new NotFoundException(missingProperty)
  }

  await refuseOutsideItsArea(tx, held as Property)
}

/** A way in of the property, there for the person asking, held as `lock` asks. */
async function openAccess(
  tx: TenantTransaction,
  propertyId: string,
  id: string,
  lock: 'no key update' | 'share',
) {
  if (!isUuid(id) || !isUuid(propertyId)) {
    return undefined
  }

  const [found] = await tx
    .select()
    .from(placeAccesses)
    .where(
      and(
        eq(placeAccesses.id, id as PlaceAccessId),
        eq(placeAccesses.propertyId, propertyId as PropertyId),
        isNull(placeAccesses.deletedAt),
      ),
    )
    .for(lock)

  return found
}

/**
 * The ways into a property and its rooms (#654, sections 4.1 and 4.13 of the
 * concept), at the page of the property. Reading them, and on request the
 * code of one, is for whoever may see the codes (`code.reveal`, all four
 * roles); keeping them for whoever may keep them (`code.write`, from the
 * Objektleitung on). Both within the own areas, which the database decides.
 * No answer carries a code but `reveal`, which asks for it explicitly and
 * leaves a row that says who saw it and when.
 */
@Controller('properties/:propertyId/accesses')
export class PlaceAccessesController {
  constructor(
    private readonly database: Database,
    @Inject(SEALING) private readonly sealed: Sealing,
  ) {}

  /** The key, or why there is none: an instance without one keeps no code. */
  private sealing(): SecretKey {
    if (this.sealed === null) {
      throw new ServiceUnavailableException(
        'Diese Instanz versiegelt keine Codes. Hinweise lassen sich trotzdem eintragen.',
      )
    }

    return this.sealed
  }

  @Get()
  @RequiresPermission('code.reveal')
  list(
    @CurrentIdentity() identity: Asking,
    @Param('propertyId') propertyId: string,
  ): Promise<ListedPlaceAccess[]> {
    return this.database.forTenant(identity, async (tx) => {
      await placeOf<Property>(tx, properties, propertyId, missingProperty)

      const rows = await tx
        .select({
          id: placeAccesses.id,
          propertyId: placeAccesses.propertyId,
          roomId: placeAccesses.roomId,
          room: rooms.name,
          designation: placeAccesses.designation,
          hint: placeAccesses.hint,
          valueSetAt: placeAccesses.valueSetAt,
        })
        .from(placeAccesses)
        .leftJoin(rooms, eq(rooms.id, placeAccesses.roomId))
        .where(
          and(
            eq(placeAccesses.propertyId, propertyId as PropertyId),
            isNull(placeAccesses.deletedAt),
          ),
        )
        .orderBy(asc(placeAccesses.createdAt))

      return rows.map((row) => ({
        ...row,
        valueSetAt: row.valueSetAt === null ? null : row.valueSetAt.toISOString(),
      }))
    })
  }

  @Post()
  @RequiresPermission('code.write')
  async create(
    @CurrentIdentity() identity: Asking,
    @Param('propertyId') propertyId: string,
    @Body() body: unknown,
  ) {
    const access = accessFrom(body, true)
    const problem = accessProblem({
      designation: access.designation ?? '',
      hint: access.hint ?? null,
      value: access.value,
    })

    if (problem) {
      throw new UnprocessableEntityException(problem)
    }

    const key = access.value === undefined ? null : this.sealing()

    if (!isUuid(propertyId)) {
      throw new NotFoundException(missingProperty)
    }

    return this.database.forTenant(identity, async (tx) => {
      // Kept at the page of the property, by whoever holds its area, a way
      // into one of its rooms as well (#309).
      await refuseOutsideThePropertyOf(tx, propertyId)

      // Held until the way in is written: a property marked meanwhile would
      // otherwise miss it, and its code would outlive it.
      const [property] = await tx
        .select()
        .from(properties)
        .where(and(eq(properties.id, propertyId as PropertyId), isNull(properties.deletedAt)))
        .for('share')

      if (property === undefined) {
        throw new NotFoundException(missingProperty)
      }

      // Asked again under the lock: the area of the property may have
      // changed between the first answer and the lock.
      await refuseOutsideItsArea(tx, property as Property)

      const room =
        access.roomId === undefined || access.roomId === null
          ? null
          : await roomAt(tx, property.id, access.roomId)

      const [created] = await tx
        .insert(placeAccesses)
        .values({
          tenantId: identity.tenantId,
          propertyId: property.id,
          areaId: room?.areaId ?? property.areaId,
          roomId: room?.id ?? null,
          designation: access.designation ?? '',
          hint: access.hint ?? null,
          valueSetAt: access.value === undefined ? null : valueSetNow(false),
        })
        .returning()

      if (created && key !== null && access.value !== undefined) {
        await placeAccessValues.keep(tx, key, identity.tenantId, created.id, access.value)
      }

      return created
    })
  }

  @Patch(':id')
  @RequiresPermission('code.write')
  async update(
    @CurrentIdentity() identity: Asking,
    @Param('propertyId') propertyId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const access = accessFrom(body, false)
    const key = access.value === undefined ? null : this.sealing()

    return this.database.forTenant(identity, async (tx) => {
      if (!isUuid(id) || !isUuid(propertyId)) {
        throw new NotFoundException(missingAccess)
      }

      await refuseOutsideThePropertyOf(tx, propertyId)

      const existing = await openAccess(tx, propertyId, id, 'no key update')

      if (!existing) {
        throw new NotFoundException(missingAccess)
      }

      const problem = accessProblem({
        designation: access.designation ?? existing.designation,
        hint: access.hint === undefined ? existing.hint : access.hint,
        value: access.value,
      })

      if (problem) {
        throw new UnprocessableEntityException(problem)
      }

      // Into a room of the property, or out of one onto the property itself.
      const moved =
        access.roomId === undefined || access.roomId === existing.roomId
          ? undefined
          : access.roomId === null
            ? null
            : await roomAt(tx, existing.propertyId, access.roomId)

      if (key !== null && access.value !== undefined) {
        await placeAccessValues.keep(tx, key, identity.tenantId, existing.id, access.value)
      }

      const areaId =
        moved === undefined
          ? undefined
          : moved === null
            ? (
                await tx
                  .select({ areaId: properties.areaId })
                  .from(properties)
                  .where(eq(properties.id, existing.propertyId))
              )[0]?.areaId
            : moved.areaId

      const changes = {
        ...(access.designation === undefined ? {} : { designation: access.designation }),
        ...(access.hint === undefined ? {} : { hint: access.hint }),
        ...(access.value === undefined ? {} : { valueSetAt: valueSetNow(true) }),
        ...(moved === undefined
          ? {}
          : {
              roomId: moved === null ? null : moved.id,
              ...(areaId ? { areaId: areaId as AreaId } : {}),
            }),
      }

      // Nothing left to write, as when somebody else moved it there first:
      // the way in stands as asked.
      if (Object.keys(changes).length === 0) {
        return existing
      }

      const [updated] = await tx
        .update(placeAccesses)
        .set(changes)
        .where(eq(placeAccesses.id, existing.id))
        .returning()

      return updated
    })
  }

  /** Marked as removed, and its code forgotten at once by the database: nothing keeps it. */
  @Delete(':id')
  @RequiresPermission('code.write')
  remove(
    @CurrentIdentity() identity: Asking,
    @Param('propertyId') propertyId: string,
    @Param('id') id: string,
  ) {
    return this.database.forTenant(identity, async (tx) => {
      if (!isUuid(id) || !isUuid(propertyId)) {
        throw new NotFoundException(missingAccess)
      }

      await refuseOutsideThePropertyOf(tx, propertyId)

      const existing = await openAccess(tx, propertyId, id, 'no key update')

      if (!existing) {
        throw new NotFoundException(missingAccess)
      }

      await tx
        .update(placeAccesses)
        .set({ deletedAt: new Date() })
        .where(eq(placeAccesses.id, existing.id))

      return { removed: existing.id }
    })
  }

  /**
   * The code, asked for on purpose, and a row that says who saw it and when,
   * in the same transaction: there is no answer with the code that leaves no
   * trace.
   */
  @Post(':id/reveal')
  @RequiresPermission('code.reveal')
  async reveal(
    @CurrentIdentity() identity: Asking,
    @Param('propertyId') propertyId: string,
    @Param('id') id: string,
  ): Promise<RevealedAccess & { readonly valueSetAt?: string | null }> {
    const key = this.sealing()

    return this.database.forTenant(identity, async (tx) => {
      // Held until the row of the showing is written: a change of the code
      // waits for it, or it for the change and then reads the row anew.
      const access = await openAccess(tx, propertyId, id, 'share')

      if (!access) {
        throw new NotFoundException(missingAccess)
      }

      const stored = await placeAccessValues.read(tx, key, identity.tenantId, access.id)

      if (stored.state === 'readable') {
        await tx.insert(placeAccessReveals).values({
          tenantId: identity.tenantId,
          accessId: access.id,
          // Both written over by the database: the place from the access,
          // the person from the request.
          propertyId: access.propertyId,
          areaId: access.areaId,
          userId: identity.userId,
          revealedAt: new Date(),
          // Which code was opened, so that the log says which one was seen.
          valueSetAt: access.valueSetAt,
        })
      }

      // With the moment of the code shown, which the screen goes by.
      return stored.state === 'readable'
        ? {
            state: 'readable',
            value: stored.value,
            valueSetAt: access.valueSetAt === null ? null : access.valueSetAt.toISOString(),
          }
        : { state: stored.state }
    })
  }
}
