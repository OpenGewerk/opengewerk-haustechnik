import {
  byNameIn,
  type Catalogue,
  contractMonths,
  contractShareAt,
  type CostSettings,
  type CostRow,
  type CostShare,
  costsBy,
  type CostView,
  type IsoDate,
  materialCents,
  ownWorkCents,
  rateOf,
  shippedCostSettings,
  tradeOf,
} from '@opengewerk/haustechnik-domain'
import { isUuid, type TenantTransaction } from '@opengewerk/platform-server'
import { and, between, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'

import {
  activities,
  articles,
  assets,
  buildings,
  contractItems,
  contracts,
  costSettings,
  rooms,
  workOrderMaterials,
  workOrders,
} from '../database/schema/index.js'
import { tenantCatalogue } from '../own-kinds/catalogue.js'

/**
 * The view of costs over a period (#660, section 4.16 of the concept), in the
 * areas of whoever asks: the transaction is theirs, and a contract shows the
 * shares of what it covers there, while its flat rate is spread over all it
 * covers. Work orders count on the day they ended as done.
 *
 * No query here names a person: the hours are those of the work order, one
 * figure for all who worked on it, and nothing groups by who did the work.
 */

/** What the operator set, or the view switched off as shipped. */
export async function costSettingsOf(tx: TenantTransaction): Promise<CostSettings> {
  const [row] = await tx
    .select({
      enabled: costSettings.enabled,
      standardRateCents: costSettings.standardRateCents,
      tradeRatesCents: costSettings.tradeRatesCents,
    })
    .from(costSettings)

  return row ?? shippedCostSettings
}

/** How many of the dearest assets the view names. */
const dearestAssets = 10

/** How many work orders one statement asks for their material. */
const materialPart = 5000

/** The work orders that ended as done in a period, own or of a contractor, with their place. */
/** The places the view is narrowed to, each or none. */
export interface CostPlace {
  readonly propertyId?: string
  readonly areaId?: string
  readonly buildingId?: string
}

async function doneOrders(tx: TenantTransaction, from: IsoDate, until: IsoDate, at: CostPlace) {
  const building = sql`coalesce(${activities.buildingId}, ${assets.buildingId}, ${rooms.buildingId})`

  return tx
    .select({
      activityId: activities.id,
      performer: activities.performer,
      buildingId: sql<string | null>`${building}`,
      assetId: activities.assetId,
      assetKind: assets.kind,
      durationMinutes: workOrders.durationMinutes,
      contractorAmountCents: workOrders.contractorAmountCents,
    })
    .from(activities)
    .innerJoin(workOrders, eq(workOrders.activityId, activities.id))
    .leftJoin(assets, eq(assets.id, activities.assetId))
    .leftJoin(rooms, eq(rooms.id, activities.roomId))
    .where(
      and(
        eq(activities.kind, 'work_order'),
        eq(activities.status, 'done'),
        isNull(activities.deletedAt),
        isNull(activities.collectiveId),
        between(activities.endedOn, from, until),
        at.propertyId === undefined ? undefined : eq(activities.propertyId, at.propertyId as never),
        at.areaId === undefined ? undefined : eq(activities.areaId, at.areaId as never),
        at.buildingId === undefined ? undefined : sql`${building} = ${at.buildingId}`,
      ),
    )
}

/** Every share of the costs of a period, where it lies. */
export async function costSharesOf(
  tx: TenantTransaction,
  base: Catalogue,
  settings: CostSettings,
  from: IsoDate,
  until: IsoDate,
  at: CostPlace,
): Promise<CostShare[]> {
  // A place named by something that is no id names nothing the reader could
  // see, as with the other figures.
  if ([at.propertyId, at.areaId, at.buildingId].some((id) => id !== undefined && !isUuid(id))) {
    return []
  }

  const catalogue = await tenantCatalogue(tx, base)
  const tradeOfKind = (kind: string | null) =>
    kind === null ? null : tradeOf(catalogue.assetKind(kind, until)?.definition.costGroup ?? null)
  const orders = await doneOrders(tx, from, until, at)
  const shares: CostShare[] = []

  for (const order of orders) {
    const place = {
      buildingId: order.buildingId,
      assetId: order.assetId,
      trade: tradeOfKind(order.assetKind),
    }

    if (order.performer === 'contractor') {
      if (order.contractorAmountCents !== null) {
        shares.push({ ...place, kind: 'orders', cents: order.contractorAmountCents })
      }
    } else if (order.durationMinutes !== null) {
      shares.push({
        ...place,
        kind: 'own',
        cents: ownWorkCents(order.durationMinutes, rateOf(settings, place.trade)),
      })
    }
  }

  // Material taken from a store counts at every work order, also at one a
  // contractor carries out.
  if (orders.length > 0) {
    const byActivity = new Map(orders.map((order) => [order.activityId, order]))
    // In parts: a long period may hold more orders than one statement takes parameters.
    const ids = [...byActivity.keys()]
    const taken: { activityId: string; quantityMilli: number; priceCents: number | null }[] = []

    for (let start = 0; start < ids.length; start += materialPart) {
      taken.push(
        ...(await tx
          .select({
            activityId: workOrderMaterials.activityId,
            quantityMilli: workOrderMaterials.quantityMilli,
            priceCents: articles.priceCents,
          })
          .from(workOrderMaterials)
          .innerJoin(articles, eq(articles.id, workOrderMaterials.articleId))
          .where(
            and(
              inArray(
                workOrderMaterials.activityId,
                ids.slice(start, start + materialPart) as never[],
              ),
              isNull(workOrderMaterials.deletedAt),
              isNotNull(articles.priceCents),
            ),
          )),
      )
    }

    for (const row of taken) {
      const order = byActivity.get(row.activityId as never)

      if (order !== undefined && row.priceCents !== null) {
        shares.push({
          buildingId: order.buildingId,
          assetId: order.assetId,
          trade: tradeOfKind(order.assetKind),
          kind: 'material',
          cents: materialCents(row.quantityMilli, row.priceCents),
        })
      }
    }
  }

  const flatRates = await tx
    .select({
      id: contracts.id,
      startsOn: contracts.startsOn,
      endsOn: contracts.endsOn,
      renewalMonths: contracts.renewalMonths,
      noticeAmount: contracts.noticeAmount,
      noticeUnit: contracts.noticeUnit,
      cancelledTo: contracts.cancelledTo,
      annualFlatCents: contracts.annualFlatCents,
    })
    .from(contracts)
    .where(and(isNotNull(contracts.annualFlatCents), isNull(contracts.deletedAt)))

  for (const contract of flatRates) {
    const months = contractMonths(contract, from, until)

    if (months === 0 || contract.annualFlatCents === null) {
      continue
    }

    const items = await tx
      .select({
        buildingId: sql<string | null>`coalesce(${contractItems.buildingId}, ${assets.buildingId})`,
        assetId: contractItems.assetId,
        assetKind: assets.kind,
        // Counted in the same statement as the places, so that both see the
        // same contract (a stable function shares the snapshot of its query).
        covered: sql<number>`contract_items_counted(${contractItems.contractId})`,
        rank: sql<number>`contract_item_rank(${contractItems.id})`,
      })
      .from(contractItems)
      .leftJoin(assets, eq(assets.id, contractItems.assetId))
      .where(
        and(
          eq(contractItems.contractId, contract.id),
          at.propertyId === undefined
            ? undefined
            : eq(contractItems.propertyId, at.propertyId as never),
          at.areaId === undefined ? undefined : eq(contractItems.areaId, at.areaId as never),
          at.buildingId === undefined
            ? undefined
            : sql`coalesce(${contractItems.buildingId}, ${assets.buildingId}) = ${at.buildingId}`,
        ),
      )
    // Spread over all it covers, in every area, each item by its place among
    // all of them: the shares of the places this reader sees are theirs to
    // see, and an item gets the same cents whatever else is filtered.
    for (const item of items) {
      shares.push({
        buildingId: item.buildingId,
        assetId: item.assetId,
        trade: tradeOfKind(item.assetKind),
        kind: 'contracts',
        cents: contractShareAt(
          contract.annualFlatCents,
          months,
          Number(item.covered),
          Number(item.rank),
        ),
      })
    }
  }

  return shares
}

/** The names behind the buildings and assets of the shares. */
async function namesOf(tx: TenantTransaction, shares: readonly CostShare[]) {
  const buildingIds = [...new Set(shares.map((share) => share.buildingId))].filter(
    (id): id is string => id !== null,
  )
  const assetIds = [...new Set(shares.map((share) => share.assetId))].filter(
    (id): id is string => id !== null,
  )
  const houses: { id: string; name: string; costCenter: string | null }[] = []
  const things: {
    id: string
    number: string | null
    name: string
    costCenter: string | null
    building: string
    buildingCostCenter: string | null
  }[] = []

  // In parts, as the material: a long period may name more places than one
  // statement takes parameters.
  for (let start = 0; start < buildingIds.length; start += materialPart) {
    houses.push(
      ...(await tx
        .select({ id: buildings.id, name: buildings.name, costCenter: buildings.costCenter })
        .from(buildings)
        .where(inArray(buildings.id, buildingIds.slice(start, start + materialPart) as never[]))),
    )
  }

  for (let start = 0; start < assetIds.length; start += materialPart) {
    things.push(
      ...(await tx
        .select({
          id: assets.id,
          number: assets.number,
          name: assets.name,
          costCenter: assets.costCenter,
          building: buildings.name,
          buildingCostCenter: buildings.costCenter,
        })
        .from(assets)
        .innerJoin(buildings, eq(buildings.id, assets.buildingId))
        .where(inArray(assets.id, assetIds.slice(start, start + materialPart) as never[]))),
    )
  }

  return {
    buildings: new Map(houses.map((house) => [house.id as string, house])),
    assets: new Map(things.map((thing) => [thing.id as string, thing])),
  }
}

/** The view of a period, per building, per trade and the dearest assets. */
export async function costView(
  tx: TenantTransaction,
  base: Catalogue,
  settings: CostSettings,
  from: IsoDate,
  until: IsoDate,
  at: CostPlace,
  tradeName: (trade: string) => string,
  /** How many of the dearest assets it names; every one for the table. */
  dearest: number | null = dearestAssets,
): Promise<CostView> {
  const shares = await costSharesOf(tx, base, settings, from, until, at)
  const names = await namesOf(tx, shares)
  const byName = (left: CostRow, right: CostRow) => byNameIn(left.label, right.label)
  // A trade by its cost group, the ones without one last.
  const byGroup = (left: CostRow, right: CostRow) =>
    Number(left.id ?? 999) - Number(right.id ?? 999)

  const perBuilding = [...costsBy(shares, (share) => share.buildingId)].map(([id, sums]) => {
    const house = id === null ? undefined : names.buildings.get(id)

    return {
      id,
      label: house?.name ?? 'Ohne Gebäude',
      number: null,
      place: null,
      costCenter: house?.costCenter ?? null,
      sums,
    }
  })
  // The cost centre a share counts under: its asset's own, else its building's.
  const centerOf = (share: CostShare): string | null => {
    const own = share.assetId === null ? undefined : names.assets.get(share.assetId)?.costCenter
    const building =
      share.buildingId === null ? undefined : names.buildings.get(share.buildingId)?.costCenter

    return own ?? building ?? null
  }
  const perCenter = [...costsBy(shares, centerOf)]
    .map(([center, sums]) => ({
      id: center,
      label: center ?? 'Ohne Kostenstelle',
      number: null,
      place: null,
      costCenter: center,
      sums,
    }))
    .sort((left, right) =>
      left.id === null ? 1 : right.id === null ? -1 : byNameIn(left.label, right.label),
    )
  const perTrade = [...costsBy(shares, (share) => share.trade)].map(([trade, sums]) => ({
    id: trade,
    label: trade === null ? 'Ohne Gewerk' : tradeName(trade),
    number: null,
    place: null,
    costCenter: null,
    sums,
  }))
  const perAsset = [...costsBy(shares, (share) => share.assetId)]
    .filter(([id]) => id !== null)
    .map(([id, sums]) => {
      const thing = names.assets.get(id as string)

      return {
        id,
        label: thing?.name ?? '',
        number: thing?.number ?? null,
        place: thing?.building ?? null,
        costCenter: thing?.costCenter ?? thing?.buildingCostCenter ?? null,
        sums,
      }
    })
    .sort((left, right) => right.sums.total - left.sums.total)
    .slice(0, dearest ?? undefined)

  return {
    from,
    until,
    buildings: perBuilding.sort(byName),
    centers: perCenter,
    trades: perTrade.sort(byGroup),
    assets: perAsset,
    total: costsBy(shares, () => 'all').get('all') ?? {
      own: 0,
      material: 0,
      orders: 0,
      contracts: 0,
      total: 0,
    },
  }
}
