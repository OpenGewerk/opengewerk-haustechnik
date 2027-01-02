import {
  byNameIn,
  distinctRoomTitles,
  type KeyCopyEntry,
  keyCopiesProblem,
  keyLimits,
  keyLocksWords,
  type KeyPage,
  everyRoomHeld,
  keyProblem,
  labelBatchMost,
  type LabelFormat,
  labelPrintProblem,
  type HandedOut,
  type LockingSystem,
  lockingSystemProblem,
  roomTitle,
} from '@opengewerk/haustechnik-domain'
import {
  Button,
  ButtonLink,
  Cell,
  Column,
  Confirm,
  Dialog,
  DialogActions,
  Field,
  Panel,
  SelectField,
  Status,
  statusIcons,
  TablePanel,
} from '@opengewerk/platform-web'
import { date } from '@opengewerk/platform-web/format'
import {
  ChangesButton,
  Empty,
  NoteBox,
  PageHead,
  Screen,
  useTableExport,
} from '@opengewerk/platform-web/office'
import { useRight } from '@opengewerk/platform-web/session'
import {
  type EditResult,
  maybeText,
  refusalFor,
  RequestRefused,
  text,
  useRecords,
  useSync,
} from '@opengewerk/platform-web/sync'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { Check, Download, FileText, KeyRound, Pencil, Plus, Printer, Trash2 } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { changedFields } from '../../app/changed-fields.js'
import { fetchPdf, fileTrouble, savePdf } from '../../app/prints.js'
import { printKeyLabels } from '../../app/labels.js'
import { areaName, useAreas } from '../../session/areas.js'
import { useKnown } from '../known.js'
import { askAt, makeAt } from '../../sync/made-at.js'
import { AreaBadge } from '../area-badge.js'
import { IssueDialog, ReturnDialog } from '../key-issue-dialogs.js'
import {
  keyPlaces,
  keyQuery,
  lockingSystemKey,
  lockingSystemListQuery,
  lockingSystemQuery,
} from '../key-addresses.js'
import { labelFormats, printLabelWords } from '../labels.js'
import { KeyTabs } from '../key-tabs.js'

/**
 * The locking systems in the office (#655, 4.13 of the concept), as the
 * boards "Schließanlagen je Liegenschaft", "Schließanlage mit ihren
 * Schlüsseln", "Schlüssel anlegen" and "Ein Schlüssel mit seinen Exemplaren"
 * draw them: the systems, each of one property, its keys with what each locks, and the
 * copies of a key with a label each. Read and kept from the Objektleitung on
 * ("Schließanlagen und Schlüssel ansehen" and "pflegen"), in the own areas,
 * with a connection.
 */

export const keyWords = {
  sub: 'Schließanlagen je Liegenschaft, Schlüssel mit ihren Exemplaren.',
  loading: 'Wird geladen.',
  failed: 'Die Schließanlagen ließen sich nicht laden. Sie kommen vom Server, mit Verbindung.',
  noConnection: 'Ohne Verbindung. Die Schließanlagen kommen vom Server.',
  none: 'Noch keine Schließanlage. Legen Sie eine an einer Liegenschaft an.',
  listNote:
    'Eine Schließanlage gehört zu genau einer Liegenschaft und steht in ihrem Bereich. Ein Generalschlüssel ist ein Schlüssel, der viele Räume schließt.',
  noKey: 'Noch kein Schlüssel. Legen Sie den ersten an.',
  noCopy: 'Dieser Schlüssel hat kein Exemplar.',
  copiesNote:
    'Jedes Exemplar hat eine eigene Kennung und ein Etikett, damit Ausgabe und Rückgabe ein bestimmtes Stück meinen und es vor Ort per Scan gefunden wird.',
  copiesHint:
    'Jedes Exemplar bekommt eine eigene Kennung (etwa T-03/1) und ein Etikett, damit Ausgabe und Rückgabe ein bestimmtes Stück meinen und es vor Ort per Scan gefunden wird.',
  everyRoom: 'Alle Räume der Liegenschaft',
  noRoom: 'An dieser Liegenschaft ist noch kein Raum erfasst.',
  hiddenRooms: (n: number) =>
    n === 1
      ? 'Dazu schließt er 1 Raum in einem Bereich, den Sie nicht sehen. Er bleibt, wie er ist.'
      : `Dazu schließt er ${String(n)} Räume in Bereichen, die Sie nicht sehen. Sie bleiben, wie sie sind.`,
  systemRemoval:
    'Mit der Schließanlage werden ihre Schlüssel und deren Exemplare entfernt. Im Protokoll bleibt alles lesbar.',
  keyRemoval:
    'Mit dem Schlüssel werden seine Exemplare entfernt; ihre Etiketten öffnen nichts mehr. Im Protokoll bleibt alles lesbar.',
  copyRemoval:
    'Entfernt wird nur ein Exemplar, das versehentlich angelegt wurde. Seine Kennung wird nicht wieder vergeben.',
  labelsSub:
    'Ein Etikett für jedes Exemplar, das nicht verloren ist: das, das es hat, oder ein neues.',
  inCabinet: 'Im Schrank',
  issued: 'Ausgegeben',
  overdue: 'Überfällig',
  lost: 'Verloren',
  labelled: 'Etikett',
  unlabelled: 'ohne Etikett',
} as const

