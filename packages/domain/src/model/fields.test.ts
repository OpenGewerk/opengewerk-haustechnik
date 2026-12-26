import type { IsoDate } from '@opengewerk/platform-domain'
import { describe, expect, it } from 'vitest'

import { activityProblems, workOrderNoteProblems, workOrderPlanProblems } from './activity.js'
import { assetProblems } from './asset.js'
import { collectivePlanProblems } from './collective.js'
import { contractProblems } from './contract.js'
import { contractorProblems } from './contractor.js'
import { defectProblems } from './defect.js'
import { delegationProblems, revocationProblems } from './delegation.js'
import { documentProblems } from './document.js'
import { dismissalProblems } from './duty-record.js'
import { keepingProblems } from './duty-update.js'
import {
  faultCategoryProblems,
  faultRejectionProblems,
  faultReportProblems,
  outsideReportProblems,
} from './fault-report.js'
import {
  apartFromHeldDays,
  calendarDay,
  dayOfAnyYear,
  dayOfCell,
  dayOrAsHeld,
  type Problems,
  required,
} from './fields.js'
import { buildingProblems, floorProblems, propertyProblems } from './location.js'
import { meterExchangeProblems, meterPauseProblems } from './meter-reading.js'
import { ownFieldProblems, ownKindProblems } from './own-kinds.js'

type Check = (record: Readonly<Record<string, unknown>>) => Readonly<Problems>

/** What `required` finds in a record about its field `name`. */
function asked(record: Readonly<Record<string, unknown>>): Problems {
  const problems: Problems = {}

  required(problems, record, 'name', 10, 'Der Name')

  return problems
}

describe('a text a record has to have', () => {
  it('is not asked about where it is not given, as in a change of other fields', () => {
    expect(asked({})).toEqual({})
    expect(asked({ name: undefined })).toEqual({})
  })

  it('is missing where it is emptied, and has a most length', () => {
    for (const name of [null, '', '   ', 5]) {
      expect(asked({ name })).toEqual({ name: 'Der Name fehlt.' })
    }

    expect(asked({ name: ' Anlage ' })).toEqual({})
    expect(asked({ name: 'x'.repeat(11) })).toEqual({ name: 'Der Name hat höchstens 10 Zeichen.' })
  })
})

describe('a day of the calendar', () => {
  it('is one written in full, from the year 1000 on', () => {
    for (const day of ['2026-10-03', '2028-02-29', '1000-01-01', '9999-12-31']) {
      expect(calendarDay(day), day).toBe(true)
    }

    for (const none of [
      '2026-02-30',
      '2027-02-29',
      '03.10.2026',
      '2026-10-3',
      '',
      null,
      20261003,
    ]) {
      expect(calendarDay(none), String(none)).toBe(false)
    }
  })

  it('is none with a year half typed, which a date field hands on as 0026 or 0266 (#748)', () => {
    for (const half of ['0002-10-01', '0026-10-01', '0266-10-01', '0999-12-31', '20266-10-01']) {
      expect(calendarDay(half), half).toBe(false)
    }

    expect(contractProblems({ startsOn: '0026-03-01' })).toEqual({
      startsOn: 'Der Beginn ist ein Tag, geschrieben 2026-10-03.',
    })
  })
})

describe('a day from before the year 1000', () => {
  it('is known as one, leap days included, where a device from before sends it (#748)', () => {
    for (const day of ['0002-10-01', '0020-10-01', '0202-10-01', '0004-02-29', '2026-10-01']) {
      expect(dayOfAnyYear(day), day).toBe(true)
    }

    for (const none of [
      '0000-10-01',
      '0003-02-29',
      '0100-02-29',
      '0202-13-01',
      '202-10-01',
      '',
      null,
    ]) {
      expect(dayOfAnyYear(none), String(none)).toBe(false)
    }
  })

  it('is none in the cell of a list (#748)', () => {
    expect(dayOfCell('31.01.2026')).toBe('2026-01-31')
    expect(dayOfCell('2026-01-31')).toBe('2026-01-31')
    expect(dayOfCell('31.01.0026')).toBeNull()
    expect(dayOfCell('0026-01-31')).toBeNull()
    expect(dayOfCell('31.02.2026')).toBeNull()
  })
})

