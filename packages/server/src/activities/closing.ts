import {
  type Activity,
  activityClosable,
  type ActivityId,
  type IsoDate,
  outcomeStands,
} from '@opengewerk/haustechnik-domain'
import type { TenantTransaction } from '@opengewerk/platform-server'
import { and, eq, inArray, isNull } from 'drizzle-orm'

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
 * the same status, and its evidence tells the two apart.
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
    .where(eq(evidence.activityId, activity.id))
    .limit(1)

  return written === undefined ? null : activity.performedOn
}
