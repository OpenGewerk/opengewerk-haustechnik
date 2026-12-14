import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Query,
  StreamableFile,
} from '@nestjs/common'
import {
  addDays,
  addMonths,
  type Catalogue,
  type ConsumptionFigures,
  costGroupName,
  type CostRow,
  type CostView,
  defectAgeBandLabel,
  defectAgeBands,
  type DefectFigures,
  type FaultFigures,
  type FaultFiguresRow,
  type FiguresFilter,
  type FulfilmentRow,
  isAllowed,
  isMediumKey,
  type IsoDate,
  lastTwelveMonths,
  measureColumnLabel,
  measureColumns,
  type MeasureRow,
  type MediumKey,
  meterUnitSymbol,
  perSquareMetreInTable,
  type ReportGrid,
  reportGrids,
  reportPeriodProblems,
  type SumUnit,
} from '@opengewerk/haustechnik-domain'
import {
  CurrentIdentity,
  Database,
  type OutgoingTable,
  tableAnswer,
  tableFormatOf,
  type TenantTransaction,
} from '@opengewerk/platform-server'

import { CATALOGUE } from '../catalogue.js'
import { consumptionFigures } from '../figures/consumption.js'
import { costSettingsOf, costView } from '../figures/costs.js'
import { activityFigures, defectFigures, dutyFigures, faultFigures } from '../figures/reading.js'
import { dayInGermany } from '../today.js'
import { RequiresPermission } from './authorization.js'
import type { Asking } from './places.js'

type Question = Readonly<Record<string, unknown>>

/** The filter a question names: the place, the months and the grid, with the twelve months up to today where it names none. */
function filterOf(
  query: Question,
  today: IsoDate,
): FiguresFilter & { readonly medium?: MediumKey } {
  const said = (key: string) =>
    typeof query[key] === 'string' && query[key] !== '' ? (query[key] as string) : undefined
  const twelve = lastTwelveMonths(today)
  const from = said('from') ?? twelve.from
  const to = said('to') ?? twelve.to
  const grid = said('grid') ?? 'month'
  const problems = reportPeriodProblems({ from, to })

  if (problems['period'] !== undefined) {
    throw new BadRequestException(problems['period'])
  }

  if (!(reportGrids as readonly string[]).includes(grid)) {
    throw new BadRequestException('Ein Raster ist ein Monat, ein Quartal oder ein Jahr.')
  }

  const areaId = said('areaId')
  const propertyId = said('propertyId')
  const buildingId = said('buildingId')
  const medium = said('medium')

  if (medium !== undefined && !isMediumKey(medium)) {
    throw new BadRequestException(
      'Ein Medium wird mit seiner Einheit genannt, etwa „electricity:kilowatt_hours“.',
    )
  }

  return {
    from,
    to,
    grid: grid as ReportGrid,
    ...(medium === undefined ? {} : { medium }),
    ...(areaId === undefined ? {} : { areaId }),
    ...(propertyId === undefined ? {} : { propertyId }),
    ...(buildingId === undefined ? {} : { buildingId }),
  }
}

function dutyTable(rows: readonly FulfilmentRow[]): OutgoingTable {
  return {
    name: 'Auswertung Pflichten',
    columns: ['Zeitraum', 'Fällig geworden', 'Rechtzeitig', 'Später', 'Noch offen'],
    rows: rows.map((row) => [row.label, row.due, row.onTime, row.late, row.open]),
  }
}

function defectTable(figures: DefectFigures): OutgoingTable {
  return {
    name: 'Auswertung Mängel',
    columns: [
      'Klasse',
      ...defectAgeBands.map((band) => defectAgeBandLabel[band]),
      'Offen',
      'Über Frist',
    ],
    rows: figures.rows.map((row) => [
      row.label,
      ...defectAgeBands.map((band) => row.bands[band]),
      row.open,
      row.overdue,
    ]),
  }
}

function faultTable(figures: FaultFigures): OutgoingTable {
  const line = (by: string, row: FaultFiguresRow) => [
    by,
    row.label,
    row.sub,
    row.received,
    row.accepted,
    row.done,
    row.rejected,
    // A median in days, or an empty cell for none.
    row.daysToAcceptance,
    row.daysToDone,
  ]

  return {
    name: 'Auswertung Störungen',
    columns: [
      'Nach',
      'Name',
      'Liegenschaft',
      'Eingegangen',
      'Angenommen',
      'Erledigt',
      'Abgelehnt',
      'Tage bis zur Annahme',
      'Tage bis zur Erledigung',
    ],
    rows: [
      ...figures.byCategory.map((row) => line('Kategorie', row)),
      ...figures.byBuilding.map((row) => line('Gebäude', row)),
    ],
  }
}

function activityTable(rows: readonly MeasureRow[]): OutgoingTable {
  return {
    name: 'Auswertung Vorgänge',
    columns: [
      'Zeitraum',
      ...measureColumns.map((column) => measureColumnLabel[column]),
      'Zusammen',
    ],
    rows: rows.map((row) => [
      row.label,
      ...measureColumns.map((column) => row.counts[column]),
      row.total,
    ]),
  }
}

