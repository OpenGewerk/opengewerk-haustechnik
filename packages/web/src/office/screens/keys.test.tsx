import type { RoleKey } from '@opengewerk/haustechnik-domain'
import { TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager, QueryClient } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  answersGetLost,
  changedElsewhere,
  mountOffice,
  type NamedArea,
  rowsOf,
  signedInOffice,
  untilTheRightsAreKnown,
  type Written,
} from '../test-office.js'
import { keyOverviewTableAddress } from './key-overview.js'

/**
 * "Schlüssel" (#655, 4.13 of the concept, the boards "Schließanlagen je
 * Liegenschaft", "Schließanlage mit ihren Schlüsseln", "Schlüssel anlegen"
 * and "Ein Schlüssel mit seinen Exemplaren"): the locking systems of the own
 * areas, a system with its keys, a key with its copies. Read and kept from
 * the Objektleitung on.
 */

const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

const kept = {
  tenantId: 't-1',
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  deletedAt: null,
}

const firm = {
  id: 'f-1',
  name: 'Elektro Beispiel GmbH',
  street: null,
  postalCode: null,
  city: null,
  phone: null,
  email: null,
  services: [],
  note: null,
}

/** Signs in a pad with a finger, three points of one stroke. */
function draw(name: string) {
  const field = screen.getByRole('img', { name })

  Object.assign(field, {
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 500,
      height: 200,
      right: 500,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
    setPointerCapture: () => undefined,
  })
  fireEvent.pointerDown(field, { pointerId: 1, clientX: 50, clientY: 150 })
  fireEvent.pointerMove(field, { pointerId: 1, clientX: 120, clientY: 60 })
  fireEvent.pointerMove(field, { pointerId: 1, clientX: 200, clientY: 140 })
  fireEvent.pointerUp(field, { pointerId: 1, clientX: 200, clientY: 140 })
}

const school = {
  id: 'p-school',
  areaId: nord.id,
  name: 'Schulzentrum Am Lindenhain',
  street: 'Am Lindenhain 7',
  postalCode: '00003',
  city: 'Musterhausen',
  federalState: 'DE-BW',
  note: null,
}

const inSchool = { propertyId: school.id, areaId: nord.id, buildingId: 'b-house', floorId: 'f-1' }
const boilerRoom = { id: 'r-boiler', ...inSchool, number: 'E.14', name: 'Heizraum', use: null }
const caretaker = { id: 'r-care', ...inSchool, number: 'E.10', name: 'Hausmeister', use: null }

const system = {
  ...kept,
  id: 'ls-1',
  propertyId: school.id,
  areaId: nord.id,
  name: 'Schließanlage Schulzentrum',
  description: 'BKS Janus, Sicherungskarte 41-8820',
}

const technical = {
  ...kept,
  id: 'k-t03',
  lockingSystemId: system.id,
  propertyId: school.id,
  areaId: nord.id,
  number: 'T-03',
  name: 'Technikräume',
  locksEveryRoom: false,
}

const answers = {
  '/key-issues/people': [{ userId: 'u-tobias', name: 'Tobias Wendt' }],
  '/locking-systems': [
    {
      id: system.id,
      propertyId: school.id,
      property: school.name,
      name: system.name,
      description: system.description,
      keys: 2,
      copies: 8,
    },
  ],
  '/locking-systems/ls-1': {
    system,
    property: school.name,
    everyRoomOpen: true,
    keys: [
      {
        id: 'k-ghs',
        number: 'GHS',
        name: 'Generalhauptschlüssel',
        locksEveryRoom: true,
        rooms: [],
        hiddenRooms: 2,
        copies: 2,
      },
      {
        id: technical.id,
        number: 'T-03',
        name: 'Technikräume',
        locksEveryRoom: false,
        rooms: [{ id: boilerRoom.id, name: 'E.14 Heizraum' }],
        hiddenRooms: 1,
        copies: 6,
      },
    ],
  },
  '/keys/k-t03': {
    key: technical,
    system: { id: system.id, name: system.name },
    property: school.name,
    rooms: [{ id: boilerRoom.id, name: 'E.14 Heizraum' }],
    hiddenRooms: 1,
    everyRoomOpen: false,
    copies: [
      {
        id: 'c-1',
        number: 1,
        name: 'T-03/1',
        lostAt: null,
        lostReason: null,
        labelId: 'l-1',
        issue: null,
        receiptId: null,
      },
      {
        id: 'c-2',
        number: 2,
        name: 'T-03/2',
        lostAt: '2026-05-12T08:00:00.000Z',
        lostReason: 'In der Turnhalle verloren',
        labelId: null,
        issue: null,
        receiptId: 'i-2',
      },
      {
        id: 'c-3',
        number: 3,
        name: 'T-03/3',
        lostAt: null,
        lostReason: null,
        labelId: 'l-3',
        issue: {
          id: 'i-3',
          recipient: 'Marco Petri, Elektro Beispiel GmbH',
          since: '2026-10-07T08:00:00.000Z',
          dueOn: '2026-10-10',
          overdue: true,
        },
        receiptId: 'i-3',
      },
    ],
  },
}

