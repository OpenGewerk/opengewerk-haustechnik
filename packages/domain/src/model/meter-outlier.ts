import { addMonths, type IsoDate } from '@opengewerk/platform-domain'

import type { MeterUnit } from './meter.js'
import {
  type ConsumptionInput,
  meterFigure,
  meterRestsOn,
  outlierDefaults,
} from './meter-reading.js'

/**
 * An outlier at a measuring point (#651, section 4.9 of the concept: "ein
 * Wasserverlust fällt auf, bevor die Rechnung kommt", decided on 11.12.2026):
 * a plausible reading whose consumption per day lies above a multiple of the
 * mean of the months before. It is a hint and nothing else: it changes no
 * reading and no deadline. The check for the impossible when a figure is
 * typed in (#120) is another thing and stays where it is.
 *
 * - The multiple is twice the mean as shipped; a measuring point may name its
 *   own (`outlierFactorOf`).
 * - The mean is that of the six months before the period, weighted by days.
 * - A measuring point says nothing before it has readings over six months.
 * - A period with a replacement of its meter or a rest says nothing, and
 *   counts in no mean either: its figures are no consumption of the usual
 *   kind.
 */

/** An outlier, as the hint names it. */
export interface Outlier {
  /** The key date of the reading the outlier is up to, and the one before it. */
  readonly keyDate: IsoDate
  readonly since: IsoDate
  /** The days of the period, its consumption, and that per day, in thousandths of the unit. */
  readonly days: number
  readonly milli: number
  readonly perDayMilli: number
  /** The mean per day of the months before, in thousandths of the unit. */
  readonly meanPerDayMilli: number
}

/** The days from one key date up to the day before the next. */
function daysFrom(from: IsoDate, to: IsoDate): readonly IsoDate[] {
  const days: IsoDate[] = []
  const end = new Date(`${to}T00:00:00Z`)

  for (const at = new Date(`${from}T00:00:00Z`); at < end; at.setUTCDate(at.getUTCDate() + 1)) {
    days.push(at.toISOString().slice(0, 10) as IsoDate)
  }

  return days
}

/**
 * The outlier of the period of a measuring point up to a key date, the one
 * of its last reading unless another is named, or null where there is none:
 * no reading for that key date, too few readings before it, a period with a
 * replacement or a rest, or a consumption within the multiple of the mean.
 * The readings are those that count, as `consumptionByKeyDate` takes them.
 */
export function outlierOf(
  input: ConsumptionInput,
  factor: number = outlierDefaults.factor,
  upTo?: IsoDate,
): Outlier | null {
  const readings = [...input.readings].sort((left, right) =>
    left.keyDate === right.keyDate
      ? left.readOn < right.readOn
        ? -1
        : 1
      : left.keyDate < right.keyDate
        ? -1
        : 1,
  )
  const at =
    upTo === undefined ? readings.length - 1 : readings.findIndex((each) => each.keyDate === upTo)
  const last = readings[at]
  const before = readings[at - 1]
  const first = readings[0]

  if (at < 1 || last === undefined || before === undefined || first === undefined) {
    return null
  }

  const since = addMonths(before.keyDate, -outlierDefaults.months)

  // Readings over six months before the period, or nothing is said.
  if (first.keyDate > since) {
    return null
  }

  const factorOfTheMeter = input.conversionFactor ?? 1
  // A period counts without a replacement of its meter and without a rest.
  // Its days and its consumption are those between the two readings, not
  // between their key dates: a reading taken a few weeks before its key date
  // would otherwise count the wrong days, and a rest between the key dates
  // that is not between the readings would hide what was consumed. Without a
  // replacement, the consumption is the difference of the two readings.
  const usual = (from: (typeof readings)[number], to: (typeof readings)[number]) => {
    const days = daysFrom(from.readOn, to.readOn)

    if (days.length === 0) {
      return null
    }

    if (
      input.exchanges.some(
        (exchange) => exchange.exchangedOn > from.readOn && exchange.exchangedOn <= to.readOn,
      ) ||
      days.some((day) => meterRestsOn(input.pauses, day))
    ) {
      return null
    }

    return { milli: (to.valueMilli - from.valueMilli) * factorOfTheMeter, days: days.length }
  }

  const latest = usual(before, last)

  if (latest === null) {
    return null
  }

  let milli = 0
  let days = 0

  for (let index = 1; index < at; index += 1) {
    const from = readings[index - 1]
    const to = readings[index]

    // A period counts once it reaches into the six months, also one that
    // begins a few days before them, as a key date that moved makes it.
    if (from === undefined || to === undefined || to.keyDate <= since) {
      continue
    }

    const period = usual(from, to)

    if (period !== null) {
      milli += period.milli
      days += period.days
    }
  }

  if (days === 0) {
    return null
  }

  const perDayMilli = latest.milli / latest.days
  const meanPerDayMilli = milli / days

  if (perDayMilli <= 0 || perDayMilli <= factor * meanPerDayMilli) {
    return null
  }

  return {
    keyDate: last.keyDate,
    since: before.keyDate,
    days: latest.days,
    milli: latest.milli,
    perDayMilli,
    meanPerDayMilli,
  }
}

const multiple = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

/** How many times the mean a hint lay, as a page writes it (`2,8`), or null where the mean was nought. */
export function outlierTimes(
  outlier: Pick<Outlier, 'perDayMilli' | 'meanPerDayMilli'>,
): string | null {
  return outlier.meanPerDayMilli > 0
    ? multiple.format(outlier.perDayMilli / outlier.meanPerDayMilli)
    : null
}

/**
 * What a hint says at its measuring point (#651): the consumption of the
 * period, that per day and how it stands to the mean of the months before.
 */
export function outlierSentence(
  outlier: Pick<Outlier, 'days' | 'milli' | 'perDayMilli' | 'meanPerDayMilli'>,
  unit: MeterUnit,
): string {
  const times = outlierTimes(outlier)
  const period = `${meterFigure(outlier.milli, unit)} in ${String(outlier.days)} Tagen, ${meterFigure(outlier.perDayMilli, unit, true)} je Tag`

  return times === null
    ? `${period}, in den sechs Monaten davor kein Verbrauch.`
    : `${period}: das ${times}-Fache des Mittels der letzten sechs Monate (${meterFigure(outlier.meanPerDayMilli, unit, true)} je Tag).`
}
