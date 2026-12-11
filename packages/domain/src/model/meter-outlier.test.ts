import type { IsoDate } from '@opengewerk/platform-domain'
import { describe, expect, it } from 'vitest'

import { outlierOf, outlierSentence, outlierTimes } from './meter-outlier.js'
import {
  isOutlierFactor,
  meterPointProblems,
  outlierFactorOf,
  outlierFactorWords,
} from './meter-reading.js'

const day = (value: string) => value as IsoDate

/** Monthly readings from the 1st of March, each month the step in thousandths after the one before. */
function monthly(steps: readonly number[], start = 4_000_000) {
  let value = start

  return steps.map((step, index) => {
    value += index === 0 ? 0 : step
    const month = String(3 + index).padStart(2, '0')

    return { keyDate: day(`2026-${month}-01`), readOn: day(`2026-${month}-01`), valueMilli: value }
  })
}

const nothing = { exchanges: [], pauses: [], conversionFactor: null }

describe('an outlier at a measuring point (#651)', () => {
  // March to September: six months of about 50 a month, then 133 up to October.
  const usual = [0, 50_000, 48_000, 52_000, 51_000, 49_000, 50_000]

  it('is a jump above twice the mean of the six months before, and a usual consumption is none', () => {
    const jumped = outlierOf({ ...nothing, readings: monthly([...usual, 133_000]) })

    expect(jumped).toEqual({
      keyDate: day('2026-10-01'),
      since: day('2026-09-01'),
      days: 30,
      milli: 133_000,
      perDayMilli: 133_000 / 30,
      meanPerDayMilli: 300_000 / 184,
    })
    expect(outlierOf({ ...nothing, readings: monthly([...usual, 60_000]) })).toBeNull()
  })

  it('takes the multiple of the measuring point', () => {
    const readings = monthly([...usual, 133_000])

    expect(outlierOf({ ...nothing, readings }, 3)).toBeNull()
    expect(outlierOf({ ...nothing, readings }, 2.5)).not.toBeNull()
  })

  it('says nothing before it has readings over six months', () => {
    // From April: five months before the period.
    expect(outlierOf({ ...nothing, readings: monthly([...usual, 133_000]).slice(1) })).toBeNull()
  })

  it('says nothing for a period with a replacement of its meter, and leaves one out of the mean', () => {
    const readings = monthly([...usual, 133_000])

    expect(
      outlierOf({
        ...nothing,
        readings,
        exchanges: [{ exchangedOn: day('2026-09-20'), oldEndMilli: 4_300_000, newStartMilli: 0 }],
      }),
    ).toBeNull()

    // A replacement in June takes June out of the mean, and October stays an outlier.
    expect(
      outlierOf({
        ...nothing,
        readings: monthly([...usual, 133_000]),
        exchanges: [
          { exchangedOn: day('2026-06-15'), oldEndMilli: 4_170_000, newStartMilli: 4_170_000 },
        ],
      })?.keyDate,
    ).toBe(day('2026-10-01'))
  })

  it('says nothing for a period the measuring point rests in', () => {
    expect(
      outlierOf({
        ...nothing,
        readings: monthly([...usual, 133_000]),
        pauses: [{ startsOn: day('2026-09-10'), endsOn: day('2026-09-12') }],
      }),
    ).toBeNull()
  })

  it('is asked for a key date of its own, and for none without a reading there', () => {
    const readings = monthly([...usual, 133_000, 50_000])

    expect(outlierOf({ ...nothing, readings })).toBeNull()
    expect(outlierOf({ ...nothing, readings }, 2, day('2026-10-01'))?.milli).toBe(133_000)
    expect(outlierOf({ ...nothing, readings }, 2, day('2026-12-01'))).toBeNull()
  })

  it('names a consumption where there was none before', () => {
    const empty = outlierOf({ ...nothing, readings: monthly([0, 0, 0, 0, 0, 0, 0, 3_000]) })

    expect(empty?.meanPerDayMilli).toBe(0)
    expect(outlierOf({ ...nothing, readings: monthly([0, 0, 0, 0, 0, 0, 0, 0]) })).toBeNull()
  })
})