function mounted(
  role: RoleKey,
  at = '/schluessel',
  read: Record<string, unknown> = answers,
  rooms: readonly Record<string, unknown>[] = [boilerRoom, caretaker],
  queries?: QueryClient,
) {
  const server = new TestServer()

  server.put('properties', school)
  server.put('buildings', {
    id: 'b-house',
    propertyId: school.id,
    areaId: nord.id,
    name: 'Schulhaus',
  })

  for (const floor of [
    { id: 'f-1', name: 'Erdgeschoss' },
    { id: 'f-2', name: 'Obergeschoss' },
  ]) {
    server.put('floors', {
      ...floor,
      buildingId: 'b-house',
      propertyId: school.id,
      areaId: nord.id,
    })
  }

  for (const room of rooms) {
    server.put('rooms', room)
  }

  server.put('contractors', firm)

  const written = signedInOffice(role, [nord], read, (write: Written) => ({
    status: write.method === 'POST' ? 201 : 200,
    body: { id: 'made' },
  }))

  return {
    written,
    done: mountOffice(
      at,
      server,
      ['properties', 'buildings', 'floors', 'rooms', 'contractors'],
      queries,
    ),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

const listTable = 'Schließanlagen mit Liegenschaft, Schlüsseln und Exemplaren'
const keysTable = 'Schlüssel mit dem, was sie schließen, und ihren Exemplaren'
const copiesTable = 'Exemplare des Schlüssels mit ihrem Zustand'

describe('the locking systems (#655)', () => {
  it('lists every system with its property, its keys and copies', async () => {
    const { done } = mounted('site_management')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: listTable })

    expect(rowsOf(listTable)).toEqual([
      [
        'Schließanlage SchulzentrumBKS Janus, Sicherungskarte 41-8820',
        'Schulzentrum Am Lindenhain',
        '2',
        '8',
      ],
    ])
  })

  it('makes a system at a property of the device, with its name and description', async () => {
    const { written, done } = mounted('site_management')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Schließanlage anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Schließanlage anlegen' }))

    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))
    expect(await dialog.findByText('An welcher Liegenschaft ist die Schließanlage?')).toBeTruthy()
    expect(written).toEqual([])

    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Liegenschaft/ }), school.id)
    await userEvent.type(dialog.getByLabelText(/^Name/), ' Schließanlage Kita ')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/locking-systems',
          body: { propertyId: school.id, name: 'Schließanlage Kita', description: null },
        },
      ])
    })
  })
})