/** A day as a table writes it, `03.06.2026`. */
function germanDay(day: IsoDate): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
}

/** The view of costs as a table (#660): one row per building, trade and asset, in euros. */
function costTableOf(view: CostView): OutgoingTable {
  const euro = (cents: number) => cents / 100
  const line = (kind: string, row: CostRow) => [
    kind,
    row.number ?? '',
    row.label,
    row.place ?? '',
    row.costCenter ?? '',
    euro(row.sums.own),
    euro(row.sums.material),
    euro(row.sums.orders),
    euro(row.sums.contracts),
    euro(row.sums.total),
  ]

  return {
    name: 'Auswertung Kosten',
    columns: [
      'Nach',
      'Nummer',
      'Name',
      'Gebäude',
      'Kostenstelle',
      'Eigene Leistung in €',
      'Material in €',
      'Fremd, Aufträge in €',
      'Fremd, Verträge in €',
      'Summe in €',
    ],
    rows: [
      ...view.buildings.map((row) => line('Gebäude', row)),
      ...view.centers.map((row) => line('Kostenstelle', row)),
      ...view.trades.map((row) => line('Gewerk', row)),
      ...view.assets.map((row) => line('Anlage', row)),
    ],
  }
}

function consumptionTableOf(figures: ConsumptionFigures): OutgoingTable {
  const unit =
    figures.chosen === null ? '' : meterUnitSymbol[figures.chosen.split(':')[1] as SumUnit]
  // In whole units, or an empty cell for a gap or nothing read yet, which the remark names.
  const figure = (milli: number | null, read: boolean) =>
    milli === null || !read ? null : milli / 1000
  const remarks = (...parts: readonly (string | null | false)[]) =>
    parts.filter((part) => typeof part === 'string').join(', ')
  // Per square metre of net room area (#650), in the unit of the table, or an empty cell for a gap.
  const sumUnit = (figures.chosen?.split(':')[1] ?? 'kilowatt_hours') as SumUnit
  const perArea = (value: number | null) =>
    value === null ? null : perSquareMetreInTable(value, sumUnit)
  const nothing = (row: { readonly read: boolean; readonly readBefore: boolean }) => [
    !row.read && 'noch kein Stand',
    !row.readBefore && 'im Vorjahr noch kein Stand',
  ]

  return {
    name: 'Auswertung Verbrauch',
    columns: [
      'Nach',
      'Name',
      'Ort',
      'Verbrauch',
      'Vorjahr',
      'Einheit',
      'NRF in m²',
      'Je m² NRF',
      'Vorjahr je m² NRF',
      'Hinweis',
    ],
    rows: [
      ...figures.course.map((row) => [
        'Zeitraum',
        row.label,
        '',
        figure(row.milli, row.read),
        figure(row.previousMilli, row.readBefore),
        unit,
        null,
        row.due ? perArea(row.perSquareMetre) : null,
        null,
        row.due
          ? remarks(
              row.read && row.milli === null && 'Lücke',
              row.withGap > 0 && `${String(row.withGap)} mit Lücke`,
              ...nothing(row),
            )
          : 'noch nicht fällig',
      ]),
      ...figures.byBuilding.map((row) => [
        'Gebäude',
        row.label,
        row.sub,
        figure(row.milli, row.read),
        figure(row.previousMilli, row.readBefore),
        unit,
        row.netAreaCenti === null ? null : row.netAreaCenti / 100,
        perArea(row.perSquareMetre),
        perArea(row.previousPerSquareMetre),
        remarks(
          row.read && row.milli === null && 'Lücke',
          row.netAreaCenti === null && 'keine NRF',
          ...nothing(row),
        ),
      ]),
      ...figures.byMeter.map((row) => [
        'Messstelle',
        [row.mark, row.name].filter(Boolean).join(' '),
        row.building,
        figure(row.milli, row.read),
        figure(row.previousMilli, row.readBefore),
        unit,
        null,
        null,
        null,
        remarks(
          row.rest && 'Rest ohne Unterzähler',
          row.under !== null && `unter ${row.under}`,
          row.takenOver && 'mit übernommenem Stand',
          ...row.exchangedOn.map((day) => `getauscht am ${germanDay(day)}`),
          row.read && row.milli === null && 'Lücke',
          ...nothing(row),
        ),
      ]),
    ],
  }
}

/**
 * The figures over time, "Auswertungen" (section 4.16 of the concept, #334):
 * the fulfilment of the duties per period, the open defects by age and class,
 * the faults by category and building, the activities by DIN 31051, each as
 * a table too, with what the filter shows. For whoever may look at the
 * figures, in their areas: the transaction is theirs. No answer and no table
 * names a person or counts per person.
 */
@Controller('reports')
export class FiguresController {
  constructor(
    private readonly database: Database,
    @Inject(CATALOGUE) private readonly catalogue: Catalogue,
  ) {}

  private read<Result>(
    identity: Asking,
    work: (tx: TenantTransaction, today: IsoDate) => Promise<Result>,
  ): Promise<Result> {
    const today = dayInGermany()

    return this.database.forTenant(identity, (tx) => work(tx, today))
  }

