import { byNameIn, type KeyOverviewEntry, keyOverviewLabels } from '@opengewerk/haustechnik-domain'
import { Cell, Column, Panel, Status, statusIcons, TablePanel } from '@opengewerk/platform-web'
import { date } from '@opengewerk/platform-web/format'
import { Chip, Empty, PageHead, Screen, useTableExport } from '@opengewerk/platform-web/office'
import { RequestRefused } from '@opengewerk/platform-web/sync'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { KeyRound } from 'lucide-react'
import { useMemo, useState } from 'react'

import { keyOverviewQuery, keyPlaces } from '../key-addresses.js'
import { factLink } from '../links.js'
import { KeyTabs } from '../key-tabs.js'
import { RegisterFilter } from '../register-filter.js'

/**
 * "Schlüssel", the tab "Ausgegeben" (#657, 4.13 of the concept, the boards
 * "Schlüssel: ausgegebene Exemplare" and "nur überfällige"): every copy handed
 * out and every copy lost in the own areas, who has it, since when and until
 * when, narrowed by property, locking system and state, also as a table. From
 * the Technische Leitung on; only the copies, no count per person.
 */
export const keyOverviewWords = {
  sub: 'Schließanlagen je Liegenschaft, Schlüssel mit ihren Exemplaren, und wer welches hat.',
  caption: 'Ausgegebene und verlorene Exemplare mit Liegenschaft und Schließanlage',
  note: 'Ein überfälliges Exemplar steht auch im Lagebild und als Frist; erinnert wird, wer es ausgegeben hat. Ein verlorenes bleibt mit seinem Zustand stehen und lässt sich nicht mehr ausgeben.',
  none: 'Gerade ist kein Exemplar ausgegeben und keines verloren.',
  noneHere: 'Hier ist keines.',
  allStates: 'Alle',
  allProperties: 'Alle Liegenschaften',
  allSystems: 'Alle',
} as const

type Narrowed = 'all' | 'overdue' | 'lost'

/** "Schulzentrum Am Lindenhain, Schließanlage Schulzentrum." when every copy shown is of one system. */
function placeOf(entries: readonly KeyOverviewEntry[]): string {
  const [first] = entries

  return first !== undefined && entries.every((entry) => entry.system.id === first.system.id)
    ? `${first.property.name}, ${first.system.name}.`
    : ''
}

const refusedOnce = (count: number, error: Error) => !(error instanceof RequestRefused) && count < 2

function StateOf({ entry }: { readonly entry: KeyOverviewEntry }) {
  switch (entry.state) {
    case 'overdue':
      return <Status tone="conflict">{keyOverviewLabels.overdue}</Status>
    case 'lost':
      return (
        <Status tone="conflict" icon={statusIcons.ban}>
          {keyOverviewLabels.lost}
        </Status>
      )
    case 'out':
      return (
        <Status tone="neutral" icon={KeyRound}>
          {keyOverviewLabels.out}
        </Status>
      )
  }
}

/** The address of the table of the overview, with the narrowing of the screen (#657). */
export function keyOverviewTableAddress(narrowing: {
  readonly state: Narrowed
  readonly propertyId: string
  readonly systemId: string
}): string {
  const query = new URLSearchParams()

  if (narrowing.state !== 'all') {
    query.set('state', narrowing.state)
  }

  if (narrowing.propertyId !== '') {
    query.set('propertyId', narrowing.propertyId)
  }

  if (narrowing.systemId !== '') {
    query.set('systemId', narrowing.systemId)
  }

  const said = query.toString()

  return said === '' ? '/key-issues/table' : `/key-issues/table?${said}`
}