describe('a locking system with its keys (#655)', () => {
  it('lists the keys by number with what each locks', async () => {
    const { done } = mounted('technical_management', '/schluessel/anlagen/ls-1')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: keysTable })

    expect(rowsOf(keysTable)).toEqual([
      [
        'GHS',
        'Generalhauptschlüssel',
        'alle Räume der Liegenschaft, davon 2 Räume in anderen Bereichen',
        '2',
      ],
      ['T-03', 'Technikräume', 'E.14 Heizraum, 1 Raum in einem anderen Bereich', '6'],
    ])
  })

  it('makes a key with its rooms of the property and its copies', async () => {
    const { written, done } = mounted('site_management', '/schluessel/anlagen/ls-1')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Schlüssel anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Schlüssel anlegen' }))

    await userEvent.type(dialog.getByLabelText(/^Nummer/), 'H-01')
    await userEvent.type(dialog.getByLabelText(/^Bezeichnung/), 'Hausmeister')
    await userEvent.clear(dialog.getByLabelText(/^Exemplare/))
    await userEvent.type(dialog.getByLabelText(/^Exemplare/), '3')
    await userEvent.click(dialog.getByRole('checkbox', { name: 'E.10 Hausmeister' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/locking-systems/ls-1/keys',
          body: {
            number: 'H-01',
            name: 'Hausmeister',
            locksEveryRoom: false,
            roomIds: [caretaker.id],
            copies: 3,
          },
        },
      ])
    })
  })

  it('offers no new key for every room where a room of the property is out of sight (#707)', async () => {
    const { done } = mounted('site_management', '/schluessel/anlagen/ls-1', {
      ...answers,
      '/locking-systems/ls-1': {
        ...(answers['/locking-systems/ls-1'] as object),
        everyRoomOpen: false,
      },
    })

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Schlüssel anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Schlüssel anlegen' }))

    expect(
      (dialog.getByRole('checkbox', { name: 'Alle Räume der Liegenschaft' }) as HTMLInputElement)
        .disabled,
    ).toBe(true)
    expect(dialog.getByText(/ändert nur, wer alle Räume der Liegenschaft sieht/)).toBeTruthy()
  })

  it('sends no room beside every room, and no key with a slash in its number', async () => {
    const { written, done } = mounted('site_management', '/schluessel/anlagen/ls-1')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Schlüssel anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Schlüssel anlegen' }))

    await userEvent.type(dialog.getByLabelText(/^Nummer/), 'G/1')
    await userEvent.type(dialog.getByLabelText(/^Bezeichnung/), 'General')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))
    expect(await dialog.findByText(/enthält keinen Schrägstrich/)).toBeTruthy()

    await userEvent.clear(dialog.getByLabelText(/^Nummer/))
    await userEvent.type(dialog.getByLabelText(/^Nummer/), 'GHS2')
    await userEvent.click(dialog.getByRole('checkbox', { name: 'E.14 Heizraum' }))
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Alle Räume der Liegenschaft' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/locking-systems/ls-1/keys',
          body: {
            number: 'GHS2',
            name: 'General',
            locksEveryRoom: true,
            roomIds: [],
            copies: 1,
          },
        },
      ])
    })
  })
})

