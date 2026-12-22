import {
  type Activity,
  activityClosable,
  type ActivityId,
  type IsoDate,
  outcomeStands,
} from '@opengewerk/haustechnik-domain'
import type { TenantTransaction } from '@opengewerk/platform-server'
import { and, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm'

import { activities, activityDuties, evidence } from '../database/schema/index.js'

/**
 * An activity closed as not performed, with the reason (section 4.4 of the
 * concept, #183, and 4.8 for a work order, #117): while it is open or begun,
 * by whoever plans and hands out work. Each of its duties takes "not
 * performed" with the same reason as its result. No evidence comes of it,
 * and the appointment of its duties stays as it is: planned and not performed
 * is overdue. A device that still holds the activity changes nothing of it
 * afterwards; its progress is taken only while it is open or begun.
 *
 * Says whether it was closed: one somebody signed meanwhile waits for what
 * its signature makes, and stays as it is.
 */
export async function closeAsNotPerformed(
  tx: TenantTransaction,
  activityId: ActivityId,
  reason: string,
): Promise<boolean> {
  const [closed] = await tx
    .update(activities)
    .set({ status: 'not_performed', closingReason: reason, updatedAt: new Date() })
    .where(and(eq(activities.id, activityId), inArray(activities.status, [...activityClosable])))
    .returning({ id: activities.id })

  if (closed === undefined) {
    return false
  }

  await tx
    .update(activityDuties)
    .set({ result: 'not_performed', resultReason: reason })
    .where(and(eq(activityDuties.activityId, activityId), isNull(activityDuties.deletedAt)))

  return true
}

/**
 * The day the page of an activity names as the one it was performed on
 * (#731): with its signature or the report of a contractor, and not before. A
 * device sets the day as soon as somebody begins, and one closed afterwards
 * as not performed was not performed on it; the report of a contractor leaves
 * the same status, and its evidence tells the two apart. That of a collective
 * activity lies at its parts.
 */
export async function dayPerformed(
  tx: TenantTransaction,
  activity: Pick<Activity, 'id' | 'status' | 'performedOn'>,
): Promise<IsoDate | null> {
  if (activity.performedOn === null || !outcomeStands(activity.status)) {
    return null
  }

  if (activity.status !== 'not_performed') {
    return activity.performedOn
  }

  const [written] = await tx
    .select({ id: evidence.id })
    .from(evidence)
    .innerJoin(activities, eq(activities.id, evidence.activityId))
    .where(or(eq(activities.id, activity.id), eq(activities.collectiveId, activity.id)))
    .limit(1)

  return written === undefined ? null : activity.performedOn
}

/**
 * The same day for a list that is ordered by it, as SQL over `activities`
 * joined with something: a select of one table alone writes its columns
 * without the table, and the ones inside would name those of the evidence.
 */
export function dayPerformedInList(): SQL<IsoDate | null> {
  return sql<IsoDate | null>`case
    when ${activities.status} in ('signed', 'done') then ${activities.performedOn}
    when ${activities.status} = 'not_performed' and exists (
      select 1 from ${evidence} written
        join ${activities} reported on reported.id = written.activity_id
       where reported.id = ${activities.id} or reported.collective_id = ${activities.id}
    ) then ${activities.performedOn}
  end`
}