  private table(
    identity: Asking,
    query: Question,
    make: (tx: TenantTransaction, today: IsoDate) => Promise<OutgoingTable>,
  ): Promise<StreamableFile> {
    const format = tableFormatOf(query)

    return this.read(identity, async (tx, today) =>
      tableAnswer(await make(tx, today), format, today),
    )
  }

  @Get('duties')
  @RequiresPermission('report.read')
  duties(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.read(identity, (tx, today) =>
      dutyFigures(tx, this.catalogue, today, filterOf(query, today)),
    )
  }

  @Get('duties/table')
  @RequiresPermission('report.read')
  @Header('Cache-Control', 'no-store')
  dutiesTable(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.table(identity, query, async (tx, today) =>
      dutyTable(await dutyFigures(tx, this.catalogue, today, filterOf(query, today))),
    )
  }

  @Get('defects')
  @RequiresPermission('report.read')
  defects(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.read(identity, (tx, today) =>
      defectFigures(tx, this.catalogue, today, filterOf(query, today)),
    )
  }

  @Get('defects/table')
  @RequiresPermission('report.read')
  @Header('Cache-Control', 'no-store')
  defectsTable(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.table(identity, query, async (tx, today) =>
      defectTable(await defectFigures(tx, this.catalogue, today, filterOf(query, today))),
    )
  }

  @Get('faults')
  @RequiresPermission('report.read')
  faults(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.read(identity, (tx, today) => faultFigures(tx, filterOf(query, today)))
  }

  @Get('faults/table')
  @RequiresPermission('report.read')
  @Header('Cache-Control', 'no-store')
  faultsTable(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.table(identity, query, async (tx, today) =>
      faultTable(await faultFigures(tx, filterOf(query, today))),
    )
  }

  @Get('activities')
  @RequiresPermission('report.read')
  activities(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.read(identity, (tx, today) => activityFigures(tx, filterOf(query, today)))
  }

  @Get('activities/table')
  @RequiresPermission('report.read')
  @Header('Cache-Control', 'no-store')
  activitiesTable(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.table(identity, query, async (tx, today) =>
      activityTable(await activityFigures(tx, filterOf(query, today))),
    )
  }

  /**
   * The view of costs over a period (#660), per building, per trade and the
   * dearest assets, where the operator switched it on; switched off, there is
   * none. No row and no column names a person, and an asset only for whoever
   * sees the assets (section 7).
   */
  @Get('costs')
  @RequiresPermission('report.read')
  costs(@CurrentIdentity() identity: Asking, @Query() query: Question): Promise<CostView> {
    // The dearest assets by name only for whoever sees the assets (section 7).
    const dearest = isAllowed(identity, 'asset.read') ? undefined : 0

    return this.read(identity, async (tx, today) =>
      this.costsOf(tx, filterOf(query, today), dearest),
    )
  }

  @Get('costs/table')
  @RequiresPermission('report.read')
  @Header('Cache-Control', 'no-store')
  costsTable(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.table(identity, query, async (tx, today) =>
      // The table names every asset, the view the dearest; neither names one
      // to whoever does not see the assets.
      costTableOf(
        await this.costsOf(
          tx,
          filterOf(query, today),
          isAllowed(identity, 'asset.read') ? null : 0,
        ),
      ),
    )
  }

  private async costsOf(
    tx: TenantTransaction,
    filter: FiguresFilter,
    dearest?: number | null,
  ): Promise<CostView> {
    const settings = await costSettingsOf(tx)

    if (!settings.enabled) {
      throw new NotFoundException('Die Kostensicht ist nicht eingeschaltet.')
    }

    // From the first day of the first month to the last day of the last.
    const from = `${filter.from}-01`
    const until = addDays(addMonths(`${filter.to}-01`, 1), -1)
    const kinds = this.catalogue.assetKinds(until)

    const at = {
      ...(filter.propertyId === undefined ? {} : { propertyId: filter.propertyId }),
      ...(filter.areaId === undefined ? {} : { areaId: filter.areaId }),
      ...(filter.buildingId === undefined ? {} : { buildingId: filter.buildingId }),
    }

    return costView(
      tx,
      this.catalogue,
      settings,
      from,
      until,
      at,
      (trade) => costGroupName(trade, kinds) ?? `KG ${trade}`,
      ...(dearest === undefined ? [] : [dearest]),
    )
  }

  @Get('consumption')
  @RequiresPermission('report.read')
  consumption(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.read(identity, (tx, today) =>
      consumptionFigures(tx, this.catalogue, today, filterOf(query, today)),
    )
  }

  @Get('consumption/table')
  @RequiresPermission('report.read')
  @Header('Cache-Control', 'no-store')
  consumptionTable(@CurrentIdentity() identity: Asking, @Query() query: Question) {
    return this.table(identity, query, async (tx, today) =>
      consumptionTableOf(
        await consumptionFigures(tx, this.catalogue, today, filterOf(query, today)),
      ),
    )
  }
}