describe('a key with its copies (#655)', () => {
  it('shows each copy with its state, a lost one with its reason', async () => {
    const { done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: copiesTable })

    expect(rowsOf(copiesTable)).toEqual([
      ['T-03/1', 'Im Schrank', 'Etikett', 'AusgebenEtikett sperrenEntfernen'],
      [
        'T-03/2',
        'Verloren',
        'verloren gemeldet am 12.05.2026: In der Turnhalle verloren',
        'Quittung',
      ],
      [
        'T-03/3',
        'Überfällig',
        'Marco Petri, Elektro Beispiel GmbH, seit 07.10.2026, zurück bis 10.10.2026',
        // A label lost while the copy is out is blocked all the same.
        'QuittungEtikett sperrenZurücknehmen',
      ],
    ])
  })

  it('changes the rooms it locks and keeps the room it does not show', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03 ändern' }))

    expect(dialog.getByText(/1 Raum in einem Bereich, den Sie nicht sehen/)).toBeTruthy()
    // A room of the property out of sight: "every room" stays as it is (#705).
    expect(
      (dialog.getByRole('checkbox', { name: 'Alle Räume der Liegenschaft' }) as HTMLInputElement)
        .disabled,
    ).toBe(true)
    expect(dialog.getByText(/ändert nur, wer alle Räume der Liegenschaft sieht/)).toBeTruthy()
    await userEvent.click(dialog.getByRole('checkbox', { name: 'E.10 Hausmeister' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PATCH',
          path: '/keys/k-t03',
          body: {
            locksEveryRoom: false,
            roomIds: [caretaker.id, boilerRoom.id],
          },
        },
      ])
    })
  })

  it('is sent its number and its name set back where the answer got lost (#774)', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03 ändern' }))
    const number = dialog.getByLabelText(/^Nummer/)
    const name = dialog.getByLabelText<HTMLInputElement>(/^(Bezeichnung|Name)/)
    const before = name.value

    answersGetLost()
    fireEvent.change(number, { target: { value: 'T-09' } })
    fireEvent.change(name, { target: { value: 'Anders' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    await dialog.findByRole('alert')
    fireEvent.change(number, { target: { value: 'T-03' } })
    fireEvent.change(name, { target: { value: before } })
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        { number: 'T-09', name: 'Anders' },
        { number: 'T-03', name: before },
      ])
    })
  })

  it('asks the server for nothing where nothing was changed', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03 ändern' }))

    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(written).toEqual([])
  })

  it('changes only the name and leaves the rooms as the server holds them', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03 ändern' }))

    await userEvent.clear(dialog.getByLabelText(/^Bezeichnung/))
    await userEvent.type(dialog.getByLabelText(/^Bezeichnung/), 'Technik')
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PATCH',
          path: '/keys/k-t03',
          body: { name: 'Technik' },
        },
      ])
    })
  })

  it('tells two rooms of one name in one building apart by their floor', async () => {
    const upstairs = { ...boilerRoom, id: 'r-boiler-2', floorId: 'f-2' }
    const { done } = mounted('site_management', '/schluessel/k-t03', answers, [
      boilerRoom,
      caretaker,
      upstairs,
    ])

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03 ändern' }))

    expect(
      dialog.getByRole('checkbox', { name: 'E.14 Heizraum (Schulhaus, Erdgeschoss)' }),
    ).toBeTruthy()
    expect(
      dialog.getByRole('checkbox', { name: 'E.14 Heizraum (Schulhaus, Obergeschoss)' }),
    ).toBeTruthy()
    expect(dialog.getByRole('checkbox', { name: 'E.10 Hausmeister' })).toBeTruthy()
  })

  it('sends no number it did not change, also when the page was read again meanwhile', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { written, done } = mounted(
      'site_management',
      '/schluessel/k-t03',
      answers,
      [boilerRoom, caretaker],
      queries,
    )

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    await screen.findByRole('dialog', { name: 'T-03 ändern' })

    // Somebody else puts the number right while the dialog is open, and the
    // page is read again.
    const asked = globalThis.fetch
    const renumbered = { ...answers['/keys/k-t03'], key: { ...technical, number: 'T-04' } }

    vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
      path === '/keys/k-t03' && (init?.method ?? 'GET') === 'GET'
        ? Promise.resolve(
            new Response(JSON.stringify(renumbered), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          )
        : asked(path, init),
    )
    await queries.invalidateQueries()

    const dialog = within(await screen.findByRole('dialog', { name: 'T-04 ändern' }))

    await userEvent.clear(dialog.getByLabelText(/^Bezeichnung/))
    await userEvent.type(dialog.getByLabelText(/^Bezeichnung/), 'Technik')
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([{ method: 'PATCH', path: '/keys/k-t03', body: { name: 'Technik' } }])
    })
  })

  it('blocks the label the page shows, by its own id, also of a copy that is out', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()

    const [first, out] = await screen.findAllByRole('button', { name: 'Etikett sperren' })

    await userEvent.click(first as HTMLElement)
    await userEvent.click(out as HTMLElement)

    await waitFor(() => {
      expect(written).toEqual([
        { method: 'POST', path: '/keys/k-t03/labels/l-1/block' },
        { method: 'POST', path: '/keys/k-t03/labels/l-3/block' },
      ])
    })
  })

  it('makes further copies, 1 to 50 at once', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Exemplare anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Exemplare anlegen' }))
    const count = dialog.getByLabelText(/^Wie viele/)

    await userEvent.clear(count)
    await userEvent.type(count, '51')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))
    expect(await dialog.findByText('Auf einmal entstehen 1 bis 50 Exemplare.')).toBeTruthy()
    expect(written).toEqual([])

    await userEvent.clear(count)
    await userEvent.type(count, '2')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    await waitFor(() => {
      expect(written).toEqual([{ method: 'POST', path: '/keys/k-t03/copies', body: { count: 2 } }])
    })
  })
})

