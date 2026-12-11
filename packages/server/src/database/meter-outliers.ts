import {
  addMonths,
  type Asset,
  type AssetId,
  type IsoDate,
  meterLimits,
  type MeterOutlierLine,
  outlierFactorOf,
  outlierOf,
  validReadings,
} from '@opengewerk/haustechnik-domain'
import type { TenantTransaction } from '@opengewerk/platform-server'
import { and, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm'

import { dayInGermany } from '../today.js'
import { heldOf, operatorKeyDay } from './meter-standing.js'
import { assets, meterOutliers, meterReadings } from './schema/index.js'

/** How far back a reading makes the pass look at its measuring point again. */
const lookBackDays = 40

/**
 * The hints of the outliers at the meters (#651, section 4.9 of the concept),
 * as a step of the pass of the deadlines: for every measuring point with a
 * reading of the last weeks, the outlier of its last period, written once
 * per key date, and for every hint not yet seen the question whether it still
 * is one. A correction of a reading or a larger multiple of the measuring
 * point withdraws a hint that is none any more; nothing else is changed, and
 * a hint once withdrawn stays so.
 *
 * Runs on the transaction of the pass, which sees every area.
 */
export async function recordMeterOutliers(tx: TenantTransaction, now: Date): Promise<void> {
  const since = new Date(now.getTime() - lookBackDays * 24 * 60 * 60 * 1000)
  const recent = await tx
    .selectDistinct({ assetId: meterReadings.assetId })
    .from(meterReadings)
    .where(and(gte(meterReadings.createdAt, since), isNull(meterReadings.deletedAt)))
  const open = await tx
    .select()
    .from(meterOutliers)
    .where(and(isNull(meterOutliers.seenAt), isNull(meterOutliers.withdrawnAt)))
  const ids = [
    ...new Set([...recent.map((row) => row.assetId), ...open.map((row) => row.assetId)]),
  ] as AssetId[]

  if (ids.length === 0) {
    return
  }

  const meters = await tx
    .select()
    .from(assets)
    .where(and(inArray(assets.id, ids), isNotNull(assets.meterNumber), isNull(assets.deletedAt)))

  for (const held of await heldOf(tx, meters as Asset[], await operatorKeyDay(tx))) {
    const input = {
      readings: validReadings(held.readings),
      exchanges: held.exchanges,
      pauses: held.pauses,
      conversionFactor: held.point?.conversionFactor ?? null,
    }
    const factor = outlierFactorOf(held.point)
    const found = outlierOf(input, factor)
    // A period long past is no hint, as when a history is taken over from a
    // list: what it found is told only while it can still be acted on.
    const recentEnough = (keyDate: IsoDate) => keyDate >= addMonths(dayInGermany(now), -2)

    // A figure the hint cannot keep, a consumption times a large factor of a
    // transformer, is no hint: the pass of every other deadline goes on.
    if (
      found !== null &&
      recentEnough(found.keyDate) &&
      [found.milli, found.perDayMilli, found.meanPerDayMilli].every(
        (figure) => figure >= 0 && figure <= meterLimits.valueMilli,
      )
    ) {
      await tx
        .insert(meterOutliers)
        .values({
          tenantId: held.asset.tenantId,
          propertyId: held.asset.propertyId,
          areaId: held.asset.areaId,
          assetId: held.asset.id,
          keyDate: found.keyDate,
          since: found.since,
          days: found.days,
          milli: found.milli,
          perDayMilli: Math.round(found.perDayMilli),
          meanPerDayMilli: Math.round(found.meanPerDayMilli),
          factorTenths: Math.round(factor * 10),
        })
        .onConflictDoNothing()
    }

    const gone = open
      .filter((row) => row.assetId === held.asset.id)
      .filter((row) => outlierOf(input, factor, row.keyDate as IsoDate) === null)
      .map((row) => row.id)

    if (gone.length > 0) {
      await tx
        .update(meterOutliers)
        .set({ withdrawnAt: now, updatedAt: sql`now()` })
        .where(and(inArray(meterOutliers.id, gone), isNull(meterOutliers.withdrawnAt)))
    }
  }

  // A hint of a measuring point that is no meter any more, or marked deleted, goes as well.
  const kept = new Set(meters.map((meter) => meter.id))
  const orphaned = open.filter((row) => !kept.has(row.assetId)).map((row) => row.id)

  if (orphaned.length > 0) {
    await tx
      .update(meterOutliers)
      .set({ withdrawnAt: now, updatedAt: sql`now()` })
      .where(and(inArray(meterOutliers.id, orphaned), isNull(meterOutliers.withdrawnAt)))
  }
}

/** A hint as the pages show it. */
export function outlierLineOf(row: typeof meterOutliers.$inferSelect): MeterOutlierLine {
  return {
    id: row.id,
    keyDate: row.keyDate as IsoDate,
    since: row.since as IsoDate,
    days: row.days,
    milli: row.milli,
    perDayMilli: row.perDayMilli,
    meanPerDayMilli: row.meanPerDayMilli,
    factor: row.factorTenths / 10,
    foundOn: dayInGermany(row.createdAt),
  }
}

/** The newest hint not yet seen and not withdrawn of each of some measuring points (#651). */
export async function openOutliersOf(
  tx: TenantTransaction,
  assetIds: readonly AssetId[],
): Promise<ReadonlyMap<AssetId, MeterOutlierLine>> {
  if (assetIds.length === 0) {
    return new Map()
  }

  const rows = await tx
    .select()
    .from(meterOutliers)
    .where(
      and(
        inArray(meterOutliers.assetId, [...assetIds]),
        isNull(meterOutliers.seenAt),
        isNull(meterOutliers.withdrawnAt),
      ),
    )
  const newest = new Map<AssetId, MeterOutlierLine>()

  for (const row of [...rows].sort((left, right) => (left.keyDate < right.keyDate ? -1 : 1))) {
    newest.set(row.assetId as AssetId, outlierLineOf(row))
  }

  return newest
}
