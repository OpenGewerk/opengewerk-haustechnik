import { dayOfCell as dayWritten, type IsoDate } from '@opengewerk/platform-domain'
import { isCalendarDay } from '@opengewerk/platform-domain/calendar-day'

/**
 * What the checks of the records share: one sentence per field, and the
 * shapes a text or a whole number has to have. The same functions run in the
 * form on a device, in the sync and in a route, so that each says the same
 * sentence about the same mistake.
 */
export type Problems = Record<string, string>

/**
 * A text the record has to have, named by its subject ("Die Bezeichnung").
 * Undefined is a field that was not given, as in a change of other fields,
 * and is not asked about; null or nothing but spaces is a field that was
 * emptied. A check of a new record hands in null for what was not given, so
 * that a field left out is missing as one that was emptied (#472).
 */
export function required(
  problems: Problems,
  record: Readonly<Record<string, unknown>>,
  field: string,
  most: number,
  subject: string,
): void {
  const value = record[field]

  if (value === undefined) {
    return
  }

  if (typeof value !== 'string' || value.trim() === '') {
    problems[field] = `${subject} fehlt.`
  } else if (value.trim().length > most) {
    problems[field] = `${subject} hat höchstens ${String(most)} Zeichen.`
  }
}

/** A text the record may leave empty. */
export function optional(
  problems: Problems,
  record: Readonly<Record<string, unknown>>,
  field: string,
  most: number,
  sentence: string,
): void {
  const value = record[field]

  if (value === undefined || value === null) {
    return
  }

  if (typeof value !== 'string' || value.trim().length > most) {
    problems[field] = sentence
  }
}

/**
 * A choice of a list the record may leave empty. Undefined and null are not
 * asked about; a value that is not on the list gets the sentence.
 */
export function oneOf(
  problems: Problems,
  record: Readonly<Record<string, unknown>>,
  field: string,
  values: readonly string[],
  sentence: string,
): void {
  const value = record[field]

  if (value !== undefined && value !== null && !values.includes(value as string)) {
    problems[field] = sentence
  }
}

export function wholeFromTo(value: unknown, least: number, most: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most
}

/**
 * Whether a value is a day of the calendar written in ISO 8601, `2026-10-03`
 * and not `2026-02-30`, as the foundation asks it. A year before 1000 is one
 * only half typed: a date field hands on `0026` for a year typed with two
 * digits, and `0266` for one with a digit too many.
 */
export function calendarDay(value: unknown): value is string {
  return isCalendarDay(value)
}

/**
 * Whether a value is a day of the calendar in any year, `0202-10-01` among
 * them: what a device from before #748 sends on the way to a year typed in
 * full. Only for what such a device has waiting; what counts is asked with
 * `calendarDay`.
 */
export function dayOfAnyYear(value: unknown): value is string {
  // The Gregorian calendar repeats after 400 years, leap years included.
  return (
    typeof value === 'string' &&
    /^\d{4}-/.test(value) &&
    value >= '0001' &&
    isCalendarDay(`${String((Number(value.slice(0, 4)) % 400) + 2000)}${value.slice(4)}`)
  )
}

/**
 * Whether a value may stand where a day is asked for: a day, or what stood
 * there before, where that is one with a year half typed from before such
 * days were refused (#748).
 */
export function dayOrAsHeld(value: unknown, held: unknown): boolean {
  return calendarDay(value) || (value === held && dayOfAnyYear(value))
}

/**
 * What is wrong with a record as a change leaves it, without what is said of
 * a day the change leaves as it was: one with a year half typed, held from
 * before such days were refused (#748), keeps nobody from changing the rest.
 * One written anew is asked about like any other.
 */
export function apartFromHeldDays(
  problems: Readonly<Problems>,
  values: Readonly<Record<string, unknown>>,
  held: Readonly<Record<string, unknown>>,
): Readonly<Problems> {
  return Object.fromEntries(
    Object.entries(problems).filter(
      ([field]) => calendarDay(values[field]) || !dayOrAsHeld(values[field], held[field]),
    ),
  )
}

/**
 * The day a cell of a list names, as the foundation reads it, and none before
 * the year 1000: "31.01.0026" is a year cut short in a list as in a form.
 */
export function dayOfCell(text: string): IsoDate | null {
  const day = dayWritten(text)

  return calendarDay(day) ? day : null
}
