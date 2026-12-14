import { addMonths, type IsoDate } from '@opengewerk/platform-domain'

import { type ContractTerm, termEnd } from './contract.js'
import { costGroupAbove } from './cost-group.js'
import type { Problems } from './fields.js'

/**
 * The view of the costs (section 4.16 of the concept, #660): per building,
 * per trade and per asset over a period, own work against the work of
 * others. A view on request, switched off as shipped, and no bookkeeping: no
 * invoice, no account, no tax.
 *
 * Own work is the time a work order took (#118) times the hourly rate of its
 * trade, one rate for all and one per trade where it differs. Never a rate
 * per role or per person and never a figure per person: the hours count per
 * work order and place, the way they were recorded. Material is the quantity
 * taken times the price of the article in the stores. The work of others is
 * the amount at a work order of a contractor and the flat rate of a contract,
 * spread evenly over the months it runs and the assets and buildings it
 * covers.
 */

/** The bounds of what the view takes. */
export const costLimits = {
  /** A rate per hour, up to ten thousand euros. */
  rateCents: 1_000_000,
  /** An amount at a work order or a flat rate per year, up to twenty million euros. */
  amountCents: 2_000_000_000,
  /** A cost centre as the operator names it. */
  costCenter: 40,
} as const

/** The trades a rate may be set for: the cost groups of the second level of DIN 276, 410 to 490. */
export const costTrades = ['410', '420', '430', '440', '450', '460', '470', '480', '490'] as const

export type CostTrade = (typeof costTrades)[number]

/** What the operator set for the view. */
export interface CostSettings {
  readonly enabled: boolean
  /** The rate per hour for every trade without one of its own, in cents. */
  readonly standardRateCents: number | null
  /** A rate per hour for a trade where it differs, in cents. */
  readonly tradeRatesCents: Readonly<Partial<Record<CostTrade, number>>>
}

/** As shipped: switched off. */
export const shippedCostSettings: CostSettings = {
  enabled: false,
  standardRateCents: null,
  tradeRatesCents: {},
}

function centsIn(value: unknown, most: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= most
}

/** What is wrong with the settings of the view, one sentence per field. */
export function costSettingsProblems(
  settings: Readonly<Record<string, unknown>>,
): Readonly<Problems> {
  const problems: Problems = {}
  const enabled = settings['enabled']
  const standard = settings['standardRateCents']
  const trades = settings['tradeRatesCents']

  if (typeof enabled !== 'boolean') {
    problems['enabled'] = 'Die Kostensicht ist ein- oder ausgeschaltet.'
  }

  if (standard !== null && standard !== undefined && !centsIn(standard, costLimits.rateCents)) {
    problems['standardRateCents'] = 'Der Standardsatz ist ein Betrag von 0 bis 10.000 € je Stunde.'
  } else if (enabled === true && (standard === null || standard === undefined)) {
    problems['standardRateCents'] = 'Eingeschaltet braucht die Kostensicht einen Standardsatz.'
  }

  if (trades !== undefined) {
    if (typeof trades !== 'object' || trades === null || Array.isArray(trades)) {
      problems['tradeRatesCents'] = 'Die Sätze je Gewerk sind eine Liste von Gewerk und Betrag.'
    } else if (
      !Object.entries(trades).every(
        ([trade, cents]) =>
          (costTrades as readonly string[]).includes(trade) && centsIn(cents, costLimits.rateCents),
      )
    ) {
      problems['tradeRatesCents'] =
        'Ein Satz gilt für ein Gewerk von KG 410 bis 490 und ist ein Betrag von 0 bis 10.000 € je Stunde.'
    }
  }

  return problems
}

/** What is wrong with a cost centre, or nothing. */
export function costCenterProblem(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null
  }

  // Counted in characters, as the database counts them, not in UTF-16 units.
  return typeof value === 'string' && [...value.trim()].length <= costLimits.costCenter
    ? null
    : `Die Kostenstelle hat höchstens ${String(costLimits.costCenter)} Zeichen.`
}

/** What is wrong with an amount in cents, or nothing. */
export function amountProblem(value: unknown, subject: string): string | null {
  if (value === undefined || value === null) {
    return null
  }

  return centsIn(value, costLimits.amountCents)
    ? null
    : `${subject} ist ein Betrag von 0 bis 20.000.000 €.`
}

/**
 * Cents from what somebody typed, "4.800,00", "4800" or "65,5": null for
 * nothing, the text itself where it is no amount, so that a check names it.
 */
export function centsFrom(typed: string | undefined | null): number | string | null {
  const text = (typed ?? '').trim()

  if (text === '') {
    return null
  }

  // One euro sign at the end at most; a space or a sign between the digits
  // leaves the text as it is, so that the check names it. Cut without a
  // pattern: one with a run of spaces takes long on a text of many.
  const plain = text.endsWith('€') ? text.slice(0, -1).trimEnd() : text

  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(plain)) {
    return text
  }

  const [whole = '0', fraction = ''] = plain.replaceAll('.', '').split(',')

  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