describe('handing a copy out and taking it back (#656)', () => {
  it('hands a copy out to a firm with the name of who takes it and the signature', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Ausgeben' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03/1 ausgeben' }))

    await userEvent.click(dialog.getByRole('radio', { name: /^Fremdfirma/ }))
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Fremdfirma/ }), firm.id)
    await userEvent.type(dialog.getByLabelText(/^Name der Person/), 'Marco Petri')
    // Without the signature nothing goes out.
    await userEvent.click(dialog.getByRole('button', { name: 'Ausgeben' }))
    expect(await dialog.findByText(/Unterschrift der Person/)).toBeTruthy()
    expect(written).toEqual([])

    draw('Hier unterschreiben')
    // Signed, then another day to bring it back: the signature was for the first.
    await userEvent.type(dialog.getByLabelText(/^Zurück bis/), '2099-12-31')
    await userEvent.click(dialog.getByRole('button', { name: 'Ausgeben' }))
    expect(await dialog.findByText(/Unterschrift der Person/)).toBeTruthy()
    expect(written).toEqual([])

    draw('Hier unterschreiben')
    // Signed, then another name: the signature was for the first one.
    await userEvent.type(dialog.getByLabelText(/^Name der Person/), 'ng')
    await userEvent.click(dialog.getByRole('button', { name: 'Ausgeben' }))
    expect(await dialog.findByText(/Unterschrift der Person/)).toBeTruthy()
    expect(written).toEqual([])

    draw('Hier unterschreiben')
    await userEvent.click(dialog.getByRole('button', { name: 'Ausgeben' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/keys/k-t03/copies/c-1/issues',
          body: expect.objectContaining({
            recipientKind: 'contractor',
            recipientUserId: null,
            contractorId: firm.id,
            personName: 'Marco Petring',
            dueOn: '2099-12-31',
            path: expect.stringMatching(/^M/),
          }),
        },
      ])
    })
  })

  it('hands a copy out to a person of the operator by the name of the account', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Ausgeben' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03/1 ausgeben' }))

    await userEvent.selectOptions(
      await dialog.findByRole('combobox', { name: /Person/ }),
      'u-tobias',
    )
    draw('Hier unterschreiben')
    await userEvent.click(dialog.getByRole('button', { name: 'Ausgeben' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/keys/k-t03/copies/c-1/issues',
          body: expect.objectContaining({
            recipientKind: 'staff',
            recipientUserId: 'u-tobias',
            contractorId: null,
            personName: 'Tobias Wendt',
          }),
        },
      ])
    })
  })

  it('records a loss with its reason, and a return only with a signature', async () => {
    const { written, done } = mounted('site_management', '/schluessel/k-t03')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Zurücknehmen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'T-03/3 zurücknehmen' }))

    await userEvent.click(dialog.getByRole('button', { name: 'Eintragen' }))
    expect(await dialog.findByRole('alert')).toBeTruthy()
    expect(written).toEqual([])

    // Signed, then another day: the signature was for the day it was given on.
    draw('Hier unterschreiben')
    await userEvent.clear(dialog.getByLabelText(/^Am/))
    await userEvent.type(dialog.getByLabelText(/^Am/), '2026-12-01')
    await userEvent.click(dialog.getByRole('button', { name: 'Eintragen' }))
    expect(await dialog.findByRole('alert')).toBeTruthy()
    expect(written).toEqual([])

    // Signed, to lost and back: the pad is empty, and so is what goes out.
    draw('Hier unterschreiben')
    await userEvent.click(dialog.getByRole('radio', { name: /^Verloren/ }))
    await userEvent.click(dialog.getByRole('radio', { name: /^Zurückgegeben/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Eintragen' }))
    expect(await dialog.findByRole('alert')).toBeTruthy()
    expect(written).toEqual([])

    await userEvent.click(dialog.getByRole('radio', { name: /^Verloren/ }))
    await userEvent.type(dialog.getByLabelText(/^Grund/), 'In der Turnhalle verloren')
    await userEvent.click(dialog.getByRole('button', { name: 'Eintragen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/key-issues/i-3/return',
          body: expect.objectContaining({ kind: 'lost', lostReason: 'In der Turnhalle verloren' }),
        },
      ])
    })
  })
})

