import {
  accessDesignationMaxLength,
  accessHintMaxLength,
  accessProblem,
  accessValueMaxLength,
  byNameIn,
  type RevealedAccess,
} from '@opengewerk/haustechnik-domain'
import {
  Button,
  Confirm,
  Dialog,
  DialogActions,
  Field,
  Panel,
  SelectField,
} from '@opengewerk/platform-web'
import { NoteBox } from '@opengewerk/platform-web/office'
import { useRight } from '@opengewerk/platform-web/session'
import { isRefusedForGood, request, text, useRelated } from '@opengewerk/platform-web/sync'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Eye, KeyRound, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { changedFields } from '../app/changed-fields.js'
import { saysWhy } from '../app/says-why.js'
import { useHoldsArea } from '../session/areas.js'
import { useKnown } from './known.js'

/** A way in as the server lists it (#654): what it opens, a hint, and whether it has a code. */
export interface ListedPlaceAccess {
  readonly id: string
  readonly propertyId: string
  readonly roomId: string | null
  readonly room: string | null
  readonly designation: string
  readonly hint: string | null
  readonly valueSetAt: string | null
}

export const placeAccessWords = {
  title: 'Zugänge',
  add: 'Hinzufügen',
  reveal: 'Aufdecken',
  onlyHint: 'nur Hinweis',
  empty: 'An dieser Liegenschaft ist noch kein Zugang eingetragen.',
  loading: 'Die Zugänge werden geladen …',
  failed: 'Die Zugänge ließen sich nicht laden.',
  again: 'Noch einmal laden',
  note: 'Ein Code zeigt sich nur auf Anfrage, und jedes Aufdecken steht mit Person und Zeit im Protokoll.',
  shown: (at: string) =>
    `Aufgedeckt von Ihnen um ${at}. Das steht im Protokoll und verschwindet in 60 Sekunden.`,
  unreadable:
    'Der Code lässt sich nicht mehr öffnen, weil sich der Schlüssel der Instanz geändert hat. Er muss neu gesetzt werden.',
  none: 'Für diesen Zugang ist kein Code gespeichert.',
  offline: 'Ohne Verbindung lässt sich hier nichts aufdecken oder ändern.',
  designation: 'Was er öffnet',
  at: 'An',
  atHint: 'Die Liegenschaft selbst oder einer ihrer Räume.',
  property: 'Die Liegenschaft selbst',
  hint: 'Hinweis',
  value: 'Code oder Kombination',
  valueHint: 'Wird versiegelt gespeichert. Leer, wenn es nur einen Hinweis gibt.',
  valueKept: 'Leer lassen, um den gespeicherten Code zu behalten.',
  valueInDoubt:
    'Der neue Code kann trotz des Abbruchs schon gelten. Tragen Sie noch einmal ein, welcher gelten soll. Sie können auch abbrechen und den Code aufdecken, dann sehen Sie, welcher gilt.',
  onSite:
    'Vor Ort steht der Code auf einem Gerät nur, solange seine Person dort einen offenen Rundgang, Auftrag oder Vorgang hat. Jedes Aufdecken steht ein Jahr lang im Protokoll, mit Person und Zeit.',
  remove: 'Entfernen',
  removal:
    'Danach steht der Zugang an dieser Liegenschaft nicht mehr, und sein Code ist gelöscht. Ein Gerät vor Ort lässt ihn mit seinem nächsten Abgleich los.',
}

/** The ways into a property and its rooms, read from the server. */
export function placeAccessesQuery(propertyId: string) {
  return {
    queryKey: ['place-accesses', propertyId],
    queryFn: () =>
      request<ListedPlaceAccess[]>(`/properties/${encodeURIComponent(propertyId)}/accesses`),
  } as const
}

/** The time of the clock, as the card says when a code was shown. */
function clock(at: Date): string {
  return at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}

/**
 * The ways into a property and its rooms (#654, sections 4.1 and 4.13 of the
 * concept), on the page of the property as `accesses_card` of the boards
 * draws them: what each opens and its hint, and the code on request, shown
 * for a minute. Every showing leaves a trace on the server, which the card
 * says. Whoever may keep them adds one and opens one to change it.
 */