describe('the six months of the mean (#651)', () => {
  it('take a period that reaches into them, though it begins a day before', () => {
    const at = (keyDate: string, valueMilli: number) => ({
      keyDate: day(keyDate),
      readOn: day(keyDate),
      valueMilli,
    })
    // The key date moved from the 1st to the 2nd: the six months before the
    // 2nd of September begin on the 2nd of March, and March counts all the same.
    const readings = [
      at('2026-02-01', 0),
      at('2026-03-01', 50_000),
      at('2026-04-01', 400_000),
      at('2026-05-01', 450_000),
      at('2026-06-01', 500_000),
      at('2026-07-01', 550_000),
      at('2026-08-01', 600_000),
      at('2026-09-02', 650_000),
      at('2026-10-02', 780_000),
    ]

    // With the 350 of March in the mean, 130 in October is no outlier.
    expect(outlierOf({ ...nothing, readings })).toBeNull()
  })
})

describe('the days of a period (#651)', () => {
  it('are those between its readings, not between their key dates', () => {
    // A thousandth a day, read on the 1st from March and then on the 18th of
    // August and the 15th of October, which count for September and October.
    const at = (keyDate: string, readOn: string, valueMilli: number) => ({
      keyDate: day(keyDate),
      readOn: day(readOn),
      valueMilli,
    })
    const readings = [
      at('2026-03-01', '2026-03-01', 0),
      at('2026-04-01', '2026-04-01', 31_000),
      at('2026-05-01', '2026-05-01', 61_000),
      at('2026-06-01', '2026-06-01', 92_000),
      at('2026-07-01', '2026-07-01', 122_000),
      at('2026-08-01', '2026-08-01', 153_000),
      at('2026-09-01', '2026-08-18', 170_000),
      at('2026-10-01', '2026-10-15', 228_000),
    ]

    expect(outlierOf({ ...nothing, readings })).toBeNull()
  })
})

describe('a rest of a period (#651)', () => {
  it('counts where it lies between the readings, not where it lies between their key dates', () => {
    const at = (keyDate: string, readOn: string, valueMilli: number) => ({
      keyDate: day(keyDate),
      readOn: day(readOn),
      valueMilli,
    })
    // About a thousandth a day, then 4 a day from the 10th to the 31st of
    // August; the rest in September lies between the key dates of that
    // period, not between its readings.
    const readings = [
      at('2026-02-01', '2026-02-01', 0),
      at('2026-03-01', '2026-03-01', 28_000),
      at('2026-04-01', '2026-04-01', 59_000),
      at('2026-05-01', '2026-05-01', 89_000),
      at('2026-06-01', '2026-06-01', 120_000),
      at('2026-07-01', '2026-07-01', 150_000),
      at('2026-09-01', '2026-08-10', 190_000),
      at('2026-10-01', '2026-08-31', 274_000),
    ]
    const rest = { startsOn: day('2026-09-01'), endsOn: day('2026-09-30') }

    expect(outlierOf({ ...nothing, readings, pauses: [rest] })).not.toBeNull()
  })
})

describe('the multiple a measuring point names (#651)', () => {
  it('is 1,1 to 100 with one place after the comma, twice the mean where none is named', () => {
    expect([1.1, 2, 2.5, 100].every(isOutlierFactor)).toBe(true)
    expect([1, 1.05, 100.1, 2.55, Number.NaN, '2'].some(isOutlierFactor)).toBe(false)
    expect(outlierFactorOf(null)).toBe(2)
    expect(outlierFactorOf({ outlierFactorTenths: null })).toBe(2)
    expect(outlierFactorOf({ outlierFactorTenths: 25 })).toBe(2.5)
    expect(meterPointProblems({ outlierFactor: 1 })).toEqual({ outlierFactor: outlierFactorWords })
    expect(meterPointProblems({ outlierFactor: null })).toEqual({})
  })
})

describe('what a hint says (#651)', () => {
  it('names the period, the day and the multiple, or that there was nothing before', () => {
    const hint = { days: 30, milli: 132_900, perDayMilli: 4_430, meanPerDayMilli: 1_600 }

    expect(outlierTimes(hint)).toBe('2,8')
    expect(outlierSentence(hint, 'cubic_metres')).toBe(
      '132,9 m³ in 30 Tagen, 4,43 m³ je Tag: das 2,8-Fache des Mittels der letzten sechs Monate (1,60 m³ je Tag).',
    )
    expect(outlierSentence({ ...hint, meanPerDayMilli: 0 }, 'cubic_metres')).toBe(
      '132,9 m³ in 30 Tagen, 4,43 m³ je Tag, in den sechs Monaten davor kein Verbrauch.',
    )
  })
})