const refusedOnce = (count: number, error: Error) => !(error instanceof RequestRefused) && count < 2

function Loading({ failed, paused }: { readonly failed: boolean; readonly paused: boolean }) {
  return (
    <Panel>
      <Empty>{failed ? keyWords.failed : paused ? keyWords.noConnection : keyWords.loading}</Empty>
    </Panel>
  )
}

function Trouble({ children }: { readonly children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-[13px] font-semibold text-conflict">
      {children}
    </p>
  ) : null
}

/** Asks a route, says a refusal in the dialog, reads the systems again and closes on success. */
function useAsking(onDone: (made: string) => void) {
  const queries = useQueryClient()
  const [working, setWorking] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)

  async function ask(question: () => Promise<EditResult>) {
    setWorking(true)
    setTrouble(null)

    try {
      const result = await question()

      if (result.outcome === 'refused') {
        setTrouble(refusalFor(result))

        return
      }

      await queries.invalidateQueries({ queryKey: lockingSystemKey })
      onDone(result.id)
    } finally {
      setWorking(false)
    }
  }

  return { working, trouble, ask }
}

function Actions({
  working,
  onClose,
  label,
}: {
  readonly working: boolean
  readonly onClose: () => void
  readonly label: string
}) {
  return (
    <DialogActions>
      <Button type="button" disabled={working} onClick={onClose}>
        Abbrechen
      </Button>
      <Button type="submit" tone="primary" icon={Check} disabled={working}>
        {working ? 'Einen Moment' : label}
      </Button>
    </DialogActions>
  )
}

