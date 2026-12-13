import { calendarWords as words } from '@opengewerk/haustechnik-domain'
import { Button, Confirm, Panel, Status } from '@opengewerk/platform-web'
import { date } from '@opengewerk/platform-web/format'
import { NoteBox, SettingsText } from '@opengewerk/platform-web/office'
import { RequestRefused, request, useSyncStatus } from '@opengewerk/platform-web/sync'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Calendar, Check, Copy, RefreshCw } from 'lucide-react'
import { useState } from 'react'

/**
 * "Konto": the own calendar (#659, the boards "Konto: eigene Schlüssel und
 * Kalender-Abo" and "… neue Adresse des Kalenders"). With a network only; the
 * calendar itself is fetched by the calendar of the person, not by this
 * application.
 *
 * The address is in this card only right after it was made, as the link of an
 * invitation is: the server keeps its hash. Leaving the screen loses it, and
 * whoever needs it again makes a new one, which ends the one before.
 */

interface OwnCalendar {
  readonly since: string | null
}

interface MadeCalendar {
  readonly address: string
  readonly since: string
}

const ownCalendarKey = ['calendar', 'feed'] as const

type Question = 'renew' | 'end' | null

export function CalendarCard() {
  const queries = useQueryClient()
  const { online } = useSyncStatus()
  const own = useQuery({
    queryKey: ownCalendarKey,
    queryFn: () => request<OwnCalendar>('/calendar/feed'),
    enabled: online,
    // Read anew each time the card opens, past the half minute the
    // application keeps an answer: what the cache holds may be from before an
    // address was made elsewhere.
    refetchOnMount: 'always',
    // And when the network comes back, which a fresh answer would skip.
    staleTime: 0,
  })
  // The address made here, with the day it stands from: another window that
  // renews or ends the subscription leaves it behind, and it goes.
  const [made, setMade] = useState<MadeCalendar | null>(null)
  const [renewed, setRenewed] = useState(false)
  const [asking, setAsking] = useState<Question>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const since = own.data?.since ?? null
  const address =
    made !== null && (own.data === undefined || own.data.since === made.since) ? made.address : null
  const setUp = since !== null || address !== null
  // Made without asking only where this screen has just read that there is
  // none: after a failed or not yet finished reading, or from what an earlier
  // screen left in the cache, a new address would end one without a question.
  const known = own.isSuccess && !own.isFetching

  const refused = (error: unknown, otherwise: string) => {
    setTrouble(error instanceof RequestRefused ? error.message : otherwise)
  }

  // A reading still under way would put back what was before the change.
  const settle = () => queries.cancelQueries({ queryKey: ownCalendarKey })
  const make = useMutation({
    // Ending an address there is takes the word of the question that asked for it.
    mutationFn: (renew: boolean) =>
      request<MadeCalendar>('/calendar/feed', {
        method: 'POST',
        body: JSON.stringify({ renew }),
      }),
    onMutate: settle,
    onSuccess: async (answer) => {
      setRenewed(setUp)
      setMade(answer)
      setAsking(null)
      await queries.cancelQueries({ queryKey: ownCalendarKey })
      queries.setQueryData(ownCalendarKey, { since: answer.since })
    },
    onError: (error) => {
      setAsking(null)
      refused(error, words.madeFailed)
      // A refusal may come of a state this screen has not read: read it anew.
      void queries.invalidateQueries({ queryKey: ownCalendarKey })
    },
  })
  const end = useMutation({
    mutationFn: () => request('/calendar/feed', { method: 'DELETE' }),
    onMutate: settle,
    onSuccess: async () => {
      setMade(null)
      setRenewed(false)
      setAsking(null)
      // A reading begun while the request ran would put the old state back.
      await queries.cancelQueries({ queryKey: ownCalendarKey })
      queries.setQueryData(ownCalendarKey, { since: null })
    },
    onError: (error) => {
      setAsking(null)
      refused(error, words.endFailed)
    },
  })
  const busy = make.isPending || end.isPending

  return (
    <Panel title={words.title} roomy>
      <div className="flex flex-col gap-3">
        <SettingsText>{words.lead}</SettingsText>
        {address !== null ? (
          <>
            <output
              aria-label="Adresse des Kalenders"
              className="rounded-[5px] border border-line-strong bg-surface-sunken px-[11px] py-[9px] font-mono text-[13px] leading-[1.45] select-all [overflow-wrap:anywhere]"
            >
              {address}
            </output>
            <div>
              <Button
                icon={Copy}
                onClick={() => {
                  void navigator.clipboard?.writeText(address)
                }}
              >
                Kopieren
              </Button>
            </div>
            <NoteBox tone="waiting">{renewed ? words.renewed : words.once}</NoteBox>
          </>
        ) : since !== null ? (
          <>
            <div>
              <Status tone="done" icon={Check}>
                {`Abo seit ${date(since)}`}
              </Status>
            </div>
            <SettingsText muted>{words.gone}</SettingsText>
          </>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {setUp ? (
            <>
              <Button
                icon={RefreshCw}
                disabled={!online || busy}
                onClick={() => {
                  setTrouble(null)
                  setAsking('renew')
                }}
              >
                Neue Adresse erzeugen
              </Button>
              <Button
                disabled={!online || busy}
                onClick={() => {
                  setTrouble(null)
                  setAsking('end')
                }}
              >
                Abo beenden
              </Button>
            </>
          ) : (
            <Button
              tone="primary"
              icon={Calendar}
              disabled={!online || busy || !known}
              onClick={() => {
                setTrouble(null)
                make.mutate(false)
              }}
            >
              Adresse erzeugen
            </Button>
          )}
        </div>
        {address === null ? <p className="m-0 text-[12px] text-ink-muted">{words.hint}</p> : null}
        {online ? null : <SettingsText muted>{words.offline}</SettingsText>}
        {online && own.isError && !setUp ? (
          <p role="alert" className="m-0 text-[13px] font-semibold text-conflict">
            {words.unknown}
          </p>
        ) : null}
        {trouble !== null ? (
          <p role="alert" className="m-0 text-[13px] font-semibold text-conflict">
            {trouble}
          </p>
        ) : null}
      </div>
      <Confirm
        open={asking === 'renew'}
        title={words.renewTitle}
        confirm="Neue Adresse erzeugen"
        tone="primary"
        busy={busy}
        onConfirm={() => {
          make.mutate(true)
        }}
        onCancel={() => {
          setAsking(null)
        }}
      >
        {words.renew}
      </Confirm>
      <Confirm
        open={asking === 'end'}
        title={words.endTitle}
        confirm="Abo beenden"
        busy={busy}
        onConfirm={() => {
          end.mutate()
        }}
        onCancel={() => {
          setAsking(null)
        }}
      >
        {words.end}
      </Confirm>
    </Panel>
  )
}
