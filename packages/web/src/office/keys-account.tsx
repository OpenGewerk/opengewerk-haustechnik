import type { OwnKeyEntry } from '@opengewerk/haustechnik-domain'
import { Cell, Column, Status, TablePanel } from '@opengewerk/platform-web'
import { date } from '@opengewerk/platform-web/format'
import { request } from '@opengewerk/platform-web/sync'
import { useQuery } from '@tanstack/react-query'

/**
 * "Deine Schlüssel" under "Konto" (#657, 4.13 of the concept, decided on
 * 11.12.2026): the copies the person signed in has, since when and until
 * when. Their own, which no right opens or closes; nothing for somebody who
 * has none.
 */
export const myKeyWords = {
  note: 'Zurückgenommen wird ein Exemplar von der Person, die es ausgegeben hat, oder im Büro.',
} as const

export const myKeysQuery = {
  queryKey: ['locking-systems', 'mine'],
  queryFn: () => request<OwnKeyEntry[]>('/key-issues/mine'),
} as const

export function MyKeysCard() {
  const mine = useQuery(myKeysQuery)
  const rows = mine.data ?? []

  if (rows.length === 0) {
    return null
  }

  return (
    <TablePanel
      title="Deine Schlüssel"
      caption="Deine Schlüssel mit seit wann und zurück bis"
      grow={false}
      note={myKeyWords.note}
      cards={rows.map((entry) => ({
        key: entry.issueId,
        title: entry.copy,
        sub: [entry.keyName, entry.property, `seit ${date(entry.since)}`].join(' · '),
        right: entry.overdue ? <Status tone="conflict">Überfällig</Status> : null,
      }))}
    >
      <thead>
        <tr>
          <Column className="min-w-[160px]">Exemplar</Column>
          <Column className="min-w-[200px]">Schlüssel</Column>
          <Column className="w-[120px]">Seit</Column>
          <Column className="w-[140px]">Zurück bis</Column>
        </tr>
      </thead>
      <tbody>
        {rows.map((entry) => (
          <tr key={entry.issueId}>
            <Cell>{entry.copy}</Cell>
            <Cell>
              <div className="leading-[1.32]">
                {entry.keyName}
                <div className="text-[12px] text-ink-faint">{entry.property}</div>
              </div>
            </Cell>
            <Cell>{date(entry.since)}</Cell>
            <Cell>
              {entry.dueOn === null ? (
                ''
              ) : entry.overdue ? (
                <Status tone="conflict">{`Überfällig seit ${date(entry.dueOn)}`}</Status>
              ) : (
                date(entry.dueOn)
              )}
            </Cell>
          </tr>
        ))}
      </tbody>
    </TablePanel>
  )
}