export function PlaceAccessesCard({
  propertyId,
  propertyName,
  areaId,
}: {
  readonly propertyId: string
  readonly propertyName: string
  readonly areaId: unknown
}) {
  const reads = useRight('code.reveal')
  const holds = useHoldsArea(areaId)
  // At the property only whoever holds its area keeps them, as everything there (#309).
  const keeps = useRight('code.write') && holds
  const accesses = useQuery({ ...placeAccessesQuery(propertyId), enabled: reads })
  const queries = useQueryClient()
  const [open, setOpen] = useState<ListedPlaceAccess | 'new' | null>(null)
  // The code shown, with the moment it was set: a code changed meanwhile is
  // not the one that was shown, and goes from the screen.
  const [shown, setShown] = useState<{
    readonly id: string
    readonly value: string
    readonly valueSetAt: string | null
    readonly at: Date
  } | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  // The last showing asked for, and the way in it is for: the answer to one
  // asked before it comes too late, and so does one for a way in changed
  // while it was on its way.
  const asked = useRef(0)
  const askedFor = useRef<string | null>(null)

  // A code stands for a minute, then goes from the screen.
  useEffect(() => {
    if (shown === null) {
      return undefined
    }

    const timer = window.setTimeout(() => {
      setShown(null)
    }, 60_000)

    return () => {
      window.clearTimeout(timer)
    }
  }, [shown])

  if (!reads) {
    return null
  }

  const list = accesses.data ?? []

  async function reveal(access: ListedPlaceAccess) {
    setTrouble(null)
    asked.current += 1
    askedFor.current = access.id

    const asking = asked.current

    try {
      const answer = await request<RevealedAccess & { readonly valueSetAt?: string | null }>(
        `/properties/${encodeURIComponent(propertyId)}/accesses/${encodeURIComponent(access.id)}/reveal`,
        { method: 'POST', body: JSON.stringify({}) },
      )

      if (asking !== asked.current) {
        return
      }

      if (answer.state === 'readable') {
        // A code changed since the list was read: the list is read again, so
        // that it names the code that was opened.
        if (answer.valueSetAt !== undefined && answer.valueSetAt !== access.valueSetAt) {
          void queries.invalidateQueries({ queryKey: ['place-accesses', propertyId] })
        }

        setShown({
          id: access.id,
          value: answer.value,
          // The moment of the code the server opened, which a list read
          // before may not know yet.
          valueSetAt: answer.valueSetAt ?? access.valueSetAt,
          at: new Date(),
        })
      } else {
        setTrouble(
          answer.state === 'unreadable' ? placeAccessWords.unreadable : placeAccessWords.none,
        )
      }
    } catch (error) {
      if (asking === asked.current) {
        setTrouble(saysWhy(error) ? error.message : placeAccessWords.offline)
      }
    }
  }

  return (
    <Panel
      title={placeAccessWords.title}
      action={
        keeps ? (
          <Button
            size="small"
            icon={Plus}
            onClick={() => {
              setOpen('new')
            }}
          >
            {placeAccessWords.add}
          </Button>
        ) : null
      }
    >
      {accesses.data === undefined ? (
        accesses.isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[14px]">{placeAccessWords.failed}</p>
            <Button
              size="small"
              onClick={() => {
                void accesses.refetch()
              }}
            >
              {placeAccessWords.again}
            </Button>
          </div>
        ) : (
          <p className="text-[14px] text-ink-muted">{placeAccessWords.loading}</p>
        )
      ) : list.length === 0 ? (
        <p className="text-[14px] text-ink-muted">{placeAccessWords.empty}</p>
      ) : (
        <ul aria-label={placeAccessWords.title} className="flex flex-col">
          {list.map((access) => (
            <li
              key={access.id}
              className="flex items-start gap-2.5 border-b border-line py-2 last:border-b-0"
            >
              <KeyRound size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-muted" />
              <div className="min-w-0 grow leading-[1.35]">
                {keeps ? (
                  <button
                    type="button"
                    className="text-left text-[14px] font-semibold hover:underline"
                    onClick={() => {
                      setOpen(access)
                    }}
                  >
                    {access.designation}
                  </button>
                ) : (
                  <div className="text-[14px] font-semibold">{access.designation}</div>
                )}
                <div className="text-[13px] text-ink-faint">
                  {[access.room, access.hint].filter((part) => part !== null).join(', ')}
                </div>
              </div>
              {access.valueSetAt === null ? (
                <span className="shrink-0 text-[12px] text-ink-muted">
                  {placeAccessWords.onlyHint}
                </span>
              ) : shown?.id === access.id && shown.valueSetAt === access.valueSetAt ? (
                <span className="shrink-0 font-mono text-[18px] font-bold tracking-[3px]">
                  {shown.value}
                </span>
              ) : (
                <Button
                  size="small"
                  icon={Eye}
                  onClick={() => {
                    void reveal(access)
                  }}
                >
                  {placeAccessWords.reveal}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {trouble ? (
        <p role="alert" className="mt-2 text-[13px] text-conflict">
          {trouble}
        </p>
      ) : null}
      <p className="mt-2 text-[12px] leading-[1.4] text-ink-muted">
        {shown === null ? placeAccessWords.note : placeAccessWords.shown(clock(shown.at))}
      </p>
      {open === null ? null : (
        <PlaceAccessDialog
          key={open === 'new' ? 'new' : open.id}
          propertyId={propertyId}
          propertyName={propertyName}
          holdsTheProperty={holds}
          access={open === 'new' ? undefined : open}
          onClose={() => {
            setOpen(null)
          }}
          onChanged={(id) => {
            // A code changed or removed here is not the one shown any more,
            // whether or not the list could be read again.
            setShown((before) => (before?.id === id ? null : before))

            if (askedFor.current === id) {
              asked.current += 1
              askedFor.current = null
            }
          }}
        />
      )}
    </Panel>
  )
}

/**
 * Adding or changing a way in, as `liegenschaft_zugang_neu` of the boards
 * draws it: what it opens, the property itself or one of its rooms, a hint,
 * and the code, which goes sealed to the server and never comes back here.
 * Only what changed goes out; an empty code keeps the one there is.
 */
function PlaceAccessDialog({
  propertyId,
  propertyName,
  holdsTheProperty,
  access,
  onClose,
  onChanged,
}: {
  readonly propertyId: string
  readonly propertyName: string
  readonly holdsTheProperty: boolean
  readonly access?: ListedPlaceAccess
  readonly onClose: () => void
  readonly onChanged: (id: string) => void
}) {
  const queries = useQueryClient()
  const rooms = useRelated('rooms', 'propertyId', propertyId)
  const { known, doubtAfter } = useKnown()
  // The way in as the dialog opened with it: what it sends is what differs (#671).
  const [opened] = useState(() => ({
    designation: access?.designation,
    hint: access?.hint ?? null,
    roomId: access?.roomId ?? null,
  }))
  const [designation, setDesignation] = useState(access?.designation ?? '')
  const [roomId, setRoomId] = useState(access?.roomId ?? '')
  const [hint, setHint] = useState(access?.hint ?? '')
  const [value, setValue] = useState('')
  // A new code whose answer got lost may stand there already, and the old one is
  // not known here: an empty field would leave it without a word (#774).
  const [valueInDoubt, setValueInDoubt] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [asking, setAsking] = useState(false)
  const path = `/properties/${encodeURIComponent(propertyId)}/accesses`
  const choices = [
    // Whoever holds only the area of a building puts nothing on the property itself.
    ...(holdsTheProperty || access?.roomId === null
      ? [{ value: '', label: placeAccessWords.property }]
      : []),
    ...rooms
      .filter((room) => room['deletedAt'] === null || room.id === access?.roomId)
      .map((room) => ({ value: String(room.id), label: text(room, 'name') }))
      .sort((left, right) => byNameIn(left.label, right.label)),
  ]

  async function sent(
    method: 'POST' | 'PATCH' | 'DELETE',
    at: string,
    body?: object,
    failed?: (error: unknown) => void,
  ) {
    setWorking(true)
    setProblem(null)

    try {
      await request(at, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      if (access !== undefined) {
        onChanged(access.id)
      }

      await queries.invalidateQueries({ queryKey: ['place-accesses', propertyId] })
      onClose()
    } catch (error) {
      failed?.(error)

      // It may have come through all the same: a code shown on the card may be
      // the one from before, and whether there is one is read anew (#774).
      if (!isRefusedForGood(error)) {
        if (access !== undefined) {
          onChanged(access.id)
        }

        void queries.invalidateQueries({ queryKey: ['place-accesses', propertyId] })
      }

      setProblem(saysWhy(error) ? error.message : placeAccessWords.offline)
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog
      title={access === undefined ? 'Zugang hinzufügen' : `${access.designation} bearbeiten`}
      sub={propertyName}
      width={640}
      onClose={onClose}
    >
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()

          const found = accessProblem({
            designation: designation.trim(),
            hint: hint.trim() === '' ? null : hint.trim(),
            ...(value === '' ? {} : { value }),
          })

          if (found) {
            setProblem(found)

            return
          }

          const values = {
            designation: designation.trim(),
            hint: hint.trim() === '' ? null : hint.trim(),
            roomId: roomId === '' ? null : roomId,
          }

          if (access === undefined) {
            void sent('POST', path, { ...values, ...(value === '' ? {} : { value }) })

            return
          }

          if (value === '' && valueInDoubt) {
            setProblem(placeAccessWords.valueInDoubt)

            return
          }

          // Only what changed here goes out (#671).
          const changed = changedFields(values, known(opened))
          const body = { ...changed, ...(value === '' ? {} : { value }) }

          if (Object.keys(body).length === 0) {
            onClose()

            return
          }

          void sent('PATCH', `${path}/${encodeURIComponent(access.id)}`, body, (error) => {
            doubtAfter(error, opened, values, body)
            setValueInDoubt((before) => before || (value !== '' && !isRefusedForGood(error)))
          })
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={placeAccessWords.designation}
            required
            starred
            value={designation}
            maxLength={accessDesignationMaxLength}
            onChange={(event) => {
              setDesignation(event.target.value)
            }}
          />
          <SelectField
            label={placeAccessWords.at}
            value={roomId}
            options={choices}
            hint={placeAccessWords.atHint}
            onChange={setRoomId}
          />
        </div>
        <Field
          label={placeAccessWords.hint}
          value={hint}
          maxLength={accessHintMaxLength}
          onChange={(event) => {
            setHint(event.target.value)
          }}
        />
        <Field
          label={placeAccessWords.value}
          type="password"
          autoComplete="new-password"
          value={value}
          maxLength={accessValueMaxLength}
          // Which code is the stored one is open while a new one is in doubt (#774).
          {...(valueInDoubt
            ? {}
            : {
                hint:
                  access === undefined || access.valueSetAt === null
                    ? placeAccessWords.valueHint
                    : placeAccessWords.valueKept,
              })}
          onChange={(event) => {
            setValue(event.target.value)
          }}
        />
        <NoteBox tone="neutral">{placeAccessWords.onSite}</NoteBox>
        {problem ? (
          <p role="alert" className="text-[13px] text-conflict">
            {problem}
          </p>
        ) : null}
        <DialogActions>
          {access === undefined ? null : (
            <Button
              type="button"
              tone="danger"
              icon={Trash2}
              disabled={working}
              onClick={() => {
                setAsking(true)
              }}
            >
              {placeAccessWords.remove}
            </Button>
          )}
          <Button type="button" disabled={working} onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" tone="primary" icon={Check} disabled={working}>
            {working ? 'Einen Moment' : 'Speichern'}
          </Button>
        </DialogActions>
      </form>
      {access === undefined ? null : (
        <Confirm
          open={asking}
          title={`${access.designation} entfernen?`}
          confirm={placeAccessWords.remove}
          busy={working}
          onCancel={() => {
            setAsking(false)
          }}
          onConfirm={() => {
            setAsking(false)
            void sent('DELETE', `${path}/${encodeURIComponent(access.id)}`)
          }}
        >
          {placeAccessWords.removal}
        </Confirm>
      )}
    </Dialog>
  )
}