/** "Schließanlage anlegen" and changing one: the property only when it is made. */
function SystemDialog({
  system,
  onClose,
}: {
  readonly system?: HandedOut<LockingSystem>
  readonly onClose: () => void
}) {
  // As the dialog opened: what differs from it was changed here (#767).
  const [opened] = useState({ name: system?.name, description: system?.description })
  const { known, doubt } = useKnown()
  const client = useSync()
  const navigate = useNavigate()
  const properties = useRecords('properties')
  const [propertyId, setPropertyId] = useState('')
  const [name, setName] = useState(system?.name ?? '')
  const [description, setDescription] = useState(system?.description ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const { working, trouble, ask } = useAsking((made) => {
    onClose()

    if (system === undefined) {
      void navigate({ to: keyPlaces.system(made) })
    }
  })
  const choices = useMemo(
    () =>
      properties
        .map((each) => ({ value: String(each['id']), label: text(each, 'name') }))
        .sort((left, right) => byNameIn(left.label, right.label)),
    [properties],
  )

  function send() {
    const values = { name: name.trim(), description: description.trim() || null }
    const found =
      system === undefined && propertyId === ''
        ? 'An welcher Liegenschaft ist die Schließanlage?'
        : lockingSystemProblem(values)

    setProblem(found)

    if (found !== null) {
      return
    }

    const changes = changedFields(values, known(opened))

    // Nothing changed is nothing to ask the server for.
    if (system !== undefined && Object.keys(changes).length === 0) {
      onClose()

      return
    }

    void ask(async () => {
      if (system === undefined) {
        return makeAt(client, '/locking-systems', { propertyId, ...values })
      }

      const answer = await askAt(
        client,
        'PATCH',
        `/locking-systems/${encodeURIComponent(system.id)}`,
        system.id,
        changes,
      )

      doubt(answer, opened, values, changes)

      return answer
    })
  }

  return (
    <Dialog
      title={system === undefined ? 'Schließanlage anlegen' : `${system.name} ändern`}
      width={520}
      onClose={onClose}
    >
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        {system === undefined ? (
          <SelectField
            label="Liegenschaft"
            required
            value={propertyId}
            options={[{ value: '', label: 'Bitte wählen' }, ...choices]}
            onChange={setPropertyId}
          />
        ) : null}
        <Field
          label="Name"
          required
          starred
          value={name}
          maxLength={keyLimits.lockingSystemName}
          placeholder="Schließanlage Schulzentrum"
          onChange={(event) => {
            setName(event.target.value)
          }}
        />
        <Field
          label="Hersteller und Sicherungskarte"
          value={description}
          maxLength={keyLimits.lockingSystemDescription}
          placeholder="BKS Janus, Sicherungskarte 41-8820"
          onChange={(event) => {
            setDescription(event.target.value)
          }}
        />
        <Trouble>{problem ?? trouble}</Trouble>
        <Actions
          working={working}
          onClose={onClose}
          label={system === undefined ? 'Anlegen' : 'Speichern'}
        />
      </form>
    </Dialog>
  )
}

/**
 * "Schlüssel anlegen" and changing one: its number, what it is called and
 * the rooms of the property it locks, or every room; a new key with its
 * first copies.
 */
function KeyDialog({
  systemId,
  propertyId,
  page,
  everyRoomOpen,
  onClose,
}: {
  readonly systemId: string
  readonly propertyId: string
  readonly page?: KeyPage
  /** Whether the person sees every room of the property; else "every room" stays as it is (#707). */
  readonly everyRoomOpen: boolean
  readonly onClose: () => void
}) {
  const client = useSync()
  const rooms = useRecords('rooms')
  const [number, setNumber] = useState(page?.key.number ?? '')
  const [name, setName] = useState(page?.key.name ?? '')
  // The number and name as the dialog opened: what goes out is compared with
  // these, not with a page read again meanwhile.
  const [opened] = useState(() => ({ number: page?.key.number, name: page?.key.name }))
  const { known, doubt } = useKnown()
  const [copies, setCopies] = useState('1')
  const [everyRoom, setEveryRoom] = useState(page?.key.locksEveryRoom ?? false)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(page?.rooms.map((room) => room.id) ?? []),
  )
  // Whether the rooms were touched: a change of number or name alone leaves
  // them as the server holds them.
  const [touched, setTouched] = useState(page === undefined)
  const [problem, setProblem] = useState<string | null>(null)
  const { working, trouble, ask } = useAsking(onClose)
  // The rooms of the property on the device, and those the key locks as
  // the server read them, which the device may not hold (yet).
  const buildings = useRecords('buildings')
  const floors = useRecords('floors')
  const offered = useMemo(() => {
    const byId = new Map<string, { title: string; building: string | null; floor: string | null }>(
      page?.rooms.map((room) => [room.id, { title: room.name, building: null, floor: null }]) ?? [],
    )
    const buildingName = new Map(buildings.map((each) => [String(each['id']), text(each, 'name')]))
    const floorName = new Map(floors.map((each) => [String(each['id']), text(each, 'name')]))

    for (const room of rooms) {
      if (text(room, 'propertyId') === propertyId) {
        byId.set(String(room['id']), {
          title: roomTitle({ number: maybeText(room, 'number'), name: maybeText(room, 'name') }),
          building: buildingName.get(text(room, 'buildingId')) ?? null,
          floor: floorName.get(text(room, 'floorId')) ?? null,
        })
      }
    }

    // Two rooms of one name say their building, and their floor where needed.
    const titles = distinctRoomTitles([...byId.entries()].map(([id, room]) => ({ id, ...room })))

    return [...titles.entries()]
      .map(([id, title]) => ({ id, name: title }))
      .sort((left, right) => byNameIn(left.name, right.name))
  }, [rooms, buildings, floors, propertyId, page])

  function send() {
    const wanted = Number(copies.trim())
    const values = {
      number: number.trim(),
      name: name.trim(),
      locksEveryRoom: everyRoom,
      roomIds: everyRoom
        ? []
        : offered.filter((room) => chosen.has(room.id)).map((room) => room.id),
    }
    // Nothing of the rooms goes out that was not touched.
    const { roomIds, ...rest } = values
    const found =
      keyProblem(values) ??
      (page === undefined ? keyCopiesProblem(/^\d+$/.test(copies.trim()) ? wanted : NaN, 0) : null)

    setProblem(found)

    if (found !== null) {
      return
    }

    const named = { number: rest.number, name: rest.name }
    // Only what this dialog changed: a number put right, a name, and
    // the rooms where they were touched, so that what somebody else
    // changed meanwhile stays as it is.
    const changes = {
      ...changedFields(named, known(opened)),
      ...(touched ? { locksEveryRoom: rest.locksEveryRoom, roomIds } : {}),
    }

    // Nothing changed is nothing to ask the server for.
    if (page !== undefined && Object.keys(changes).length === 0) {
      onClose()

      return
    }

    void ask(async () => {
      if (page === undefined) {
        return makeAt(client, `/locking-systems/${encodeURIComponent(systemId)}/keys`, {
          ...values,
          copies: wanted,
        })
      }

      const answer = await askAt(
        client,
        'PATCH',
        `/keys/${encodeURIComponent(page.key.id)}`,
        page.key.id,
        changes,
      )

      doubt(answer, opened, named, changes)

      return answer
    })
  }

  return (
    <Dialog
      title={page === undefined ? 'Schlüssel anlegen' : `${page.key.number} ändern`}
      width={640}
      onClose={onClose}
    >
      <form
        noValidate
        className="flex flex-col gap-3.5"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <div
          className={`grid gap-3 ${page === undefined ? 'sm:grid-cols-[120px_minmax(0,1fr)_140px]' : 'sm:grid-cols-[120px_minmax(0,1fr)]'}`}
        >
          <Field
            label="Nummer"
            required
            starred
            value={number}
            maxLength={keyLimits.keyNumber}
            placeholder="T-03"
            onChange={(event) => {
              setNumber(event.target.value)
            }}
          />
          <Field
            label="Bezeichnung"
            required
            starred
            value={name}
            maxLength={keyLimits.keyName}
            placeholder="Technikräume"
            onChange={(event) => {
              setName(event.target.value)
            }}
          />
          {page === undefined ? (
            <Field
              label="Exemplare"
              required
              starred
              inputMode="numeric"
              value={copies}
              onChange={(event) => {
                setCopies(event.target.value)
              }}
            />
          ) : null}
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[13px] font-medium">Schließt</legend>
          <label className="inline-flex min-h-6 items-start gap-2 text-[13px] leading-[1.35] max-lg:min-h-tap">
            <input
              type="checkbox"
              className="mt-[1px] size-[15px] shrink-0 accent-copper-solid max-lg:size-5"
              checked={everyRoom}
              disabled={!everyRoomOpen}
              onChange={(event) => {
                setTouched(true)
                setEveryRoom(event.target.checked)
              }}
            />
            <span>{keyWords.everyRoom}</span>
          </label>
          {everyRoomOpen ? null : <p className="text-[12px] text-ink-faint">{everyRoomHeld}</p>}
          {everyRoom ? null : offered.length === 0 ? (
            <p className="text-[12px] text-ink-faint">{keyWords.noRoom}</p>
          ) : (
            <div className="grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
              {offered.map((room) => (
                <label
                  key={room.id}
                  className="inline-flex min-h-6 items-start gap-2 text-[13px] leading-[1.35] max-lg:min-h-tap"
                >
                  <input
                    type="checkbox"
                    className="mt-[1px] size-[15px] shrink-0 accent-copper-solid max-lg:size-5"
                    checked={chosen.has(room.id)}
                    onChange={(event) => {
                      const on = event.target.checked

                      setTouched(true)
                      setChosen((held) => {
                        const next = new Set(held)

                        if (on) {
                          next.add(room.id)
                        } else {
                          next.delete(room.id)
                        }

                        return next
                      })
                    }}
                  />
                  <span>{room.name}</span>
                </label>
              ))}
            </div>
          )}
          {page !== undefined && page.hiddenRooms > 0 && !everyRoom ? (
            <p className="text-[12px] text-ink-faint">{keyWords.hiddenRooms(page.hiddenRooms)}</p>
          ) : null}
        </fieldset>
        {page === undefined ? (
          <p className="text-[12px] leading-[1.45] text-ink-muted">{keyWords.copiesHint}</p>
        ) : null}
        <Trouble>{problem ?? trouble}</Trouble>
        <Actions
          working={working}
          onClose={onClose}
          label={page === undefined ? 'Anlegen' : 'Speichern'}
        />
      </form>
    </Dialog>
  )
}