describe('the copies handed out (#657)', () => {
  const entry = (
    issueId: string,
    state: 'out' | 'overdue' | 'lost',
    person: string,
    detail: string | null,
  ) => ({
    issueId,
    copyId: `c-${issueId}`,
    copy: `T-03/${issueId.slice(-1)}`,
    key: { id: 'k-1', number: 'T-03', name: 'Technikräume' },
    system: { id: 's-1', name: 'Schließanlage Schulzentrum' },
    property: { id: school.id, name: school.name },
    recipient: detail === null ? person : `${person}, ${detail}`,
    person,
    detail,
    since: '2026-12-01T08:00:00.000Z',
    dueOn: state === 'overdue' ? '2026-12-05' : null,
    state,
  })
  const overview = [
    entry('i-1', 'out', 'Tobias Wendt', 'Haustechnik'),
    entry('i-2', 'overdue', 'Marco Petri', 'Elektro Beispiel GmbH'),
    entry('i-3', 'lost', 'Dennis Roth', null),
  ]
  const overviewTable = 'Ausgegebene und verlorene Exemplare mit Liegenschaft und Schließanlage'

  it('lists every copy out with its state, and narrows to the overdue ones', async () => {
    const user = userEvent.setup()
    const { done } = mounted('management', '/schluessel/ausgegeben', {
      ...answers,
      '/key-issues': overview,
    })

    await done
    await screen.findByRole('table', { name: overviewTable })

    expect(rowsOf(overviewTable).map((row) => [row[1], row[4]])).toEqual([
      ['Tobias WendtHaustechnik', 'Ausgegeben'],
      ['Marco PetriElektro Beispiel GmbH', 'Überfällig'],
      ['Dennis Roth', 'Verloren'],
    ])

    await user.click(screen.getByRole('button', { name: 'Überfällig 1' }))

    expect(rowsOf(overviewTable).map((row) => row[1])).toEqual(['Marco PetriElektro Beispiel GmbH'])
  })

  it('exports what it narrows to, and everything when nothing is narrowed', () => {
    expect(keyOverviewTableAddress({ state: 'all', propertyId: '', systemId: '' })).toBe(
      '/key-issues/table',
    )
    expect(keyOverviewTableAddress({ state: 'overdue', propertyId: 'p-1', systemId: 's-1' })).toBe(
      '/key-issues/table?state=overdue&propertyId=p-1&systemId=s-1',
    )
  })

  it('offers the copies handed out only to who may see them all', async () => {
    const { done } = mounted('management')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: listTable })

    const tabs = screen.getByRole('navigation', { name: 'Schlüssel' })

    expect(within(tabs).getByRole('link', { name: 'Ausgegeben' })).toBeTruthy()
  })

  it('shows the Objektleitung the systems without the tabs', async () => {
    const { done } = mounted('site_management')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: listTable })

    expect(screen.queryByRole('navigation', { name: 'Schlüssel' })).toBeNull()
  })
})

describe('a locking system that somebody else changes meanwhile (#767)', () => {
  async function editing() {
    const { written, done } = mounted('site_management', '/schluessel/anlagen/ls-1')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { level: 1, name: system.name })
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    return { written, dialog: within(await screen.findByRole('dialog')) }
  }

  it('is sent only the name changed here', async () => {
    const { written, dialog } = await editing()
    const name = dialog.getByLabelText(/^Name/)

    await userEvent.clear(name)
    await userEvent.type(name, 'Schließanlage Schule')
    await changedElsewhere({
      '/locking-systems/ls-1': {
        ...answers['/locking-systems/ls-1'],
        system: { ...system, description: 'Neue Karte 41-9000' },
      },
    })
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([{ name: 'Schließanlage Schule' }])
    })
  })

  it('is sent the name set back where the answer got lost', async () => {
    const { written, dialog } = await editing()
    const name = dialog.getByLabelText(/^Name/)

    answersGetLost()
    fireEvent.change(name, { target: { value: 'Schließanlage Schule' } })
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    await dialog.findByRole('alert')
    fireEvent.change(name, { target: { value: system.name } })
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        { name: 'Schließanlage Schule' },
        { name: system.name },
      ])
    })
  })

  it('is sent nothing where nothing was changed here', async () => {
    const { written, dialog } = await editing()

    await changedElsewhere({
      '/locking-systems/ls-1': {
        ...answers['/locking-systems/ls-1'],
        system: { ...system, description: 'Neue Karte 41-9000' },
      },
    })
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(written).toEqual([])
  })
})
