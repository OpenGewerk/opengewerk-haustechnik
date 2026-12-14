import type { CostRow, CostSums, CostView } from '@opengewerk/haustechnik-domain'
import { cardLink, Cell, Column, Panel, TablePanel } from '@opengewerk/platform-web'
import { euros } from '@opengewerk/platform-web/format'
import { Empty } from '@opengewerk/platform-web/office'
import { Link } from '@tanstack/react-router'

import { factLink } from '../links.js'

export const costWords = {
  buildings: 'Ein Gebäude ohne Kostenstelle steht mit seinem Namen da und zählt in der Summe mit.',
  assets:
    'Eigene Leistung sind die Stunden der Aufträge mal dem Satz ihres Gewerks, gezählt je Auftrag und Ort und nie je Person.',
  centers:
    'Eine Anlage mit eigener Kostenstelle zählt unter dieser, jede andere unter der ihres Gebäudes.',
  none: 'In diesem Zeitraum ist an diesem Standort nichts angefallen, das Kosten trägt.',
  noCenter: 'ohne Kostenstelle',
}

/** The key of a row: an id of its own apart from the row of none, whatever the id says. */
function rowKey(row: CostRow): string {
  return row.id === null ? 'without' : `id:${row.id}`
}

/** A sum in euros, an empty cell where nothing was spent. */
function Money({ cents, strong = false }: { readonly cents: number; readonly strong?: boolean }) {
  return cents === 0 ? null : (
    <span className={strong ? 'font-semibold' : undefined}>{euros(cents)}</span>
  )
}

/** What a card says of a row on the telephone. */
function partsOf(sums: CostSums): string {
  return [
    sums.own === 0 ? null : `Eigen ${euros(sums.own)}`,
    sums.material === 0 ? null : `Material ${euros(sums.material)}`,
    sums.orders + sums.contracts === 0 ? null : `Fremd ${euros(sums.orders + sums.contracts)}`,
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

const sumColumns = [
  { key: 'own', label: 'Eigene Leistung', width: 'w-[140px] min-w-[120px]' },
  { key: 'material', label: 'Material', width: 'w-[110px] min-w-[96px]' },
  { key: 'orders', label: 'Fremd, Aufträge', width: 'w-[140px] min-w-[120px]' },
  { key: 'contracts', label: 'Fremd, Verträge', width: 'w-[140px] min-w-[120px]' },
] as const

function BuildingCosts({ rows }: { readonly rows: readonly CostRow[] }) {
  return (
    <TablePanel
      title="Je Gebäude"
      caption="Kosten je Gebäude: eigene Leistung, Material, Fremdleistung aus Aufträgen und aus Verträgen"
      note={costWords.buildings}
      cards={rows.map((row) => ({
        key: rowKey(row),
        title: row.label,
        sub: [row.costCenter ?? costWords.noCenter, partsOf(row.sums)]
          .filter((part) => part !== '')
          .join(' · '),
        right: euros(row.sums.total),
      }))}
    >
      <thead>
        <tr>
          <Column className="min-w-[180px]">Gebäude</Column>
          {sumColumns.map((column) => (
            <Column key={column.key} numeric className={column.width}>
              {column.label}
            </Column>
          ))}
          <Column numeric className="w-[120px] min-w-[100px]">
            Summe
          </Column>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)}>
            <Cell>
              <div className="leading-[1.32]">
                <div className="font-medium">{row.label}</div>
                <div className="text-[12px] text-ink-faint">
                  {row.costCenter ?? costWords.noCenter}
                </div>
              </div>
            </Cell>
            {sumColumns.map((column) => (
              <Cell key={column.key} numeric>
                <Money cents={row.sums[column.key]} />
              </Cell>
            ))}
            <Cell numeric>
              <Money cents={row.sums.total} strong />
            </Cell>
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}

function CenterCosts({ rows }: { readonly rows: readonly CostRow[] }) {
  return (
    <TablePanel
      title="Je Kostenstelle"
      caption="Kosten je Kostenstelle: eigene Leistung, Material, Fremdleistung aus Aufträgen und aus Verträgen"
      note={costWords.centers}
      cards={rows.map((row) => ({
        key: rowKey(row),
        title: row.label,
        sub: partsOf(row.sums),
        right: euros(row.sums.total),
      }))}
    >
      <thead>
        <tr>
          <Column className="min-w-[180px]">Kostenstelle</Column>
          {sumColumns.map((column) => (
            <Column key={column.key} numeric className={column.width}>
              {column.label}
            </Column>
          ))}
          <Column numeric className="w-[120px] min-w-[100px]">
            Summe
          </Column>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)}>
            <Cell>{row.label}</Cell>
            {sumColumns.map((column) => (
              <Cell key={column.key} numeric>
                <Money cents={row.sums[column.key]} />
              </Cell>
            ))}
            <Cell numeric>
              <Money cents={row.sums.total} strong />
            </Cell>
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}

