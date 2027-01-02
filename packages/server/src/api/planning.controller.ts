import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common'
import {
  addDays,
  type AreaId,
  byNameIn,
  isAllowed,
  isCalendarDay,
  type IsoDate,
  mondayOf,
  type PlanningBoard,
  type PlanningItem,
  type Unavailability,
  type UnavailabilityId,
  unavailabilityProblems,
  workingDaysFrom,
} from '@opengewerk/haustechnik-domain'
import {
  accountsOf,
  CurrentIdentity,
  Database,
  isUuid,
  RequiresMembership,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm'

import {
  activities,
  areas,
  buildings,
  properties,
  unavailabilities,
  workOrders,
} from '../database/schema/index.js'
import { dayInGermany } from '../today.js'
import { candidatesIn } from './activities.controller.js'
import { RequiresPermission } from './authorization.js'
import { type Asking, refuse } from './places.js'

const unknownAccount = 'Unbekanntes Konto'

/**
 * The areas the person works in, by name: the board is chosen among them.
 * Every person reads the names of all areas, so the areas of the session
 * decide, as the policies on the rows do.
 */
async function areasInSight(tx: TenantTransaction): Promise<{ id: AreaId; name: string }[]> {
  const rows = await tx
    .select({ id: areas.id, name: areas.name })
    .from(areas)
    .where(
      sql`(select public.session_sees_all_areas()) or ${areas.id} = any((select public.session_areas())::uuid[])`,
    )

  return rows
    .map((row) => ({ id: row.id as AreaId, name: row.name }))
    .sort((left, right) => byNameIn(left.name, right.name))
}

/**
 * The rounds and work orders of the week, open or begun, in the areas of the
 * transaction: those of an area, or those of one person in every area the
 * person sees.
 */
async function itemsOf(
  tx: TenantTransaction,
  days: readonly IsoDate[],
  where: { readonly areaId?: AreaId; readonly performerUserId?: string },
): Promise<(PlanningItem & { readonly byFirm: boolean })[]> {
  const rows = await tx
    .select({
      activityId: activities.id,
      kind: activities.kind,
      title: activities.title,
      dueOn: activities.dueOn,
      plannedFrom: activities.plannedFrom,
      plannedUntil: activities.plannedUntil,
      performer: activities.performer,
      performerUserId: activities.performerUserId,
      status: activities.status,
      number: workOrders.number,
      property: properties.name,
      building: buildings.name,
    })
    .from(activities)
    .innerJoin(properties, eq(properties.id, activities.propertyId))
    .leftJoin(buildings, eq(buildings.id, activities.buildingId))
    .leftJoin(workOrders, eq(workOrders.activityId, activities.id))
    .where(
      and(
        isNull(activities.deletedAt),
        isNull(activities.collectiveId),
        inArray(activities.kind, ['round', 'work_order']),
        inArray(activities.status, ['open', 'started']),
        gte(activities.dueOn, days[0] as string),
        lte(activities.dueOn, days[days.length - 1] as string),
        where.areaId === undefined ? undefined : eq(activities.areaId, where.areaId),
        where.performerUserId === undefined
          ? undefined
          : eq(activities.performerUserId, where.performerUserId),
      ),
    )
    .orderBy(asc(activities.dueOn), asc(activities.plannedFrom), asc(activities.title))

  return rows.map((row) => ({
    activityId: row.activityId,
    kind: row.kind as PlanningItem['kind'],
    title: row.title,
    number: row.number,
    place: [row.property, row.building].filter((part) => part !== null).join(', '),
    dueOn: row.dueOn as IsoDate,
    plannedFrom: row.plannedFrom,
    plannedUntil: row.plannedUntil,
    performerUserId: row.performerUserId,
    status: row.status,
    byFirm: row.performer === 'contractor',
  }))
}

/** The entries of "nicht verfügbar" of these people that touch the week. */
async function unavailableOf(
  tx: TenantTransaction,
  userIds: readonly string[],
  days: readonly IsoDate[],
): Promise<Unavailability[]> {
  if (userIds.length === 0) {
    return []
  }

  const rows = await tx
    .select({
      id: unavailabilities.id,
      userId: unavailabilities.userId,
      startsOn: unavailabilities.startsOn,
      endsOn: unavailabilities.endsOn,
    })
    .from(unavailabilities)
    .where(
      and(
        inArray(unavailabilities.userId, [...userIds]),
        // Up to the Sunday: a day of the weekend can be chosen when giving out.
        lte(unavailabilities.startsOn, addDays(days[0] as IsoDate, 6)),
        gte(unavailabilities.endsOn, days[0] as string),
      ),
    )
    .orderBy(asc(unavailabilities.startsOn))

  return rows.map((row) => ({ ...row, startsOn: row.startsOn, endsOn: row.endsOn }))
}

/** Whether the person gives out work to somebody: who performs in one of the areas they see. */
async function plansFor(tx: TenantTransaction, userId: string): Promise<boolean> {
  for (const area of await areasInSight(tx)) {
    if ((await candidatesIn(tx, area.id)).performers.includes(userId)) {
      return true
    }
  }

  return false
}

/**
 * The planning of the work (#658, section 4.14): the board of an area for a
 * week, for whoever gives out work there, and the own week for everybody
 * else. What is given to whom, and nothing else (4.16): no sums per person,
 * no load, no ranking. Giving out and moving go through the plan of an
 * activity (`PUT /activities/:id/plan`), the same as everywhere.
 */
@Controller('planning')
export class PlanningController {
  constructor(private readonly database: Database) {}

  @Get()
  @RequiresMembership()
  async board(
    @CurrentIdentity() identity: Asking,
    @Query() query: Record<string, unknown>,
  ): Promise<PlanningBoard> {
    const week = query['week']
    const asked = query['areaId']

    if (week !== undefined && !isCalendarDay(week)) {
      throw new BadRequestException('Die Woche ist ein Tag in ihr, geschrieben 2026-12-14.')
    }

    if (asked !== undefined && (typeof asked !== 'string' || !isUuid(asked))) {
      throw new BadRequestException('Der Bereich wird mit seiner Kennung genannt.')
    }

    const days = workingDaysFrom(mondayOf(typeof week === 'string' ? week : dayInGermany()))

    const { userIds, ...board } = await this.database.readingTenant(identity, async (tx) => {
      // Whoever gives out no work sees their own week, nothing of the others.
      if (!isAllowed(identity, 'activity.write')) {
        const items = await itemsOf(tx, days, { performerUserId: identity.userId })

        return {
          own: true,
          areaId: null,
          areas: [],
          days,
          userIds: [identity.userId],
          items: items.map(({ byFirm: _byFirm, ...item }) => item),
          unassigned: [],
          unavailable: await unavailableOf(tx, [identity.userId], days),
        }
      }

      const inSight = await areasInSight(tx)
      const area =
        typeof asked === 'string' ? inSight.find((each) => each.id === asked) : inSight[0]

      if (typeof asked === 'string' && area === undefined) {
        throw new NotFoundException('Diesen Bereich gibt es nicht oder du siehst ihn nicht.')
      }

      if (area === undefined) {
        return {
          own: false,
          areaId: null,
          areas: inSight,
          days,
          userIds: [],
          items: [],
          unassigned: [],
          unavailable: [],
        }
      }

      const performers = (await candidatesIn(tx, area.id)).performers
      const all = await itemsOf(tx, days, { areaId: area.id })
      const strip = ({ byFirm: _byFirm, ...item }: PlanningItem & { readonly byFirm: boolean }) =>
        item

      return {
        own: false,
        areaId: area.id,
        areas: inSight,
        days,
        userIds: performers,
        items: all.filter((item) => performers.includes(item.performerUserId ?? '')).map(strip),
        // Done by nobody on this board, and no firm: to give out. One given
        // to somebody who no longer performs here stands here too, a begun
        // one as well, which is handed on at the activity itself.
        unassigned: all
          .filter((item) => !item.byFirm && !performers.includes(item.performerUserId ?? ''))
          .map(strip),
        unavailable: await unavailableOf(tx, performers, days),
      }
    })
    // The names belong to the instance, and asking for them takes a
    // connection: once the board has given its own back.
    const accounts =
      userIds.length === 0
        ? new Map<string, { readonly name: string }>()
        : await accountsOf(this.database, userIds, identity.userId)

    return {
      ...board,
      people: userIds
        .map((userId) => ({ userId, name: accounts.get(userId)?.name ?? unknownAccount }))
        .sort((left, right) => byNameIn(left.name, right.name)),
    }
  }

  /**
   * A person not available from a day to a day, without a reason (#658):
   * entered by whoever gives out work to the person, in one of the areas
   * they see. Who entered it, the database writes from the request.
   */
  @Post('unavailable')
  @RequiresPermission('activity.write')
  enter(@CurrentIdentity() identity: Asking, @Body() body: unknown): Promise<{ id: string }> {
    const said = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
    const values = { userId: said['userId'], startsOn: said['startsOn'], endsOn: said['endsOn'] }

    refuse(unavailabilityProblems(values))

    return this.database.forTenant(identity, async (tx) => {
      if (!(await plansFor(tx, values.userId as string))) {
        throw new BadRequestException(
          'Eingetragen wird jemand, der in einem deiner Bereiche Vorgänge ausführt.',
        )
      }

      const [made] = await tx
        .insert(unavailabilities)
        .values({
          tenantId: identity.tenantId,
          userId: values.userId as string,
          startsOn: values.startsOn as string,
          endsOn: values.endsOn as string,
        })
        .returning({ id: unavailabilities.id })

      return { id: made?.id ?? '' }
    })
  }

  /** An entry of "nicht verfügbar" goes as a whole, by whoever gives out work to the person. */
  @Delete('unavailable/:id')
  @RequiresPermission('activity.write')
  @HttpCode(204)
  async remove(@CurrentIdentity() identity: Asking, @Param('id') id: string): Promise<void> {
    if (!isUuid(id)) {
      throw new NotFoundException('Diesen Eintrag gibt es nicht.')
    }

    await this.database.forTenant(identity, async (tx) => {
      const [entry] = await tx
        .select({ userId: unavailabilities.userId })
        .from(unavailabilities)
        .where(eq(unavailabilities.id, id as UnavailabilityId))

      if (entry === undefined || !(await plansFor(tx, entry.userId))) {
        throw new NotFoundException('Diesen Eintrag gibt es nicht.')
      }

      await tx.delete(unavailabilities).where(eq(unavailabilities.id, id as UnavailabilityId))
    })
  }
}
