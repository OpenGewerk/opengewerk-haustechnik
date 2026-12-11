import {
  areaText,
  type ConsumptionBuildingRow,
  type ConsumptionCourseRow,
  type ConsumptionFigures,
  type ConsumptionMeterRow,
  followsTheWeather,
  type MediumKey,
  meterFigure,
  perSquareMetreFigure,
  type ReportGrid,
  reportGridLabel,
  type SumUnit,
} from '@opengewerk/haustechnik-domain'
import { Cell, Column, Panel, TablePanel } from '@opengewerk/platform-web'
import { date } from '@opengewerk/platform-web/format'
import { Empty } from '@opengewerk/platform-web/office'
import { Link } from '@tanstack/react-router'

import { factLink } from '../links.js'
import { meterPlaces } from '../meter-addresses.js'

export const consumptionWords = {
  course:
    'Ein Verbrauch zählt im Monat seines Stichtags, wie auf der Seite der Messstelle. Fehlt zum Stichtag ein Stand, steht dort eine Lücke: geschätzt wird nicht. Über einen Zählertausch rechnet der Verbrauch über beide Geräte; eine stillgelegte Messstelle zählt in ihrer Stilllegung nicht mit und eine neue erst ab ihrem ersten Stand. Hat eine Messstelle noch keinen, ist jeder fällige Stichtag seit ihrer Anlage eine Lücke.',
  meters:
    'Ein Unterzähler zählt einmal: der Hauptzähler steht mit seinem Rest, was er ohne seine Unterzähler gemessen hat. Fehlt einem Unterzähler ein Stand, ist auch der Rest eine Lücke. Wer einen Stand abgelesen hat, steht hier nicht.',
  none: 'An diesem Standort gibt es keine Zähler.',
  gap: 'Lücke',
  notDue: 'noch nicht fällig',
  notRead: 'noch kein Stand',
  rest: 'Rest ohne Unterzähler',
  takenOver: 'mit übernommenem Stand',
  // The consumption per square metre (#650).
  perArea:
    'Je m² rechnet auf die Nettoraumfläche der Gebäude, die eine tragen, und nur mit deren Verbrauch. Fehlt ein Stand oder die Fläche, steht dort eine Lücke und nie eine Null.',
  withoutArea: (names: readonly string[]) =>
    `Ohne Nettoraumfläche und deshalb in keinem Wert je m²: ${names.join(', ')}.`,
  weather:
    'Wärme, Fernwärme und Gas stehen ohne Witterungsbereinigung: Ein milder Winter senkt den Verbrauch, ohne dass sich am Gebäude etwas geändert hat.',
  noArea: 'Keine NRF',
}

/** A figure per square metre as a cell says it, "Lücke" for a gap. */
function PerArea({ value, unit }: { readonly value: number | null; readonly unit: SumUnit }) {
  return value === null ? (
    <span className="text-ink-faint">{consumptionWords.gap}</span>
  ) : (
    <>{perSquareMetreFigure(value, unit)}</>
  )
}

/** The unit a medium is summed in. */
export function unitOf(key: MediumKey): SumUnit {
  return key.split(':')[1] as SumUnit
}

/** What a row counts with: a sum, and whether anything at it had a reading by then. */
interface Counted {
  readonly milli: number | null
  readonly previousMilli: number | null
  readonly read: boolean
  readonly readBefore: boolean
}

/** A sum in its unit as a cell says it: "Lücke" where a reading is missing, "noch kein Stand" before the first. */
function Amount({
  milli,
  unit,
  read,
}: {
  readonly milli: number | null
  readonly unit: SumUnit
  readonly read: boolean
}) {
  return !read ? (
    <span className="text-ink-faint">{consumptionWords.notRead}</span>
  ) : milli === null ? (
    <span className="text-ink-faint">{consumptionWords.gap}</span>
  ) : (
    <>{meterFigure(milli, unit)}</>
  )
}

/** The same in words, for a card. */
function amountText(milli: number | null, unit: SumUnit, read: boolean): string {
  return !read
    ? consumptionWords.notRead
    : milli === null
      ? consumptionWords.gap
      : meterFigure(milli, unit)
}

/** How much more or less than the year before, `+6 %`, or nothing where one of them is not known. */
function changeOf(row: Counted): string | null {
  const { milli, previousMilli } = row

  if (
    !row.read ||
    !row.readBefore ||
    milli === null ||
    previousMilli === null ||
    previousMilli === 0
  ) {
    return null
  }

  const share = Math.round(((milli - previousMilli) / previousMilli) * 100)

  return `${share > 0 ? '+' : ''}${String(share)} %`
}

