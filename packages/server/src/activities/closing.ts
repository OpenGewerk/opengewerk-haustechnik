import {
  type Activity,
  activityClosable,
  type ActivityId,
  type IsoDate,
  outcomeStands,
} from '@opengewerk/haustechnik-domain'
import type { TenantTransaction } from '@opengewerk/platform-server'
import { and, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'

import { activities, activityDuties, evidence, evidenceVoidings } from '../database/schema/index.js'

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
 * The day the office names as the one an activity was performed on (#731),
 * for a query over `activities`: with its signature or the report of a
 * contractor, and not before. A device sets the day as soon as somebody
 * begins, and one closed afterwards as not performed was not performed on it;
 * the report of a contractor leaves the same status, and its evidence tells
 * the two apart. One declared invalid or replaced by its correction tells
 * nothing: a round opened again and closed then has the evidence of its first
 * signature still (#734). A collective activity holds neither itself: both lie
 * at its parts, and its day is the last of theirs.
 *
 * The columns name their table in the text: a select of one table alone
 * would write them without it, and the ones inside would name the parts.
 */
const dayPerformedWhile = (status: SQL): SQL<IsoDate | null> => sql`case
  when ${status} in ('signed', 'done') or (
    ${status} = 'not_performed' and exists (
      select 1 from ${evidence} written
       where written.activity_id in (
         select reported.id from ${activities} reported
          where reported.id = activities.id or reported.collective_id = activities.id
       ) and not exists (
         select 1 from ${evidenceVoidings} voided where voided.evidence_id = written.id
       ) and not exists (
         select 1 from ${evidence} correction where correction.replaces_evidence_id = written.id
       )
    )
  ) then case
    when activities.collective_kind is null then activities.performed_on
    else (
      select max(part.performed_on) from ${activities} part
       where part.collective_id = activities.id and part.deleted_at is null
    )
  end
end`

/** That day of each activity a query reads. */
export const dayPerformed = dayPerformedWhile(sql`activities.status`)

/**
 * That day of one activity, for its page, beside the status the page has
 * read: signed or turned back between the two reads, a day would stand beside
 * "begun", or none beside "signed".
 */
export async function dayPerformedOf(
  tx: TenantTransaction,
  activity: Pick<Activity, 'id' | 'status'>,
): Promise<IsoDate | null> {
  if (!outcomeStands(activity.status)) {
    return null
  }

  const [row] = await tx
    .select({
      day: sql<IsoDate | null>`to_char(${dayPerformedWhile(sql`${activity.status}::text`)}, 'YYYY-MM-DD')`,
    })
    .from(activities)
    .where(eq(activities.id, activity.id))

  return row?.day ?? null
}