function TradeCosts({ rows }: { readonly rows: readonly CostRow[] }) {
  return (
    <TablePanel
      title="Je Gewerk"
      caption="Kosten je Gewerk nach der Kostengruppe der DIN 276"
      cards={rows.map((row) => ({
        key: rowKey(row),
        title: row.id === null ? row.label : `${row.id} ${row.label}`,
        sub: partsOf(row.sums),
        right: euros(row.sums.total),
      }))}
    >
      <thead>
        <tr>
          <Column className="w-[60px] min-w-[56px]">KG</Column>
          <Column className="min-w-[180px]">Gewerk</Column>
          {sumColumns.map((column) => (
            <Column key={column.key} numeric className={column.width}>
              {column.label}
            </Column>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)}>
            <Cell>{row.id ?? ''}</Cell>
            <Cell>{row.label}</Cell>
            {sumColumns.map((column) => (
              <Cell key={column.key} numeric>
                <Money cents={row.sums[column.key]} />
              </Cell>
            ))}
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}

function AssetCosts({ rows }: { readonly rows: readonly CostRow[] }) {
  return (
    <TablePanel
      title="Je Anlage, die teuersten"
      caption="Die Anlagen mit den höchsten Kosten im Zeitraum"
      note={costWords.assets}
      cards={rows.map((row) => ({
        key: rowKey(row),
        title:
          row.id === null ? (
            row.label
          ) : (
            <Link to="/anlagen/$assetId" params={{ assetId: row.id }} className={cardLink}>
              {row.label}
            </Link>
          ),
        sub: [row.number, row.place, partsOf(row.sums)]
          .filter((part) => part !== null && part !== '')
          .join(' · '),
        right: euros(row.sums.total),
      }))}
    >
      <thead>
        <tr>
          <Column className="w-[96px] min-w-[90px]">Nummer</Column>
          <Column className="min-w-[180px]">Anlage</Column>
          <Column className="w-[150px] min-w-[120px]">Gebäude</Column>
          <Column numeric className="w-[160px] min-w-[130px]">
            Eigen und Material
          </Column>
          <Column numeric className="w-[120px] min-w-[100px]">
            Fremd
          </Column>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)}>
            <Cell>{row.number ?? ''}</Cell>
            <Cell>
              {row.id === null ? (
                row.label
              ) : (
                <Link to="/anlagen/$assetId" params={{ assetId: row.id }} className={factLink}>
                  {row.label}
                </Link>
              )}
            </Cell>
            <Cell>{row.place ?? ''}</Cell>
            <Cell numeric>
              <Money cents={row.sums.own + row.sums.material} />
            </Cell>
            <Cell numeric>
              <Money cents={row.sums.orders + row.sums.contracts} />
            </Cell>
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}

/**
 * The view of costs (#660), the board "Auswertungen: Kosten": per building,
 * per cost centre, per trade and the dearest assets of the period. Never a figure per person:
 * no column and no filter of one.
 */
export function CostTables({ view }: { readonly view: CostView }) {
  if (view.buildings.length === 0) {
    return (
      <Panel>
        <Empty>{costWords.none}</Empty>
      </Panel>
    )
  }

  return (
    <>
      <BuildingCosts rows={view.buildings} />
      <CenterCosts rows={view.centers} />
      <TradeCosts rows={view.trades} />
      {view.assets.length === 0 ? null : <AssetCosts rows={view.assets} />}
    </>
  )
}