/** The change, red where more was consumed, as the board draws it. */
function ChangeCell({ row }: { readonly row: Counted }) {
  const change = changeOf(row)

  return (
    <Cell numeric>
      {change === null ? (
        ''
      ) : (
        <span className={change.startsWith('+') ? 'text-conflict' : undefined}>{change}</span>
      )}
    </Cell>
  )
}

function Course({
  rows,
  grid,
  unit,
  note,
}: {
  readonly rows: readonly ConsumptionCourseRow[]
  readonly grid: ReportGrid
  readonly unit: SumUnit
  readonly note: string
}) {
  const shown = (row: ConsumptionCourseRow) =>
    row.due ? (
      <Amount milli={row.milli} unit={unit} read={row.read} />
    ) : (
      <span className="text-ink-faint">{consumptionWords.notDue}</span>
    )

  return (
    <TablePanel
      title="Verlauf"
      caption="Verbrauch je Zeitraum mit dem Vorjahr und den Messstellen mit Lücke"
      note={note}
      cards={rows.map((row) => ({
        key: row.key,
        title: row.label,
        sub: [
          row.due ? amountText(row.milli, unit, row.read) : consumptionWords.notDue,
          `Vorjahr: ${amountText(row.previousMilli, unit, row.readBefore)}`,
          // Like the table, a period not yet due has no figure per square metre.
          !row.due || row.perSquareMetre === null
            ? null
            : perSquareMetreFigure(row.perSquareMetre, unit),
          row.withGap > 0 ? `${String(row.withGap)} mit Lücke` : null,
        ]
          .filter((part) => part !== null)
          .join(' · '),
        right: changeOf(row),
      }))}
    >
      <thead>
        <tr>
          <Column className="min-w-[140px]">{reportGridLabel[grid]}</Column>
          <Column numeric className="w-[150px] min-w-[120px]">
            Verbrauch
          </Column>
          <Column numeric className="w-[150px] min-w-[120px]">
            Vorjahr
          </Column>
          <Column numeric className="w-[120px] min-w-[100px]">
            Veränderung
          </Column>
          <Column numeric className="w-[130px] min-w-[110px]">
            Je m² NRF
          </Column>
          <Column numeric className="w-[110px] min-w-[96px]">
            Mit Lücke
          </Column>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <Cell>{row.label}</Cell>
            <Cell numeric>{shown(row)}</Cell>
            <Cell numeric>
              <Amount milli={row.previousMilli} unit={unit} read={row.readBefore} />
            </Cell>
            <ChangeCell row={row} />
            <Cell numeric className="whitespace-nowrap">
              {row.due ? <PerArea value={row.perSquareMetre} unit={unit} /> : null}
            </Cell>
            <Cell numeric>
              <span className={row.withGap > 0 ? 'text-conflict' : 'text-ink-faint'}>
                {String(row.withGap)}
              </span>
            </Cell>
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}

function Buildings({
  rows,
  unit,
  note,
}: {
  readonly rows: readonly ConsumptionBuildingRow[]
  readonly unit: SumUnit
  readonly note: string
}) {
  const perArea = (value: number | null, row: ConsumptionBuildingRow) =>
    row.netAreaCenti === null ? (
      <span className="text-ink-faint">{consumptionWords.noArea}</span>
    ) : (
      <PerArea value={value} unit={unit} />
    )

  return (
    <TablePanel
      title="Je Gebäude"
      caption="Verbrauch je Gebäude im Zeitraum mit dem Vorjahr, je m² Nettoraumfläche"
      note={note}
      cards={rows.map((row) => ({
        key: row.buildingId,
        title: row.label,
        sub: [
          row.sub,
          amountText(row.milli, unit, row.read),
          row.perSquareMetre === null ? null : perSquareMetreFigure(row.perSquareMetre, unit),
        ]
          .filter((part) => part !== null)
          .join(' · '),
        right: changeOf(row),
      }))}
    >
      <thead>
        <tr>
          <Column className="min-w-[180px]">Gebäude</Column>
          <Column numeric className="w-[150px] min-w-[120px]">
            Verbrauch
          </Column>
          <Column numeric className="w-[150px] min-w-[120px]">
            Vorjahr
          </Column>
          <Column numeric className="w-[120px] min-w-[100px]">
            Veränderung
          </Column>
          <Column numeric className="w-[110px] min-w-[96px]">
            NRF
          </Column>
          <Column numeric className="w-[130px] min-w-[110px]">
            Je m²
          </Column>
          <Column numeric className="w-[130px] min-w-[110px]">
            Vorjahr je m²
          </Column>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.buildingId}>
            <Cell>
              <div className="leading-[1.32]">
                <div className="font-medium">{row.label}</div>
                <div className="text-[12px] text-ink-faint">{row.sub}</div>
              </div>
            </Cell>
            <Cell numeric>
              <Amount milli={row.milli} unit={unit} read={row.read} />
            </Cell>
            <Cell numeric>
              <Amount milli={row.previousMilli} unit={unit} read={row.readBefore} />
            </Cell>
            <ChangeCell row={row} />
            <Cell numeric className="whitespace-nowrap">
              {row.netAreaCenti === null ? (
                <span className="text-ink-faint">{consumptionWords.noArea}</span>
              ) : (
                areaText(row.netAreaCenti)
              )}
            </Cell>
            <Cell numeric className="whitespace-nowrap">
              {perArea(row.perSquareMetre, row)}
            </Cell>
            <Cell numeric className="whitespace-nowrap">
              {perArea(row.previousPerSquareMetre, row)}
            </Cell>
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}

/** What a measuring point says under its name: where it stands and what is to know of its figures. */
function remarksOf(row: ConsumptionMeterRow): string {
  return [
    row.building,
    row.rest ? consumptionWords.rest : null,
    row.under === null ? null : `unter ${row.under}`,
    row.takenOver ? consumptionWords.takenOver : null,
    ...row.exchangedOn.map((day) => `getauscht am ${date(day)}`),
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

function Meters({
  rows,
  unit,
}: {
  readonly rows: readonly ConsumptionMeterRow[]
  readonly unit: SumUnit
}) {
  const name = (row: ConsumptionMeterRow) => [row.mark, row.name].filter(Boolean).join(' ')

  return (
    <TablePanel
      title="Je Messstelle"
      caption="Verbrauch je Messstelle im Zeitraum mit dem Vorjahr, Hauptzähler mit ihrem Rest"
      note={consumptionWords.meters}
      cards={rows.map((row) => ({
        key: row.assetId,
        title: name(row),
        sub: [remarksOf(row), amountText(row.milli, unit, row.read)].join(' · '),
        right: changeOf(row),
      }))}
    >
      <thead>
        <tr>
          <Column className="min-w-[220px]">Messstelle</Column>
          <Column numeric className="w-[150px] min-w-[120px]">
            Verbrauch
          </Column>
          <Column numeric className="w-[150px] min-w-[120px]">
            Vorjahr
          </Column>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.assetId}>
            <Cell>
              {/* A sub-meter stands indented under its main meter. */}
              <div
                className="leading-[1.32]"
                style={{ paddingLeft: `${String(row.depth * 18)}px` }}
              >
                <Link to={meterPlaces.meter(row.assetId)} className={factLink}>
                  {name(row)}
                </Link>
                <div className="text-[12px] text-ink-faint">{remarksOf(row)}</div>
              </div>
            </Cell>
            <Cell numeric>
              <Amount milli={row.milli} unit={unit} read={row.read} />
            </Cell>
            <Cell numeric>
              <Amount milli={row.previousMilli} unit={unit} read={row.readBefore} />
            </Cell>
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}

/**
 * "Verbrauch" in the figures over time, the board of the consumption in
 * `ht_b_auswertung.py` (#335): the course of a medium with the
 * year before, the buildings and the measuring points, a main meter with its
 * rest. A key date without a reading is a gap and never an estimate.
 */
export function ConsumptionTables({
  figures,
  grid,
}: {
  readonly figures: ConsumptionFigures
  readonly grid: ReportGrid
}) {
  if (figures.chosen === null) {
    return (
      <Panel>
        <Empty>{consumptionWords.none}</Empty>
      </Panel>
    )
  }

  const unit = unitOf(figures.chosen)
  // What a figure per square metre counts, which building it leaves out, and
  // for heat that the weather is not corrected for (#650).
  const perArea = [
    consumptionWords.perArea,
    ...(figures.withoutArea.length > 0 ? [consumptionWords.withoutArea(figures.withoutArea)] : []),
    ...(followsTheWeather(figures.chosen) ? [consumptionWords.weather] : []),
  ].join(' ')

  return (
    <>
      <Course
        rows={figures.course}
        grid={grid}
        unit={unit}
        note={`${consumptionWords.course} ${perArea}`}
      />
      <Buildings rows={figures.byBuilding} unit={unit} note={perArea} />
      <Meters rows={figures.byMeter} unit={unit} />
    </>
  )
}
