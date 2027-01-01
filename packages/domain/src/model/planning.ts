import { addDays, type Id, type IsoDate } from '@opengewerk/platform-domain'

import type { ActivityId, ActivityStatus } from './activity.js'
import type { AreaId } from './area.js'
import { calendarDay, type Problems } from './fields.js'

/**
 * The planning of the work (#658, section 4.14 of the concept): a board per
 * area with the people and the days of a week, and on it the rounds and work
 * orders given to them. It shows what is given to whom and nothing else
 * (4.16): no sums per person, no load, no ranking.
 */

/** A day a person is not available, from a day to a day, without a reason (#658). */
export type UnavailabilityId = Id<'unavailability'>

export interface Unavailability {
  readonly id: UnavailabilityId
  readonly userId: string
  readonly startsOn: IsoDate
  readonly endsOn: IsoDate
}

export const unavailabilityLimits = {
  /** One entry covers a year at most; a longer absence is not what the board is for. */
  days: 366,
} as const

/** What is wrong with an entry of "nicht verfügbar", by field. */
export function unavailabilityProblems(
  value: Readonly<Record<string, unknown>>,
): Readonly<Problems> {
  const problems: Problems = {}
  const userId = value['userId']
  const startsOn = value['startsOn']
  const endsOn = value['endsOn']

  if (typeof userId !== 'string' || userId.trim() === '') {
    problems['userId'] = 'Gewählt wird die Person, die nicht verfügbar ist.'
  }

  if (!calendarDay(startsOn)) {
    problems['startsOn'] = 'Von ist ein Tag, geschrieben 2026-12-14.'
  }

  if (!calendarDay(endsOn)) {
    problems['endsOn'] = 'Bis ist ein Tag, geschrieben 2026-12-15.'
  }

  if (calendarDay(startsOn) && calendarDay(endsOn)) {
    if (endsOn < startsOn) {
      problems['endsOn'] = 'Bis liegt nicht vor von.'
    } else if (endsOn > addDays(startsOn, unavailabilityLimits.days - 1)) {
      problems['endsOn'] =
        `Ein Eintrag reicht höchstens über ${String(unavailabilityLimits.days)} Tage.`
    }
  }

  return problems
}

/** A round or a work order on the board. */
export interface PlanningItem {
  readonly activityId: ActivityId
  readonly kind: 'round' | 'work_order'
  readonly title: string
  /** The number of a work order, "AU-2026-0031"; none for a round. */
  readonly number: string | null
  /** Where: the property, and the building where there is one. */
  readonly place: string
  readonly dueOn: IsoDate
  readonly plannedFrom: string | null
  readonly plannedUntil: string | null
  readonly performerUserId: string | null
  readonly status: ActivityStatus
}

/** A person on the board, by the name of the account. */
export interface PlanningPerson {
  readonly userId: string
  readonly name: string
}

/** The board of an area for a week, or the own week of a person who gives out no work. */
export interface PlanningBoard {
  /** Whether the board is the own week only: the person gives out no work. */
  readonly own: boolean
  readonly areaId: AreaId | null
  /** The areas the person gives out work in, for the choice of the board. */
  readonly areas: readonly { readonly id: AreaId; readonly name: string }[]
  /** Monday to Friday of the week. */
  readonly days: readonly IsoDate[]
  readonly people: readonly PlanningPerson[]
  readonly items: readonly PlanningItem[]
  /** Rounds and work orders of the area due in the week that nobody of the operator performs yet. */
  readonly unassigned: readonly PlanningItem[]
  readonly unavailable: readonly Unavailability[]
}

/** The Monday of the week a day lies in. */
export function mondayOf(day: IsoDate): IsoDate {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()

  return addDays(day, weekday === 0 ? -6 : 1 - weekday)
}

/** Monday to Friday from a Monday. */
export function workingDaysFrom(monday: IsoDate): IsoDate[] {
  return [0, 1, 2, 3, 4].map((offset) => addDays(monday, offset))
}

export const planningWords = {
  title: 'Einsatzplanung',
  sub: 'Wer macht wann welchen Rundgang und welchen Auftrag, je Bereich.',
  ownSub: 'Deine Woche: was dir zugeteilt ist.',
  unavailable: 'nicht verfügbar',
  unassigned: 'Nicht zugeteilt',
  note: 'Zuteilen und Verschieben ändern dieselbe Zuteilung wie der Rundgang und der Auftrag selbst. Keine Summen je Person, keine Auslastung.',
  ownNote:
    'Die Tafel der anderen sieht, wer zuteilt. Deine Termine kommen auch als Abo in deinen Kalender, unter „Konto“.',
  unavailableHint:
    'Ohne Grund: die Tafel sagt nur, dass an diesen Tagen nichts zugeteilt werden soll. Zugeteiltes an diesen Tagen bleibt stehen und ist markiert.',
  wholeDay: 'Ohne Uhrzeit gilt der ganze Tag.',
} as const

/** The calendar week after ISO 8601: the one its Thursday lies in, counted in its year. */
export function isoWeekOf(day: IsoDate): number {
  const at = new Date(`${day}T00:00:00Z`)
  const thursday = new Date(at.getTime() + (3 - ((at.getUTCDay() + 6) % 7)) * 86_400_000)
  // setUTCFullYear, since Date.UTC reads the years 0 to 99 as 1900 to 1999.
  const yearStart = new Date(0)

  yearStart.setUTCFullYear(thursday.getUTCFullYear(), 0, 1)

  return Math.floor((thursday.getTime() - yearStart.getTime()) / (7 * 86_400_000)) + 1
}

/** The working day before or after a day, over the weekend. */
export function nextWorkingDay(day: IsoDate, step: 1 | -1): IsoDate {
  let next = addDays(day, step)

  while ([0, 6].includes(new Date(`${next}T12:00:00Z`).getUTCDay())) {
    next = addDays(next, step)
  }

  return next
}