describe('a day held from before it had a whole year (#748)', () => {
  it('may stay as it was, and nothing else that is no day', () => {
    expect(dayOrAsHeld('0026-10-01', '0026-10-01')).toBe(true)
    expect(dayOrAsHeld('2026-10-01', null)).toBe(true)

    for (const [value, held] of [
      ['0026-10-02', '0026-10-01'],
      ['0026-10-01', undefined],
      ['2026-02-30', '2026-02-30'],
      ['bald', 'bald'],
      [null, null],
    ]) {
      expect(dayOrAsHeld(value, held), String(value)).toBe(false)
    }
  })

  it('is not what keeps the rest from being changed, one written anew or in the wrong order is', () => {
    const problems = { startsOn: 'Kein Tag.', title: 'Die Bezeichnung fehlt.' }

    expect(
      apartFromHeldDays(
        problems,
        { startsOn: '0026-10-01', title: '' },
        { startsOn: '0026-10-01' },
      ),
    ).toEqual({ title: 'Die Bezeichnung fehlt.' })
    expect(
      apartFromHeldDays(
        problems,
        { startsOn: '0026-10-02', title: '' },
        { startsOn: '0026-10-01' },
      ),
    ).toEqual(problems)
    expect(
      apartFromHeldDays(
        problems,
        { startsOn: '2026-10-02', title: '' },
        { startsOn: '2026-10-02' },
      ),
    ).toEqual(problems)
  })
})

describe('the checks that ask a text a record has to have (#472)', () => {
  // A change names only the fields it changes, and the route of a new record
  // hands in null for each such field it was not given.
  const onlyWhatIsGiven: readonly (readonly [string, string, Check])[] = [
    ['an activity', 'title', activityProblems],
    ['a note of a work order', 'text', workOrderNoteProblems],
    ['an asset', 'kind', assetProblems],
    ['an asset', 'name', assetProblems],
    ['a contract', 'title', contractProblems],
    ['a contractor', 'name', contractorProblems],
    ['a defect', 'description', (record) => defectProblems(record)],
    ['a document', 'title', documentProblems],
    ['a property', 'name', propertyProblems],
    ['a property', 'street', propertyProblems],
    ['a property', 'city', propertyProblems],
    ['a building', 'name', buildingProblems],
    ['a floor', 'name', floorProblems],
    ['an exchange of a meter', 'newNumber', meterExchangeProblems],
    ['a pause of a meter', 'reason', meterPauseProblems],
    ['an own kind', 'label', (record) => ownKindProblems(record, [])],
    ['an own field', 'label', ownFieldProblems],
  ]

  it.each(onlyWhatIsGiven)(
    'of %s leave out the field %s where it is not given, and find it missing as null',
    (_, field, check) => {
      expect(check({})[field]).toBeUndefined()
      expect(check({ [field]: null })[field]).toMatch(/ fehlt\.$/u)
    },
  )

  // Asked only of something new, so a field that was not given is missing.
  const ofSomethingNew: readonly (readonly [string, string, Check])[] = [
    ['a fault report', 'description', faultReportProblems],
    ['a report without an account', 'description', outsideReportProblems],
    ['a rejection of a fault report', 'reason', faultRejectionProblems],
    ['a category of faults', 'name', faultCategoryProblems],
    ['a plan of work orders', 'title', workOrderPlanProblems],
    ['a plan of a collective', 'title', collectivePlanProblems],
    ['a delegation', 'tasks', delegationProblems],
    ['a delegation', 'powers', delegationProblems],
    [
      'a revocation',
      'reason',
      (record) =>
        revocationProblems(record, { endsOn: '2027-12-31' as IsoDate }, '2026-10-20' as IsoDate),
    ],
    ['a dismissal', 'reason', dismissalProblems],
    ['a keeping', 'reason', keepingProblems],
  ]

  it.each(ofSomethingNew)(
    'of %s find the field %s missing where it is not given',
    (_, field, check) => {
      expect(check({})[field]).toMatch(/ fehlt\.$/u)
    },
  )
})
