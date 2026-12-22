import {
  addDays,
  berlinInstant,
  type CalendarDayEntry,
  type CalendarEntry,
  calendarDaysBack,
  calendarFileOf,
  endedCalendarDays,
  haustechnikCalendar,
  type IsoDate,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import {
  type Database,
  findCalendar,
  stillWorks,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { memberships } from '@opengewerk/platform-server/schema'
import { and, eq, gte, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'

import { asTheDeadlineRun, inEveryArea } from '../database/every-area.js'
import {
  activities,
  buildings,
  calendarFeeds,
  properties,
  tasks,
  workOrders,
} from '../database/schema/index.js'
import { dayInGermany } from '../today.js'

/**
 * The own calendar of a person (#659): the rounds and work orders given to
 * them and their open tasks with a due day, from ninety days back on.
 *
 * Read in the name of the person, so that the policies of the areas hold as
 * they hold for them in the application: what lies in an area they do not
 * see, or no longer see, is not in it. An access that is blocked or whose last
 * day is over sees no area and so gets an empty calendar, as an ended address
 * does, so that a subscribed calendar empties itself on its next fetch.
 *
 * An event names its kind, its place and its title and links to the activity
 * or the tasks in the application on site; no answers, no other person.
 */
export async function calendarFor(
  database: Database,
  token: string,
  origin: string,
  now: Date,
): Promise<string | null> {
  const found = await findCalendar(database, token)

  if (!found) {
    return null
  }

  const name = `Termine bei ${found.tenantName}`

  if (found.ended) {
    return calendarFileOf(name, [], haustechnikCalendar)
  }

  const entries = await database.readingTenant(
    { tenantId: found.tenantId, userId: found.userId, reason: 'calendar' },
    (tx) => entriesOf(tx, found.userId, origin, now),
  )

  return calendarFileOf(name, entries, haustechnikCalendar)
}

/** "09:30" as minutes of the day. */
function minuteOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number)

  return (hours ?? 0) * 60 + (minutes ?? 0)
}

/** Whether a role of the member of the row holds a right. */
function holds(right: SQL) {
  return sql<boolean>`exists (select 1 from tenant_roles r
                               where r.tenant_id = ${memberships.tenantId}
                                 and r.key = any(${memberships.roles})
                                 and ${right} = any(r.rights))`
}

async function entriesOf(
  tx: TenantTransaction,
  userId: string,
  origin: string,
  now: Date,
): Promise<(CalendarEntry | CalendarDayEntry)[]> {
  const [member] = await tx
    .select({
      blockedAt: memberships.blockedAt,
      lastDay: memberships.lastDay,
      // Work and tasks only while a role of the person may see them, as in the application.
      seesWork: holds(sql`'activity.read'`),
      seesTasks: holds(sql`'task.read'`),
    })
    .from(memberships)
    .where(eq(memberships.userId, userId))

  if (!member || !stillWorks(member, now)) {
    return []
  }

  // A round is the person's who walks it; a work order also the one who leads it and each who takes part.
  const theirs = or(
    eq(activities.performerUserId, userId),
    and(
      eq(activities.kind, 'work_order'),
      or(
        eq(activities.responsibleUserId, userId),
        sql`exists (select 1 from work_order_participants p
                     where p.activity_id = ${activities.id} and p.user_id = ${userId}
                       and p.deleted_at is null)`,
      ),
    ),
  )

  const from = addDays(dayInGermany(now), -calendarDaysBack)
  // The slashes at the end go one by one, without a pattern that backtracks.
  let end = origin.length

  while (end > 0 && origin[end - 1] === '/') {
    end -= 1
  }

  const site = origin.slice(0, end)
  const link = (path: string) => (site === '' ? null : `${site}/m${path}`)
  const work = !member.seesWork
    ? []
    : await tx
        .select({
          id: activities.id,
          kind: activities.kind,
          title: activities.title,
          dueOn: activities.dueOn,
          plannedFrom: activities.plannedFrom,
          plannedUntil: activities.plannedUntil,
          version: activities.version,
          createdAt: activities.createdAt,
          updatedAt: activities.updatedAt,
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
            theirs,
            isNull(activities.deletedAt),
            isNull(activities.collectiveId),
            inArray(activities.kind, ['round', 'work_order']),
            inArray(activities.status, ['open', 'started']),
            gte(activities.dueOn, from),
          ),
        )
  const own = !member.seesTasks
    ? []
    : await tx
        .select({
          id: tasks.id,
          title: tasks.title,
          dueOn: tasks.dueOn,
          version: tasks.version,
          createdAt: tasks.createdAt,
          updatedAt: tasks.updatedAt,
          property: properties.name,
          building: buildings.name,
        })
        .from(tasks)
        .innerJoin(properties, eq(properties.id, tasks.propertyId))
        .leftJoin(buildings, eq(buildings.id, tasks.buildingId))
        .where(
          and(
            eq(tasks.assigneeUserId, userId),
            isNull(tasks.deletedAt),
            eq(tasks.status, 'open'),
            gte(tasks.dueOn, from),
          ),
        )
  const placeOf = (row: { readonly property: string; readonly building: string | null }) =>
    [row.property, row.building].filter((part) => part !== null).join(', ')

  return [
    ...work.flatMap((row): (CalendarEntry | CalendarDayEntry)[] => {
      if (row.dueOn === null) {
        return []
      }

      const event = {
        uid: row.id,
        revision: row.version,
        createdAt: row.createdAt,
        changedAt: row.updatedAt,
        title:
          row.kind === 'round'
            ? `Rundgang: ${row.title}`
            : `${row.number === null ? 'Auftrag' : `Auftrag ${row.number}`}: ${row.title}`,
        place: placeOf(row),
        description: null,
        url: link(`/vorgaenge/${row.id}`),
      }

      if (row.plannedFrom === null || row.plannedUntil === null) {
        return [{ ...event, onDay: row.dueOn as IsoDate }]
      }

      // A work order with a time of day is an appointment; everything else is the whole day.
      const startsAt = berlinInstant(row.dueOn as IsoDate, minuteOf(row.plannedFrom))
      const until = berlinInstant(row.dueOn as IsoDate, minuteOf(row.plannedUntil))

      return [
        {
          ...event,
          startsAt,
          // The end the clock shows, across a change of time as well; only a
          // start in the hour skipped in spring, which lies after that end,
          // keeps the planned length instead.
          endsAt:
            until > startsAt
              ? until
              : new Date(
                  startsAt.getTime() +
                    (minuteOf(row.plannedUntil) - minuteOf(row.plannedFrom)) * 60_000,
                ),
          rrule: null,
          exdates: [],
        },
      ]
    }),
    ...own.map((row): CalendarDayEntry => ({
      uid: row.id,
      revision: row.version,
      createdAt: row.createdAt,
      changedAt: row.updatedAt,
      title: `Aufgabe: ${row.title}`,
      place: placeOf(row),
      description: null,
      url: link('/aufgaben'),
      onDay: row.dueOn as IsoDate,
    })),
  ]
}

/**
 * Ended addresses go ninety days after their end (#659): long enough for every
 * calendar to have fetched the empty one, which empties it. On the pass of the
 * deadlines, which works for nobody. Asked first, without the locks of the
 * tenant (#739), like the days not available.
 */
export async function removeEndedCalendars(
  database: Database,
  tenantId: TenantId,
  now: Date,
): Promise<number> {
  const actor = { tenantId, reason: 'retention.removal' }
  const past = sql`${calendarFeeds.endedAt} <= ${now.toISOString()}::timestamptz - make_interval(days => ${endedCalendarDays})`
  const found = await inEveryArea(database, actor, (tx) =>
    tx.select({ id: calendarFeeds.id }).from(calendarFeeds).where(past).limit(1),
  )

  if (found.length === 0) {
    return 0
  }

  return asTheDeadlineRun(database, actor, async (tx) => {
    const gone = await tx.delete(calendarFeeds).where(past).returning({ id: calendarFeeds.id })

    return gone.length
  })
}

/** Every address of a person, which goes with the data of an access after its last day. */
export async function forgetCalendarsOf(tx: TenantTransaction, userId: string): Promise<void> {
  await tx.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId))
}
