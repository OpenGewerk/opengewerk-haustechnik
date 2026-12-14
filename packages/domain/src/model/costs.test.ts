import { describe, expect, it } from 'vitest'

import {
  centsFrom,
  contractMonths,
  costCenterProblem,
  costLimits,
  contractShares,
  costsBy,
  costSettingsProblems,
  euros,
  materialCents,
  monthsIn,
  ownWorkCents,
  rateOf,
  tradeOf,
} from './costs.js'

const term = {
  startsOn: '2026-03-15',
  endsOn: null,
  renewalMonths: null,
  noticeAmount: null,
  noticeUnit: null,
  cancelledTo: null,
}

describe('the settings of the view of costs', () => {
  it('needs a standard rate once switched on, and a rate per trade only for a trade of KG 410 to 490', () => {
    expect(costSettingsProblems({ enabled: false, standardRateCents: null })).toEqual({})
    expect(costSettingsProblems({ enabled: true, standardRateCents: null })).toEqual({
      standardRateCents: 'Eingeschaltet braucht die Kostensicht einen Standardsatz.',
    })
    expect(
      costSettingsProblems({
        enabled: true,
        standardRateCents: 6500,
        tradeRatesCents: { '420': 7200 },
      }),
    ).toEqual({})
    expect(
      costSettingsProblems({
        enabled: true,
        standardRateCents: 6500,
        tradeRatesCents: { '412': 7200 },
      }),
    ).toHaveProperty('tradeRatesCents')
    expect(costSettingsProblems({ enabled: true, standardRateCents: -1 })).toHaveProperty(
      'standardRateCents',
    )
  })

  it('takes the rate of the trade where it has one, else the standard', () => {
    const settings = { enabled: true, standardRateCents: 6500, tradeRatesCents: { '420': 7200 } }

    expect(rateOf(settings, '420')).toBe(7200)
    expect(rateOf(settings, '440')).toBe(6500)
    expect(rateOf(settings, null)).toBe(6500)
    expect(tradeOf('421')).toBe('420')
    expect(tradeOf('420')).toBe('420')
    // Exact where the product lies beyond what a floating point number holds.
    expect(materialCents(90_072_501, 99_999_999)).toBe(9_007_250_009_927)
    expect(materialCents(1500, 1)).toBe(2)
    expect(materialCents(1499, 1)).toBe(1)
    expect(tradeOf(null)).toBeNull()
  })
})

describe('the amounts of the view of costs', () => {
  it('reads and writes euros as they are typed in Germany', () => {
    expect(centsFrom('4.800,00')).toBe(480_000)
    expect(centsFrom('65,5')).toBe(6550)
    expect(centsFrom('72')).toBe(7200)
    expect(centsFrom('')).toBeNull()
    expect(centsFrom('zwölf')).toBe('zwölf')
    expect(euros(480_000)).toBe('4.800,00 €')
  })

  it('reckons own work by the minutes and the rate, and material by the thousandths and the price', () => {
    expect(ownWorkCents(90, 6500)).toBe(9750)
    expect(ownWorkCents(1, 6500)).toBe(108)
    expect(materialCents(2500, 1999)).toBe(4998)
  })

  it('spreads a flat rate per year over the months the contract runs and what it covers, adding up', () => {
    expect(monthsIn('2026-01-15', '2026-04-30')).toEqual(['2026-02-01', '2026-03-01', '2026-04-01'])
    // From the middle of March: March counts whole, January and February not.
    expect(contractMonths(term, '2026-01-01', '2026-06-30')).toBe(4)
    // Ended with notice at the end of April: March and April.
    expect(contractMonths({ ...term, cancelledTo: '2026-04-30' }, '2026-01-01', '2026-12-31')).toBe(
      2,
    )

    const shares = contractShares(480_000, 3, [
      { buildingId: 'b1', assetId: 'a1', trade: '420' },
      { buildingId: 'b1', assetId: 'a2', trade: '440' },
      { buildingId: 'b2', assetId: null, trade: null },
    ])

    expect(shares.map((share) => share.cents)).toEqual([40_000, 40_000, 40_000])
    expect(
      contractShares(100, 1, [
        { buildingId: 'b1', assetId: null, trade: null },
        { buildingId: 'b2', assetId: null, trade: null },
        { buildingId: 'b3', assetId: null, trade: null },
      ]).reduce((sum, share) => sum + share.cents, 0),
    ).toBe(8)
  })

  it('sums the shares by a key, each kind apart and in all', () => {
    const sums = costsBy(
      [
        { buildingId: 'b1', assetId: null, trade: '420', kind: 'own', cents: 100 },
        { buildingId: 'b1', assetId: null, trade: null, kind: 'material', cents: 50 },
        { buildingId: null, assetId: null, trade: null, kind: 'orders', cents: 7 },
      ],
      (share) => share.buildingId,
    )

    expect(sums.get('b1')).toEqual({ own: 100, material: 50, orders: 0, contracts: 0, total: 150 })
    expect(sums.get(null)).toEqual({ own: 0, material: 0, orders: 7, contracts: 0, total: 7 })
  })

  it('reads an amount with one euro sign at its end, and leaves anything else as typed (#660)', () => {
    expect(centsFrom('4.800,00 €')).toBe(480_000)
    expect(centsFrom('65,5')).toBe(6550)
    expect(centsFrom('10 € 20')).toBe('10 € 20')
    expect(centsFrom('1 000')).toBe('1 000')
  })

  it('counts a cost centre in characters, as the database does (#660)', () => {
    expect(costCenterProblem('😀'.repeat(costLimits.costCenter))).toBeNull()
    expect(costCenterProblem('x'.repeat(costLimits.costCenter + 1))).not.toBeNull()
  })

  it('counts no month after the end of a contract that is not renewed (#660)', () => {
    const term = {
      startsOn: '2026-03-15',
      endsOn: '2026-04-30',
      renewalMonths: null,
      noticeAmount: null,
      noticeUnit: null,
      cancelledTo: null,
    }

    expect(contractMonths(term, '2026-03-01', '2026-06-30')).toBe(2)
  })
})
