import {
  type ActivityCandidates,
  activityPlanChangeProblems,
  addDays,
  isCalendarDay,
  isoWeekOf,
  nextWorkingDay,
  type PlanningBoard,
  type PlanningItem,
  planningWords,
  unavailabilityProblems,
} from '@opengewerk/haustechnik-domain'
import {
  Button,
  Dialog,
  DialogActions,
  Field,
  IconButton,
  Panel,
  SelectField,
} from '@opengewerk/platform-web'
import { date, today } from '@opengewerk/platform-web/format'
import { Chip, Empty, NoteBox, PageHead, Screen } from '@opengewerk/platform-web/office'
import { useFollowingDraft } from '@opengewerk/platform-web/session'
import { refusalFor, request, useSync } from '@opengewerk/platform-web/sync'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, ChevronLeft, ChevronRight, ClipboardList, Route } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { askAt } from '../../sync/made-at.js'
import { changedFields } from '../../app/changed-fields.js'
import { useKnown } from '../known.js'
import { QualificationNotes } from '../qualification-note.js'
import { RegisterFilter } from '../register-filter.js'

/**
 * "Einsatzplanung" (#658, section 4.14, the boards "Einsatzplanung", "…
 * Zuteilen", "… Nicht verfügbar" and "… die eigene Woche"): the board of an
 * area for a week, what is open beside it, and the own week for whoever
 * gives out no work. A card is given out in the dialog "Zuteilen", opened by
 * a click or by dragging it onto a person and a day; it goes through the plan
 * of the activity, the same as everywhere.
 */

const planningKey = ['planning'] as const
const weekdays = ['Mo', 'Di', 'Mi', 'Do', 'Fr']

function Trouble({ children }: { readonly children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-[13px] font-semibold text-conflict">
      {children}
    </p>
  ) : null
}

/** "KW 51, 14. bis 18.12.2026". */
function weekLabel(days: readonly string[]): string {
  const first = days[0] ?? today()
  const last = days[days.length - 1] ?? first
  const week = isoWeekOf(first)

  return `KW ${String(week)}, ${String(Number(first.slice(8, 10)))}. bis ${date(last)}`
}

function dayHead(day: string): string {
  const weekday = weekdays[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7] ?? ''

  return `${weekday} ${day.slice(8, 10)}.${day.slice(5, 7)}.`
}

/** The columns of the grid: the people, then a week or one day. */
function columns(days: number): string {
  return days === 1
    ? 'grid-cols-[150px_minmax(140px,1fr)]'
    : 'grid-cols-[150px_repeat(5,minmax(140px,1fr))]'
}

/** Whether a person is not available on a day. */
function away(board: PlanningBoard, userId: string, day: string): boolean {
  return board.unavailable.some(
    (entry) => entry.userId === userId && entry.startsOn <= day && entry.endsOn >= day,
  )
}

function ItemCard({
  item,
  marked,
  onOpen,
}: {
  readonly item: PlanningItem
  readonly marked: boolean
  readonly onOpen: (item: PlanningItem) => void
}) {
  const time =
    item.plannedFrom !== null && item.plannedUntil !== null
      ? `${item.plannedFrom} bis ${item.plannedUntil}`
      : null
  const head =
    item.kind === 'round'
      ? 'Rundgang'
      : [item.number, time].filter((part) => part !== null).join(' · ')

  return (
    <button
      type="button"
      draggable={item.status === 'open'}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', item.activityId)
      }}
      onClick={() => {
        onOpen(item)
      }}
      className={`block w-full rounded border bg-surface px-2 py-1.5 text-left text-ink ${marked ? 'border-wait-line' : 'border-line'}`}
    >
      <span className="flex items-center gap-1 text-[12px] text-ink-faint">
        {item.kind === 'round' ? (
          <Route size={12} aria-hidden />
        ) : (
          <ClipboardList size={12} aria-hidden />
        )}
        {head === '' ? 'Auftrag' : head}
      </span>
      <span className="block text-[13px] font-semibold leading-[1.3]">{item.title}</span>
      {item.kind === 'round' ? (
        <span className="block text-[12px] text-ink-muted">{item.place}</span>
      ) : null}
    </button>
  )
}