export function KeyOverviewScreen() {
  const entries = useQuery({ ...keyOverviewQuery, retry: refusedOnce })
  const [narrowed, setNarrowed] = useState<Narrowed>('all')
  const [propertyId, setPropertyId] = useState('')
  const [systemId, setSystemId] = useState('')
  // The table holds what the screen shows: the narrowing goes with it.
  const table = useTableExport(keyOverviewTableAddress({ state: narrowed, propertyId, systemId }))
  const all = useMemo(() => entries.data ?? [], [entries.data])
  const properties = useMemo(
    () =>
      [...new Map(all.map((entry) => [entry.property.id, entry.property.name])).entries()].sort(
        (left, right) => byNameIn(left[1], right[1]),
      ),
    [all],
  )
  const systems = useMemo(
    () =>
      [
        ...new Map(
          all
            .filter((entry) => propertyId === '' || entry.property.id === propertyId)
            .map((entry) => [entry.system.id, entry.system.name]),
        ).entries(),
      ].sort((left, right) => byNameIn(left[1], right[1])),
    [all, propertyId],
  )
  const placed = all.filter(
    (entry) =>
      (propertyId === '' || entry.property.id === propertyId) &&
      (systemId === '' || entry.system.id === systemId),
  )
  const shown = placed.filter((entry) => narrowed === 'all' || entry.state === narrowed)
  // All of one system: it stands once, under the table, and each copy names its key only.
  const onePlace = placeOf(shown) !== ''
  const countOf = (state: Narrowed) =>
    state === 'all' ? placed.length : placed.filter((entry) => entry.state === state).length

  return (
    <Screen>
      <PageHead title="Schlüssel" sub={keyOverviewWords.sub} actions={table.button} />
      <KeyTabs current="overview" />
      {table.trouble}
      {entries.data === undefined ? (
        <Panel>
          <Empty>
            {entries.isError
              ? 'Die Übersicht ließ sich nicht laden. Sie kommt vom Server, mit Verbindung.'
              : 'Wird geladen …'}
          </Empty>
        </Panel>
      ) : all.length === 0 ? (
        <Panel>
          <Empty>{keyOverviewWords.none}</Empty>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-x-2.5 gap-y-2">
            <div role="group" aria-label="Liste" className="flex flex-wrap gap-1.5">
              {(['all', 'overdue', 'lost'] as const).map((each) => (
                <Chip
                  key={each}
                  pressed={narrowed === each}
                  onPress={() => {
                    setNarrowed(each)
                  }}
                >
                  {`${each === 'all' ? keyOverviewWords.allStates : keyOverviewLabels[each]} ${countOf(each).toLocaleString('de-DE')}`}
                </Chip>
              ))}
            </div>
            <span className="grow max-lg:hidden" />
            <div className="flex flex-wrap items-end gap-2.5 max-lg:w-full">
              <RegisterFilter
                label="Liegenschaft"
                className="lg:w-[220px]"
                value={propertyId}
                onChange={(value) => {
                  setPropertyId(value)
                  setSystemId('')
                }}
              >
                <option value="">{keyOverviewWords.allProperties}</option>
                {properties.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </RegisterFilter>
              <RegisterFilter
                label="Schließanlage"
                className="lg:w-[200px]"
                value={systemId}
                onChange={setSystemId}
              >
                <option value="">{keyOverviewWords.allSystems}</option>
                {systems.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </RegisterFilter>
            </div>
          </div>
          {shown.length === 0 ? (
            <Panel>
              <Empty>{keyOverviewWords.noneHere}</Empty>
            </Panel>
          ) : (
            <TablePanel
              caption={keyOverviewWords.caption}
              note={[placeOf(shown), keyOverviewWords.note].filter(Boolean).join(' ')}
              cards={shown.map((entry) => ({
                key: entry.issueId,
                title: <Link to={keyPlaces.key(entry.key.id)}>{entry.copy}</Link>,
                sub: [entry.person, `seit ${date(entry.since)}`].join(' · '),
                right: keyOverviewLabels[entry.state],
              }))}
            >
              <thead>
                <tr>
                  <Column className="w-[220px] min-w-[180px]">Exemplar</Column>
                  <Column className="min-w-[200px]">Bei</Column>
                  <Column className="w-[110px]">Seit</Column>
                  <Column className="w-[110px]">Zurück bis</Column>
                  <Column className="w-[140px]">Zustand</Column>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => (
                  <tr key={entry.issueId}>
                    <Cell>
                      <div className="leading-[1.32]">
                        <Link
                          to={keyPlaces.key(entry.key.id)}
                          className={`${factLink} font-semibold`}
                        >
                          {entry.copy}
                        </Link>
                        <div className="text-[12px] text-ink-faint">
                          {onePlace
                            ? entry.key.name
                            : [entry.key.name, entry.system.name, entry.property.name].join(', ')}
                        </div>
                      </div>
                    </Cell>
                    <Cell>
                      <div className="leading-[1.32]">
                        <div className="font-medium">{entry.person}</div>
                        {entry.detail === null || entry.detail === '' ? null : (
                          <div className="text-[12px] text-ink-faint">{entry.detail}</div>
                        )}
                      </div>
                    </Cell>
                    <Cell>{date(entry.since)}</Cell>
                    <Cell className={entry.state === 'overdue' ? 'text-conflict' : undefined}>
                      {entry.dueOn === null ? '' : date(entry.dueOn)}
                    </Cell>
                    <Cell>
                      <StateOf entry={entry} />
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </TablePanel>
          )}
        </>
      )}
    </Screen>
  )
}