/** "Exemplare anlegen": further copies, numbered after the highest the key had. */
function CopiesDialog({
  keyId,
  onClose,
}: {
  readonly keyId: string
  readonly onClose: () => void
}) {
  const client = useSync()
  const [count, setCount] = useState('1')
  const [problem, setProblem] = useState<string | null>(null)
  const { working, trouble, ask } = useAsking(onClose)

  function send() {
    const wanted = /^\d+$/.test(count.trim()) ? Number(count.trim()) : NaN
    const found = keyCopiesProblem(wanted, 0)

    setProblem(found)

    if (found === null) {
      void ask(() =>
        askAt(client, 'POST', `/keys/${encodeURIComponent(keyId)}/copies`, keyId, {
          count: wanted,
        }),
      )
    }
  }

  return (
    <Dialog title="Exemplare anlegen" width={520} onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <Field
          label="Wie viele"
          required
          inputMode="numeric"
          value={count}
          onChange={(event) => {
            setCount(event.target.value)
          }}
        />
        <Trouble>{problem ?? trouble}</Trouble>
        <Actions working={working} onClose={onClose} label="Anlegen" />
      </form>
    </Dialog>
  )
}

/** "Etiketten drucken" at a key: the copies that are not lost, as a PDF. */
function KeyLabelsDialog({
  page,
  onClose,
}: {
  readonly page: KeyPage
  readonly onClose: () => void
}) {
  const queries = useQueryClient()
  const count = page.copies.filter((copy) => copy.lostAt === null).length
  const [format, setFormat] = useState<LabelFormat>('sheet')
  const [start, setStart] = useState('1')
  const [working, setWorking] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [href, setHref] = useState<string | null>(null)
  // Counts up with every change of the options: a print asked for before
  // one does not offer its PDF for the options shown now.
  const round = useRef(0)
  const begin = /^\d{1,3}$/.test(start.trim()) ? Number(start.trim()) : Number.NaN
  const problem =
    count === 0
      ? 'Dieser Schlüssel hat kein Exemplar, das ein Etikett bekommen kann.'
      : labelPrintProblem(format, count, format === 'sheet' ? begin : 1, labelBatchMost)

  useEffect(
    () => () => {
      if (href !== null) {
        URL.revokeObjectURL(href)
      }
    },
    [href],
  )

  async function print() {
    setWorking(true)
    setTrouble(null)

    const mine = round.current

    try {
      const made = URL.createObjectURL(await printKeyLabels(page.key.id, format, begin))

      if (mine === round.current) {
        setHref(made)
      } else {
        URL.revokeObjectURL(made)
      }

      await queries.invalidateQueries({ queryKey: lockingSystemKey })
    } catch (error) {
      // A print asked for before the options changed says nothing about these.
      if (mine === round.current) {
        setTrouble(fileTrouble(error, 'Der Druck ist nicht gelungen.'))
      }
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog title="Etiketten drucken" width={520} onClose={onClose} sub={keyWords.labelsSub}>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()

          if (problem === null) {
            void print()
          }
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
          <SelectField
            label="Format"
            options={labelFormats}
            value={format}
            onChange={(value) => {
              round.current += 1
              setFormat(value as LabelFormat)
              setHref(null)
            }}
          />
          {format === 'sheet' ? (
            <Field
              label="Beginnen bei"
              inputMode="numeric"
              value={start}
              onChange={(event) => {
                round.current += 1
                setStart(event.target.value)
                setHref(null)
              }}
            />
          ) : null}
        </div>
        {format === 'sheet' ? (
          <p className="text-[12px] leading-[1.45] text-ink-muted">{printLabelWords.startNote}</p>
        ) : null}
        <Trouble>{problem ?? trouble}</Trouble>
        {href === null ? null : <NoteBox>{printLabelWords.ready}</NoteBox>}
        <DialogActions>
          <Button type="button" disabled={working} onClick={onClose}>
            {href === null ? 'Abbrechen' : 'Schließen'}
          </Button>
          {href === null ? (
            <Button
              type="submit"
              tone="primary"
              icon={Printer}
              disabled={working || problem !== null}
            >
              {working ? 'Einen Moment' : 'PDF erzeugen'}
            </Button>
          ) : (
            <ButtonLink
              tone="primary"
              icon={Download}
              href={href}
              download={`Etiketten ${page.key.number}.pdf`}
            >
              PDF herunterladen
            </ButtonLink>
          )}
        </DialogActions>
      </form>
    </Dialog>
  )
}

/** "3 Schlüssel", "1 Exemplar". */
function counted(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`
}

/**
 * "Schlüssel", the board "Schließanlagen je Liegenschaft": every locking system in the
 * own areas with its property and what it holds. Whoever keeps the keys
 * makes one.
 */
export function LockingSystemListScreen() {
  const keeps = useRight('key.write')
  const [making, setMaking] = useState(false)
  const systems = useQuery({ ...lockingSystemListQuery, retry: refusedOnce })
  const all = systems.data ?? []

  return (
    <Screen>
      <PageHead
        title="Schlüssel"
        sub={keyWords.sub}
        actions={
          keeps ? (
            <Button
              tone="primary"
              icon={Plus}
              onClick={() => {
                setMaking(true)
              }}
            >
              Schließanlage anlegen
            </Button>
          ) : null
        }
      />
      <KeyTabs current="systems" />
      {systems.data === undefined ? (
        <Loading failed={systems.isError} paused={systems.fetchStatus === 'paused'} />
      ) : all.length === 0 ? (
        <Panel>
          <Empty>{keyWords.none}</Empty>
        </Panel>
      ) : (
        <TablePanel
          caption="Schließanlagen mit Liegenschaft, Schlüsseln und Exemplaren"
          note={keyWords.listNote}
          cards={all.map((system) => ({
            key: system.id,
            title: <Link to={keyPlaces.system(system.id)}>{system.name}</Link>,
            sub: [system.property, counted(system.keys, 'Schlüssel', 'Schlüssel')].join(' · '),
            right: counted(system.copies, 'Exemplar', 'Exemplare'),
          }))}
        >
          <thead>
            <tr>
              <Column className="min-w-[220px]">Schließanlage</Column>
              <Column className="w-[260px] min-w-[180px]">Liegenschaft</Column>
              <Column className="w-[90px]" align="right">
                Schlüssel
              </Column>
              <Column className="w-[100px]" align="right">
                Exemplare
              </Column>
            </tr>
          </thead>
          <tbody>
            {all.map((system) => (
              <tr key={system.id}>
                <Cell>
                  <div className="leading-[1.32]">
                    <Link to={keyPlaces.system(system.id)} className="font-medium">
                      {system.name}
                    </Link>
                    {system.description === null ? null : (
                      <div className="text-[12px] text-ink-faint">{system.description}</div>
                    )}
                  </div>
                </Cell>
                <Cell>{system.property}</Cell>
                <Cell align="right">{system.keys}</Cell>
                <Cell align="right">{system.copies}</Cell>
              </tr>
            ))}
          </tbody>
        </TablePanel>
      )}
      {making ? (
        <SystemDialog
          onClose={() => {
            setMaking(false)
          }}
        />
      ) : null}
    </Screen>
  )
}

/**
 * A locking system, the board "Schließanlage mit ihren Schlüsseln": its keys with what
 * they lock and how many copies each has. The plan as a matrix is the table
 * to hand out.
 */
export function LockingSystemScreen() {
  const { systemId } = useParams({ strict: false }) as { systemId: string }
  const keeps = useRight('key.write')
  const areas = useAreas()
  const client = useSync()
  const queries = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [making, setMaking] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  const page = useQuery({ ...lockingSystemQuery(systemId), retry: refusedOnce })
  const table = useTableExport(`/locking-systems/${encodeURIComponent(systemId)}/table`)
  const crumbs = [{ to: keyPlaces.list, label: 'Schlüssel' }]

  if (page.data === undefined) {
    return (
      <Screen>
        <PageHead title="Schließanlage" crumbs={crumbs} />
        <Loading failed={page.isError} paused={page.fetchStatus === 'paused'} />
      </Screen>
    )
  }

  const { system, property, keys } = page.data
  const area = areas.length > 1 ? areaName(areas, system.areaId) : null

  async function remove() {
    setTrouble(null)

    const result = await askAt(
      client,
      'DELETE',
      `/locking-systems/${encodeURIComponent(system.id)}`,
      system.id,
    )

    setRemoving(false)

    if (result.outcome === 'refused') {
      setTrouble(refusalFor(result))

      return
    }

    await queries.invalidateQueries({ queryKey: lockingSystemKey })
    void navigate({ to: keyPlaces.list })
  }

  return (
    <Screen>
      <PageHead
        title={system.name}
        crumbs={crumbs}
        phoneBack={crumbs[0]}
        badges={area === null ? null : <AreaBadge name={area} />}
        sub={[property, system.description].filter(Boolean).join(' · ')}
        actions={
          <>
            <ChangesButton table="locking_systems" id={system.id} />
            {table.button}
            {keeps ? (
              <>
                <Button
                  icon={Trash2}
                  tone="danger"
                  onClick={() => {
                    setRemoving(true)
                  }}
                >
                  Entfernen
                </Button>
                <Button
                  icon={Pencil}
                  onClick={() => {
                    setEditing(true)
                  }}
                >
                  Bearbeiten
                </Button>
                <Button
                  tone="primary"
                  icon={Plus}
                  onClick={() => {
                    setMaking(true)
                  }}
                >
                  Schlüssel anlegen
                </Button>
              </>
            ) : null}
          </>
        }
      />
      {table.trouble}
      {trouble === null ? null : <NoteBox tone="conflict">{trouble}</NoteBox>}
      {keys.length === 0 ? (
        <Panel>
          <Empty>{keyWords.noKey}</Empty>
        </Panel>
      ) : (
        <TablePanel
          title="Schlüssel"
          caption="Schlüssel mit dem, was sie schließen, und ihren Exemplaren"
          grow={false}
          cards={keys.map((key) => ({
            key: key.id,
            title: <Link to={keyPlaces.key(key.id)}>{`${key.number} ${key.name}`}</Link>,
            sub: keyLocksWords(key),
            right: counted(key.copies, 'Exemplar', 'Exemplare'),
          }))}
        >
          <thead>
            <tr>
              <Column className="w-[90px]">Nr.</Column>
              <Column className="w-[230px] min-w-[160px]">Bezeichnung</Column>
              <Column className="min-w-[200px]">Schließt</Column>
              <Column className="w-[110px]" align="right">
                Exemplare
              </Column>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.id}>
                <Cell>
                  <Link to={keyPlaces.key(key.id)} className="font-semibold">
                    {key.number}
                  </Link>
                </Cell>
                <Cell>{key.name}</Cell>
                <Cell>
                  <span className="text-ink-muted">{keyLocksWords(key)}</span>
                </Cell>
                <Cell align="right">{key.copies}</Cell>
              </tr>
            ))}
          </tbody>
        </TablePanel>
      )}
      {editing ? (
        <SystemDialog
          key={system.id}
          system={system}
          onClose={() => {
            setEditing(false)
          }}
        />
      ) : null}
      {making ? (
        <KeyDialog
          systemId={system.id}
          propertyId={system.propertyId}
          everyRoomOpen={page.data.everyRoomOpen}
          onClose={() => {
            setMaking(false)
          }}
        />
      ) : null}
      <Confirm
        open={removing}
        title={`${system.name} entfernen?`}
        confirm="Entfernen"
        tone="danger"
        onConfirm={() => {
          void remove()
        }}
        onCancel={() => {
          setRemoving(false)
        }}
      >
        {keyWords.systemRemoval}
      </Confirm>
    </Screen>
  )
}

/** The state of a copy as the board shows it: in the cabinet, or lost. */
function CopyState({ copy }: { readonly copy: KeyCopyEntry }) {
  // Out with somebody (#656), and overdue once its day has passed.
  if (copy.lostAt === null && copy.issue !== null) {
    return copy.issue.overdue ? (
      <Status tone="conflict">{keyWords.overdue}</Status>
    ) : (
      <Status tone="neutral" icon={KeyRound}>
        {keyWords.issued}
      </Status>
    )
  }

  return copy.lostAt === null ? (
    <Status tone="done">{keyWords.inCabinet}</Status>
  ) : (
    <Status tone="conflict" icon={statusIcons.ban}>
      {keyWords.lost}
    </Status>
  )
}

/** "verloren gemeldet am 12.05.2026: in der Turnhalle verloren", or whether it has a label. */
function copyWords(copy: KeyCopyEntry): string {
  const out = copy.issue

  if (copy.lostAt === null && out !== null) {
    return [
      out.recipient,
      `seit ${date(out.since)}`,
      out.dueOn === null ? null : `zurück bis ${date(out.dueOn)}`,
    ]
      .filter(Boolean)
      .join(', ')
  }

  return copy.lostAt === null
    ? copy.labelId !== null
      ? keyWords.labelled
      : keyWords.unlabelled
    : `verloren gemeldet am ${date(copy.lostAt)}: ${copy.lostReason ?? ''}`
}

/**
 * A key, the board "Ein Schlüssel mit seinen Exemplaren": what it locks and its copies,
 * each with its state and label. Whoever keeps the keys prints the labels,
 * makes further copies and removes one made in error.
 */
export function KeyScreen() {
  const { keyId } = useParams({ strict: false }) as { keyId: string }
  const keeps = useRight('key.write')
  const client = useSync()
  const queries = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [adding, setAdding] = useState(false)
  const [dropping, setDropping] = useState<KeyCopyEntry | null>(null)
  // Handing a copy out and taking it back (#656).
  const issues = useRight('key.issue')
  const [issuing, setIssuing] = useState<KeyCopyEntry | null>(null)
  const [returning, setReturning] = useState<KeyCopyEntry | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const page = useQuery({ ...keyQuery(keyId), retry: refusedOnce })
  const list = { to: keyPlaces.list, label: 'Schlüssel' }

  if (page.data === undefined) {
    return (
      <Screen>
        <PageHead title="Schlüssel" crumbs={[list]} />
        <Loading failed={page.isError} paused={page.fetchStatus === 'paused'} />
      </Screen>
    )
  }

  const data = page.data
  const { key } = data

  /** What a copy offers whoever keeps the keys, in the table and on the telephone alike. */
  function copyActions(copy: KeyCopyEntry): ReactNode {
    const receiptId = copy.receiptId
    // The receipt of the handing out, open or the last that ended (#656).
    const receipt =
      receiptId === null ? null : (
        <Button
          size="small"
          icon={FileText}
          onClick={() => {
            fetchPdf(`/key-issues/${encodeURIComponent(receiptId)}/pdf`)
              .then((file) => {
                savePdf(file, `Schlüsselquittung ${copy.name}`)
              })
              .catch((error: unknown) => {
                setTrouble(fileTrouble(error, 'Ohne Verbindung zum Server gibt es kein PDF.'))
              })
          }}
        >
          Quittung
        </Button>
      )

    if (copy.lostAt !== null) {
      return receipt === null ? null : <div className="flex justify-end gap-1.5">{receipt}</div>
    }

    const labelId = copy.labelId
    // A label lost while its copy is out is blocked all the same.
    const blockLabel =
      !keeps || labelId === null ? null : (
        <Button
          size="small"
          onClick={() => {
            void asked(
              'POST',
              `/keys/${encodeURIComponent(key.id)}/labels/${encodeURIComponent(labelId)}/block`,
              labelId,
            )
          }}
        >
          Etikett sperren
        </Button>
      )

    if (copy.issue !== null) {
      return (
        <div className="flex justify-end gap-1.5">
          {receipt}
          {blockLabel}
          {issues ? (
            <Button
              size="small"
              onClick={() => {
                setReturning(copy)
              }}
            >
              Zurücknehmen
            </Button>
          ) : null}
        </div>
      )
    }

    if (!keeps && !issues) {
      return receipt === null ? null : <div className="flex justify-end gap-1.5">{receipt}</div>
    }

    return (
      <div className="flex justify-end gap-1.5">
        {issues ? (
          <Button
            size="small"
            onClick={() => {
              setIssuing(copy)
            }}
          >
            Ausgeben
          </Button>
        ) : null}
        {receipt}
        {!keeps ? null : (
          <>
            {blockLabel}
            <Button
              size="small"
              tone="danger"
              disabled={receiptId !== null}
              onClick={() => {
                setDropping(copy)
              }}
            >
              Entfernen
            </Button>
          </>
        )}
      </div>
    )
  }
  const crumbs = [list, { to: keyPlaces.system(data.system.id), label: data.system.name }]

  async function asked(method: 'DELETE' | 'POST', path: string, id: string, after?: () => void) {
    setTrouble(null)

    const result = await askAt(client, method, path, id)

    if (result.outcome === 'refused') {
      setTrouble(refusalFor(result))

      return
    }

    await queries.invalidateQueries({ queryKey: lockingSystemKey })
    after?.()
  }

  return (
    <Screen>
      <PageHead
        title={`${key.number} ${key.name}`}
        crumbs={crumbs}
        phoneBack={crumbs[1]}
        sub={`Schließt ${keyLocksWords({ ...data, locksEveryRoom: key.locksEveryRoom })}`}
        actions={
          <>
            <ChangesButton table="keys" id={key.id} />
            {keeps ? (
              <>
                <Button
                  icon={Trash2}
                  tone="danger"
                  onClick={() => {
                    setRemoving(true)
                  }}
                >
                  Entfernen
                </Button>
                <Button
                  icon={Printer}
                  onClick={() => {
                    setPrinting(true)
                  }}
                >
                  Etiketten drucken
                </Button>
                <Button
                  icon={Pencil}
                  onClick={() => {
                    setEditing(true)
                  }}
                >
                  Bearbeiten
                </Button>
              </>
            ) : null}
          </>
        }
      />
      {trouble === null ? null : <NoteBox tone="conflict">{trouble}</NoteBox>}
      <TablePanel
        title="Exemplare"
        caption="Exemplare des Schlüssels mit ihrem Zustand"
        grow={false}
        note={keyWords.copiesNote}
        action={
          keeps ? (
            <Button
              size="small"
              icon={Plus}
              onClick={() => {
                setAdding(true)
              }}
            >
              Exemplare anlegen
            </Button>
          ) : undefined
        }
        cardsEmpty={keyWords.noCopy}
        cards={data.copies.map((copy) => ({
          key: copy.id,
          title: copy.name,
          sub: copyWords(copy),
          right: <CopyState copy={copy} />,
          actions: copyActions(copy),
        }))}
      >
        <thead>
          <tr>
            <Column className="w-[110px]">Exemplar</Column>
            <Column className="w-[140px]">Zustand</Column>
            <Column className="min-w-[200px]">
              <span className="sr-only">Etikett oder Verlust</span>
            </Column>
            <Column className="w-[140px]" align="right">
              <span className="sr-only">Ändern</span>
            </Column>
          </tr>
        </thead>
        <tbody>
          {data.copies.length === 0 ? (
            <tr>
              <Cell colSpan={4}>
                <span className="text-ink-faint">{keyWords.noCopy}</span>
              </Cell>
            </tr>
          ) : (
            data.copies.map((copy) => (
              <tr key={copy.id}>
                <Cell>
                  <span className="font-semibold">{copy.name}</span>
                </Cell>
                <Cell>
                  <CopyState copy={copy} />
                </Cell>
                <Cell>
                  <span className="text-ink-muted">{copyWords(copy)}</span>
                </Cell>
                <Cell align="right">{copyActions(copy)}</Cell>
              </tr>
            ))
          )}
        </tbody>
      </TablePanel>
      {editing ? (
        <KeyDialog
          systemId={data.system.id}
          propertyId={key.propertyId}
          page={data}
          everyRoomOpen={data.everyRoomOpen}
          onClose={() => {
            setEditing(false)
          }}
        />
      ) : null}
      {adding ? (
        <CopiesDialog
          keyId={key.id}
          onClose={() => {
            setAdding(false)
          }}
        />
      ) : null}
      {issuing === null ? null : (
        <IssueDialog
          page={data}
          copy={issuing}
          onClose={() => {
            setIssuing(null)
          }}
        />
      )}
      {returning === null ? null : (
        <ReturnDialog
          page={data}
          copy={returning}
          onClose={() => {
            setReturning(null)
          }}
        />
      )}
      {printing ? (
        <KeyLabelsDialog
          page={data}
          onClose={() => {
            setPrinting(false)
          }}
        />
      ) : null}
      <Confirm
        open={removing}
        title={`${key.number} entfernen?`}
        confirm="Entfernen"
        tone="danger"
        onConfirm={() => {
          setRemoving(false)
          void asked('DELETE', `/keys/${encodeURIComponent(key.id)}`, key.id, () => {
            void navigate({ to: keyPlaces.system(data.system.id) })
          })
        }}
        onCancel={() => {
          setRemoving(false)
        }}
      >
        {keyWords.keyRemoval}
      </Confirm>
      <Confirm
        open={dropping !== null}
        title={`${dropping?.name ?? ''} entfernen?`}
        confirm="Entfernen"
        tone="danger"
        onConfirm={() => {
          const copy = dropping

          setDropping(null)

          if (copy !== null) {
            void asked(
              'DELETE',
              `/keys/${encodeURIComponent(key.id)}/copies/${encodeURIComponent(copy.id)}`,
              copy.id,
            )
          }
        }}
        onCancel={() => {
          setDropping(null)
        }}
      >
        {keyWords.copyRemoval}
      </Confirm>
    </Screen>
  )
}