function WeekGrid({
  board,
  onOpen,
  onDrop,
  onAway,
}: {
  readonly board: PlanningBoard
  readonly onOpen: (item: PlanningItem) => void
  readonly onDrop: (activityId: string, userId: string, day: string) => void
  readonly onAway: (entryId: string) => void
}) {
  return (
    <div
      role="table"
      aria-label={`Woche ${weekLabel(board.days)}`}
      // The week scrolls sideways on a phone: the keyboard reaches it too.
      tabIndex={0}
      className="grid overflow-x-auto rounded-md border border-line bg-surface"
    >
      <div role="row" className={`grid ${columns(board.days.length)} border-b border-line`}>
        <span role="columnheader" className="p-2">
          <span className="sr-only">Person</span>
        </span>
        {board.days.map((day) => (
          <span
            key={day}
            role="columnheader"
            className="p-2 text-[12px] font-semibold text-ink-muted"
          >
            {dayHead(day)}
          </span>
        ))}
      </div>
      {board.people.map((person) => (
        <div
          key={person.userId}
          role="row"
          className={`grid ${columns(board.days.length)} border-b border-row`}
        >
          <span role="rowheader" className="p-2 text-[13px] font-semibold">
            {person.name}
          </span>
          {board.days.map((day) => {
            const entry = board.unavailable.find(
              (each) => each.userId === person.userId && each.startsOn <= day && each.endsOn >= day,
            )
            const items = board.items.filter(
              (item) => item.performerUserId === person.userId && item.dueOn === day,
            )

            return (
              <div
                key={day}
                role="cell"
                aria-label={`${person.name}, ${date(day)}`}
                className="flex min-h-[76px] flex-col gap-1.5 border-l border-row p-1.5"
                onDragOver={(event) => {
                  if (!board.own) {
                    event.preventDefault()
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  onDrop(event.dataTransfer.getData('text/plain'), person.userId, day)
                }}
              >
                {entry === undefined ? null : board.own ? (
                  <span className="rounded border border-dashed border-strong bg-sunken px-2 py-1.5 text-[12px] text-ink-muted">
                    {planningWords.unavailable}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onAway(entry.id)
                    }}
                    className="rounded border border-dashed border-strong bg-sunken px-2 py-1.5 text-left text-[12px] text-ink-muted"
                  >
                    {planningWords.unavailable}
                  </button>
                )}
                {items.map((item) => (
                  <ItemCard
                    key={item.activityId}
                    item={item}
                    marked={entry !== undefined}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** An activity on the board, given to somebody or not. */
function itemOf(board: PlanningBoard, activityId: string): PlanningItem | undefined {
  return [...board.items, ...board.unassigned].find((each) => each.activityId === activityId)
}

/** "Zuteilen": a person, a day, and for a work order a time from and until. */
function AssignDialog({
  board,
  item,
  dropped,
  onClose,
}: {
  readonly board: PlanningBoard
  readonly item: PlanningItem
  /** Where the card was dropped; without it, the dialog follows what the board holds. */
  readonly dropped: { readonly userId: string; readonly day: string } | null
  readonly onClose: () => void
}) {
  const client = useSync()
  const queries = useQueryClient()
  const candidates = useQuery({
    queryKey: ['activities', item.activityId, 'candidates'],
    queryFn: () => request<ActivityCandidates>(`/activities/${item.activityId}/candidates`),
  })
  // Somebody not on the board is offered as nobody: the card is to be given out
  // again, and goes to nobody where that is left standing.
  const held = dropped?.userId ?? item.performerUserId ?? ''
  const stands = {
    userId: board.people.some((person) => person.userId === held) ? held : '',
    day: dropped?.day ?? item.dueOn,
    from: item.plannedFrom ?? '',
    until: item.plannedUntil ?? '',
  }
  const [working, setWorking] = useState(false)
  const [draft, setDraft, , , lost] = useFollowingDraft(stands, working)
  const { userId, day, from, until } = draft
  const { known, doubt } = useKnown()
  // A day outside the week on the board: its entries "nicht verfügbar" come
  // with the board of its own week.
  const beyond = isCalendarDay(day) && !board.days.includes(day) && board.areaId !== null
  const otherWeek = useQuery({
    queryKey: [...planningKey, day, board.areaId ?? ''],
    queryFn: () =>
      request<PlanningBoard>(
        `/planning?${new URLSearchParams({ week: day, areaId: board.areaId ?? '' }).toString()}`,
      ),
    enabled: beyond,
  })
  // What the board knows counts in any case, what the other week brings on top.
  const isAway =
    userId !== '' &&
    (away(board, userId, day) ||
      (beyond && otherWeek.data !== undefined && away(otherWeek.data, userId, day)))
  const [problem, setProblem] = useState<string | null>(null)
  const started = item.status !== 'open'

  async function send() {
    // Only what was changed here, or where the card was dropped (#767): the rest
    // stays as the server holds it, also where somebody gave it to a firm or
    // moved it out of the week meanwhile, which this board no longer shows. Who
    // carries it out goes as a whole, and so does its time.
    const was = known(stands)
    const values = {
      ...(dropped !== null ||
      userId !== was.userId ||
      (userId === '' && item.performerUserId !== null)
        ? {
            performer: 'own_staff',
            performerUserId: userId === '' ? null : userId,
            contractorNote: null,
            contractorId: null,
          }
        : {}),
      ...(dropped !== null || day !== was.day ? { dueOn: day } : {}),
      ...(from !== was.from || until !== was.until
        ? { plannedFrom: from === '' ? null : from, plannedUntil: until === '' ? null : until }
        : {}),
    }
    const [found] = Object.values(activityPlanChangeProblems(values))

    setProblem(found ?? null)

    if (found !== undefined) {
      return
    }

    if (Object.keys(values).length === 0) {
      onClose()

      return
    }

    setWorking(true)

    try {
      const result = await askAt(
        client,
        'PUT',
        `/activities/${item.activityId}/plan`,
        item.activityId,
        values,
      )

      if (result.outcome === 'refused') {
        setProblem(refusalFor(result))
        doubt(result, stands, draft, changedFields(draft, was))

        if (result.unsure === true) {
          lost(new Error('The change may have come through.'), draft)
        }

        return
      }

      await queries.invalidateQueries({ queryKey: planningKey })
      await queries.invalidateQueries({ queryKey: ['activities'] })
      onClose()
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog title="Zuteilen" width={520} onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <p className="text-[13px] text-ink-muted">
          {[item.number, item.title].filter((part) => part !== null).join(' ')} · {item.place}
        </p>
        {started ? (
          <p className="text-[13px] text-ink-muted">
            Begonnen: umverteilt wird am Vorgang selbst, so wie bisher.
          </p>
        ) : (
          <>
            <SelectField
              label="Person"
              required
              starred
              value={userId}
              options={[
                { value: '', label: 'Niemand' },
                ...board.people.map((person) => ({ value: person.userId, label: person.name })),
              ]}
              onChange={(value) => {
                setDraft({ ...draft, userId: value })
              }}
            />
            <QualificationNotes
              hints={candidates.data?.hints}
              chosen={[userId]}
              nameOf={(id) => board.people.find((person) => person.userId === id)?.name ?? ''}
            />
            {isAway ? (
              <p className="text-[12px] text-waiting">
                An diesem Tag ist die Person nicht verfügbar. Zugeteilt wird trotzdem.
              </p>
            ) : userId !== '' && beyond && otherWeek.isError ? (
              <p className="text-[12px] text-ink-muted">
                Ob die Person an diesem Tag verfügbar ist, ließ sich gerade nicht laden.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <div className="w-[170px] max-sm:w-full">
                <Field
                  label="Tag"
                  type="date"
                  required
                  starred
                  value={day}
                  onChange={(event) => {
                    setDraft({ ...draft, day: event.target.value })
                  }}
                />
              </div>
              {item.kind === 'work_order' ? (
                <>
                  <div className="w-[110px]">
                    <Field
                      label="Von"
                      type="time"
                      value={from}
                      onChange={(event) => {
                        setDraft({ ...draft, from: event.target.value })
                      }}
                    />
                  </div>
                  <div className="w-[110px]">
                    <Field
                      label="Bis"
                      type="time"
                      value={until}
                      onChange={(event) => {
                        setDraft({ ...draft, until: event.target.value })
                      }}
                    />
                  </div>
                </>
              ) : null}
            </div>
            {item.kind === 'work_order' ? (
              <p className="text-[12px] text-ink-muted">{planningWords.wholeDay}</p>
            ) : null}
          </>
        )}
        <Trouble>{problem}</Trouble>
        <DialogActions>
          <Button type="button" disabled={working} onClick={onClose}>
            Abbrechen
          </Button>
          {started ? null : (
            <Button type="submit" tone="primary" icon={Check} disabled={working}>
              {working ? 'Einen Moment' : 'Zuteilen'}
            </Button>
          )}
        </DialogActions>
      </form>
    </Dialog>
  )
}

/** "Nicht verfügbar eintragen": a person, from a day to a day, without a reason. */
function AwayDialog({
  board,
  onClose,
}: {
  readonly board: PlanningBoard
  readonly onClose: () => void
}) {
  const client = useSync()
  const queries = useQueryClient()
  const [userId, setUserId] = useState('')
  const [startsOn, setStartsOn] = useState(board.days[0] ?? today())
  const [endsOn, setEndsOn] = useState(board.days[0] ?? today())
  const [problem, setProblem] = useState<string | null>(null)
  const [working, setWorking] = useState(false)

  async function send() {
    const values = { userId, startsOn, endsOn }
    const [found] = Object.values(unavailabilityProblems(values))

    setProblem(found ?? null)

    if (found !== undefined) {
      return
    }

    setWorking(true)

    try {
      const result = await askAt(client, 'POST', '/planning/unavailable', userId, values)

      if (result.outcome === 'refused') {
        setProblem(refusalFor(result))

        return
      }

      await queries.invalidateQueries({ queryKey: planningKey })
      onClose()
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog title="Nicht verfügbar eintragen" width={520} onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <SelectField
          label="Person"
          required
          starred
          value={userId}
          options={[
            { value: '', label: 'Bitte wählen' },
            ...board.people.map((person) => ({ value: person.userId, label: person.name })),
          ]}
          onChange={setUserId}
        />
        <div className="flex flex-wrap gap-3">
          <div className="w-[170px] max-sm:w-full">
            <Field
              label="Von"
              type="date"
              required
              starred
              value={startsOn}
              onChange={(event) => {
                setStartsOn(event.target.value)
              }}
            />
          </div>
          <div className="w-[170px] max-sm:w-full">
            <Field
              label="Bis"
              type="date"
              required
              starred
              value={endsOn}
              onChange={(event) => {
                setEndsOn(event.target.value)
              }}
            />
          </div>
        </div>
        <NoteBox tone="neutral">{planningWords.unavailableHint}</NoteBox>
        <Trouble>{problem}</Trouble>
        <DialogActions>
          <Button type="button" disabled={working} onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" tone="primary" icon={Check} disabled={working}>
            {working ? 'Einen Moment' : 'Eintragen'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}

/** Taking an entry of "nicht verfügbar" back, as a whole. */
function AwayRemoveDialog({
  entryId,
  onClose,
}: {
  readonly entryId: string
  readonly onClose: () => void
}) {
  const client = useSync()
  const queries = useQueryClient()
  const [problem, setProblem] = useState<string | null>(null)
  const [working, setWorking] = useState(false)

  async function send() {
    setWorking(true)

    try {
      const result = await askAt(client, 'DELETE', `/planning/unavailable/${entryId}`, entryId)

      if (result.outcome === 'refused') {
        setProblem(refusalFor(result))

        return
      }

      await queries.invalidateQueries({ queryKey: planningKey })
      onClose()
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog title="Eintrag „nicht verfügbar“ entfernen" width={520} onClose={onClose}>
      <p className="text-[13px] text-ink-muted">
        Der ganze Eintrag geht, von seinem ersten bis zu seinem letzten Tag.
      </p>
      <Trouble>{problem}</Trouble>
      <DialogActions>
        <Button type="button" disabled={working} onClick={onClose}>
          Abbrechen
        </Button>
        <Button
          type="button"
          tone="primary"
          disabled={working}
          onClick={() => {
            void send()
          }}
        >
          {working ? 'Einen Moment' : 'Entfernen'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export function PlanningScreen() {
  const [week, setWeek] = useState(today())
  const [view, setView] = useState<'week' | 'day'>('week')
  const [areaId, setAreaId] = useState('')
  const [assigning, setAssigning] = useState<{
    readonly item: PlanningItem
    readonly dropped: { readonly userId: string; readonly day: string } | null
  } | null>(null)
  const [entering, setEntering] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const query = new URLSearchParams({ week, ...(areaId === '' ? {} : { areaId }) }).toString()
  const board = useQuery({
    queryKey: [...planningKey, week, areaId],
    queryFn: () => request<PlanningBoard>(`/planning?${query}`),
  })
  const fetched = board.data
  // The day shown in the view of a day: the chosen one, when it is a working day of the week.
  const shownDay = fetched?.days.includes(week) === true ? week : (fetched?.days[0] ?? week)
  const data =
    fetched === undefined || view === 'week'
      ? fetched
      : { ...fetched, days: fetched.days.filter((day) => day === shownDay) }
  const held =
    assigning === null || data === undefined ? undefined : itemOf(data, assigning.item.activityId)

  // As the board holds it by now, and as it was seen last once it has left the week.
  if (assigning !== null && held !== undefined && held !== assigning.item) {
    setAssigning({ ...assigning, item: held })
  }

  const dropped = (activityId: string, userId: string, day: string) => {
    const item = data === undefined ? undefined : itemOf(data, activityId)

    if (item !== undefined) {
      setAssigning({ item, dropped: { userId, day } })
    }
  }

  return (
    <Screen>
      <PageHead
        title={planningWords.title}
        sub={data?.own === true ? planningWords.ownSub : planningWords.sub}
        actions={
          data === undefined || data.own ? null : (
            <Button
              icon={Ban}
              onClick={() => {
                setEntering(true)
              }}
            >
              Nicht verfügbar eintragen
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-end gap-2.5">
        {data !== undefined && !data.own ? (
          <RegisterFilter
            label="Bereich"
            className="lg:w-[160px]"
            value={areaId === '' ? (data.areaId ?? '') : areaId}
            onChange={(value) => {
              setAreaId(value)
            }}
          >
            {data.areas.map((area) => (
              <option key={area.id} value={area.id}>
                {area.name}
              </option>
            ))}
          </RegisterFilter>
        ) : null}
        <span className="grow max-lg:hidden" />
        <div className="flex items-center gap-1.5">
          <IconButton
            tone="secondary"
            label={view === 'day' ? 'Tag davor' : 'Woche davor'}
            onClick={() => {
              setWeek(
                view === 'day' ? nextWorkingDay(shownDay, -1) : addDays(data?.days[0] ?? week, -7),
              )
            }}
          >
            <ChevronLeft size={16} aria-hidden />
          </IconButton>
          <span className="text-[14px] font-semibold">
            {data === undefined ? '' : weekLabel(data.days)}
          </span>
          <IconButton
            tone="secondary"
            label={view === 'day' ? 'Tag danach' : 'Woche danach'}
            onClick={() => {
              setWeek(
                view === 'day' ? nextWorkingDay(shownDay, 1) : addDays(data?.days[0] ?? week, 7),
              )
            }}
          >
            <ChevronRight size={16} aria-hidden />
          </IconButton>
          <Button
            size="small"
            onClick={() => {
              setWeek(today())
            }}
          >
            Heute
          </Button>
        </div>
        {data !== undefined && !data.own ? (
          <div role="group" aria-label="Ansicht" className="flex gap-1.5">
            <Chip
              pressed={view === 'week'}
              onPress={() => {
                setView('week')
              }}
            >
              Woche
            </Chip>
            <Chip
              pressed={view === 'day'}
              onPress={() => {
                setView('day')
              }}
            >
              Tag
            </Chip>
          </div>
        ) : null}
      </div>
      {data === undefined ? (
        <Panel>
          <Empty>
            {board.isError
              ? 'Die Einsatzplanung ließ sich nicht laden. Sie kommt vom Server, mit Verbindung.'
              : 'Wird geladen …'}
          </Empty>
        </Panel>
      ) : data.own ? (
        <div className="flex flex-col gap-2.5">
          <WeekGrid
            board={data}
            onOpen={() => undefined}
            onDrop={() => undefined}
            onAway={() => undefined}
          />
          <p className="text-[12px] text-ink-muted">{planningWords.ownNote}</p>
        </div>
      ) : (
        <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_230px]">
          <div className="flex min-w-0 flex-col gap-2.5">
            {data.people.length === 0 ? (
              <Panel>
                <Empty>In diesem Bereich führt niemand Vorgänge aus.</Empty>
              </Panel>
            ) : (
              <WeekGrid
                board={data}
                onOpen={(item) => {
                  setAssigning({ item, dropped: null })
                }}
                onDrop={dropped}
                onAway={setRemoving}
              />
            )}
            <p className="text-[12px] text-ink-muted">{planningWords.note}</p>
          </div>
          <Panel>
            <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-muted">
              {planningWords.unassigned}
            </h2>
            {data.unassigned.length === 0 ? (
              <p className="text-[13px] text-ink-muted">Alles in dieser Woche ist zugeteilt.</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {data.unassigned.map((item) => (
                  <ItemCard
                    key={item.activityId}
                    item={item}
                    marked={false}
                    onOpen={(each) => {
                      setAssigning({ item: each, dropped: null })
                    }}
                  />
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}
      {assigning !== null && data !== undefined ? (
        <AssignDialog
          board={data}
          item={assigning.item}
          dropped={assigning.dropped}
          onClose={() => {
            setAssigning(null)
          }}
        />
      ) : null}
      {entering && data !== undefined ? (
        <AwayDialog
          board={data}
          onClose={() => {
            setEntering(false)
          }}
        />
      ) : null}
      {removing !== null ? (
        <AwayRemoveDialog
          entryId={removing}
          onClose={() => {
            setRemoving(null)
          }}
        />
      ) : null}
    </Screen>
  )
}