/** "4.800,00 €" of cents. */
export function euros(cents: number): string {
  return `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
}

/** The rate of a trade: its own where set, else the standard. */
export function rateOf(settings: CostSettings, trade: string | null): number {
  const own = trade === null ? undefined : settings.tradeRatesCents[trade as CostTrade]

  return own ?? settings.standardRateCents ?? 0
}

/** The trade of an asset kind's cost group: 412 belongs to 410. */
export function tradeOf(costGroup: string | null): string | null {
  return costGroup === null ? null : costGroupAbove(costGroup)
}

/** One amount of the view, where it lies. */
export interface CostShare {
  readonly buildingId: string | null
  readonly assetId: string | null
  readonly trade: string | null
  readonly kind: 'own' | 'material' | 'orders' | 'contracts'
  readonly cents: number
}

/** The sums of one row of the view. */
export interface CostSums {
  readonly own: number
  readonly material: number
  readonly orders: number
  readonly contracts: number
  readonly total: number
}

const none: CostSums = { own: 0, material: 0, orders: 0, contracts: 0, total: 0 }

function added(sums: CostSums, share: CostShare): CostSums {
  return {
    ...sums,
    [share.kind]: sums[share.kind] + share.cents,
    total: sums.total + share.cents,
  }
}

/** The shares summed by a key, null for a share without one. */
export function costsBy(
  shares: readonly CostShare[],
  key: (share: CostShare) => string | null,
): ReadonlyMap<string | null, CostSums> {
  const sums = new Map<string | null, CostSums>()

  for (const share of shares) {
    const at = key(share)

    sums.set(at, added(sums.get(at) ?? none, share))
  }

  return sums
}

/** The cents of own work: minutes times the rate per hour, rounded to the cent. */
export function ownWorkCents(minutes: number, rateCents: number): number {
  return roundedShare(minutes, rateCents, 60)
}

/** The cents of material: thousandths of a unit times the price of one unit, rounded to the cent. */
export function materialCents(quantityMilli: number, priceCents: number): number {
  return roundedShare(quantityMilli, priceCents, 1000)
}

/**
 * A times b divided by c, rounded half up as `Math.round` does, in whole
 * numbers: the product of a large quantity and a large price lies beyond
 * what a floating point number holds exactly.
 */
function roundedShare(a: number, b: number, c: number): number {
  const twice = 2n * BigInt(a) * BigInt(b) + BigInt(c)
  const below = 2n * BigInt(c)
  // Division towards minus infinity, also for a negative quantity.
  const quotient = twice / below - (twice % below < 0n ? 1n : 0n)

  return Number(quotient)
}

/** The first days of the months whose first day lies in a period. */
export function monthsIn(from: IsoDate, until: IsoDate): IsoDate[] {
  const months: IsoDate[] = []
  let month = `${from.slice(0, 7)}-01` as IsoDate

  if (month < from) {
    month = addMonths(month, 1)
  }

  while (month <= until) {
    months.push(month)
    month = addMonths(month, 1)
  }

  return months
}

/** The last day of the month a first day opens. */
function monthEnd(first: IsoDate): IsoDate {
  const next = new Date(`${addMonths(first, 1)}T12:00:00Z`)

  next.setUTCDate(next.getUTCDate() - 1)

  return next.toISOString().slice(0, 10) as IsoDate
}

/**
 * The months of a period a contract runs in, counted by their first day in
 * the period: a month counts whole where the contract runs on one of its
 * days. A twelfth of the flat rate per year falls on each.
 */
export function contractMonths(term: ContractTerm, from: IsoDate, until: IsoDate): number {
  return monthsIn(from, until).filter((first) => {
    const last = monthEnd(first)

    if (term.startsOn > last) {
      return false
    }

    const end = termEnd(term, first)

    return end === null || end >= first
  }).length
}

/** The cents of a flat rate per year over a period: a twelfth per month the contract runs. */
function flatRateCents(annualCents: number, months: number): number {
  return Math.round((annualCents * months) / 12)
}

/**
 * The share of one item of a contract in its flat rate over a period, by the
 * place of the item among all it covers (`rank`, from 0): evenly spread and
 * rounded to the cent so that the shares of all items add up to the rate,
 * and the same for an item whatever else is counted beside it.
 */
export function contractShareAt(
  annualCents: number,
  months: number,
  covered: number,
  rank: number,
): number {
  if (covered <= 0 || rank < 0 || rank >= covered) {
    return 0
  }

  const whole = flatRateCents(annualCents, months)

  return Math.floor((whole * (rank + 1)) / covered) - Math.floor((whole * rank) / covered)
}

/**
 * The shares of a flat rate per year over a period, spread over everything
 * the contract covers in this order; they add up to the rate.
 */
export function contractShares(
  annualCents: number,
  months: number,
  covered: readonly Pick<CostShare, 'buildingId' | 'assetId' | 'trade'>[],
): CostShare[] {
  if (flatRateCents(annualCents, months) === 0) {
    return []
  }

  return covered.map((place, rank) => ({
    ...place,
    kind: 'contracts',
    cents: contractShareAt(annualCents, months, covered.length, rank),
  }))
}

/** One row of the view: where, and what it cost. */
export interface CostRow {
  readonly id: string | null
  readonly label: string
  /** The number of an asset, null for a building or a trade. */
  readonly number: string | null
  /** The building an asset stands in. */
  readonly place: string | null
  /** The cost centre: a building's, an asset's own or else its building's. */
  readonly costCenter: string | null
  readonly sums: CostSums
}

/** The view of a period. */
export interface CostView {
  readonly from: IsoDate
  readonly until: IsoDate
  readonly buildings: readonly CostRow[]
  /**
   * Per cost centre: an asset with one of its own counts under it, anything
   * else under the one of its building, and without one under none.
   */
  readonly centers: readonly CostRow[]
  readonly trades: readonly CostRow[]
  readonly assets: readonly CostRow[]
  readonly total: CostSums
}
