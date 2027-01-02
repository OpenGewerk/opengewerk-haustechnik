import type { RoleKey } from '@opengewerk/haustechnik-domain'
import { queries as applicationQueries } from '@opengewerk/platform-web/session'
import { TestServer } from '@opengewerk/platform-web/testing'
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  answersGetLost,
  mountOffice,
  type NamedArea,
  rowsOf,
  signedInOffice,
  untilTheRightsAreKnown,
  type Written,
} from '../test-office.js'
import { takeoverSentence } from './contractors.js'

/**
 * "Fremdfirmen" (#328, 4.11 of the concept, the boards of that name): the
 * firms of the operator with their services and open duties, the names that
 * stand as text at duties to take over, and the page of a firm. Every role
 * looks; the Leitung and the Technische Leitung keep the firms.
 */

const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

const synced = {
  version: 1,
  updatedBy: null,
  deviceId: null,
  deletedAt: null,
  changeSequence: 1,
  createdAt: '2026-10-01T08:00:00.000Z',
  updatedAt: '2026-10-01T08:00:00.000Z',
}

const fire = {
  ...synced,
  id: 'c-fire',
  name: 'Brandschutz Beispiel GmbH',
  street: 'Industriestraße 12',
  postalCode: '68169',
  city: 'Mannheim',
  phone: '0621 445566',
  email: 'service@brandschutz-beispiel.example',
  services: ['450', '470'],
  note: 'Rufbereitschaft am Wochenende.',
}

const lift = {
  ...synced,
  id: 'c-lift',
  name: 'Aufzugsdienst Rhein-Neckar GmbH',
  street: null,
  postalCode: '68219',
  city: 'Mannheim',
  phone: null,
  email: null,
  services: ['460'],
  note: null,
}

/** A duty that bears a name as text, as the server names it (#732). */
const bearer = (id: string, title: string, hangsOn: string) => ({
  id,
  title,
  hangsOn,
  place: 'Schulzentrum Am Lindenhain',
})

const answers = {
  '/contractors': [
    { ...lift, openDuties: 3 },
    { ...fire, openDuties: 0 },
  ],
  '/contractors/names': [
    {
      name: 'Kälte Klima Süd',
      duties: 2,
      bearers: [
        bearer('d-1', 'Wartung der Klimaanlage', 'A-0031 Klimaanlage Serverraum'),
        bearer('d-2', 'Dichtheitsprüfung', 'A-0031 Klimaanlage Serverraum'),
      ],
      contractorId: null,
    },
    {
      name: 'Prüfdienst Weber',
      duties: 1,
      bearers: [bearer('d-3', 'Prüfung der Leitern', 'Schulhaus')],
      contractorId: null,
    },
  ],
  '/contractors/c-fire': {
    contractor: fire,
    openDuties: 0,
    openActivities: 0,
    evidence: [
      {
        id: 'e-118',
        number: 'NW-2026-00118',
        dutyTitle: 'Prüfung der Brandmeldeanlage',
        performedOn: '2026-09-15',
        result: 'without_defects',
        examinerOrganisation: 'Brandschutz Beispiel GmbH',
      },
    ],
  },
  '/contractors/c-lift': { contractor: lift, openDuties: 3, openActivities: 1, evidence: [] },
  // The contracts of the firm (#570).
  '/contracts?contractorId=c-fire': [
    {
      id: 'k-1',
      contractorId: 'c-fire',
      contractorName: 'Brandschutz Beispiel GmbH',
      title: 'Wartungsvertrag Brandmeldeanlagen',
      standing: 'running',
      runsUntil: '2027-12-31',
      noticeBy: '2027-09-30',
      buildings: 2,
      assets: 3,
    },
    {
      id: 'k-2',
      contractorId: 'c-fire',
      contractorName: 'Brandschutz Beispiel GmbH',
      title: 'Prüfvertrag Feuerlöscher',
      standing: 'ended',
      runsUntil: '2026-03-31',
      noticeBy: null,
      buildings: 1,
      assets: 0,
    },
  ],
  // A briefing at an order of the firm (#330).
  '/contractors/c-fire/visits': {
    briefings: [
      {
        id: 'br-1',
        activityId: 'ac-fire',
        orderNumber: 'AU-2026-0034',
        orderTitle: 'Löschwasserleitung im Keller anschließen',
        contractorId: 'c-fire',
        contractorName: 'Brandschutz Beispiel GmbH',
        personName: 'Marco Petri',
        subject: 'Fluchtwege',
        path: 'M10,10L200,300',
        signedByName: 'Tobias Wendt',
        signedAt: '2026-10-07T05:40:00.000Z',
      },
    ],
    permits: [],
  },
  // The activities still to be done that the firm carries out (#328).
  '/activities?state=pending&contractor=c-fire&offset=0&limit=5': {
    total: 1,
    more: false,
    activities: [
      {
        id: 'ac-fire',
        kind: 'inspection',
        title: 'Prüfung der Feuerlöscher',
        status: 'open',
        dueOn: '2026-10-07',
        propertyId: 'p-1',
        areaId: 'a-nord',
        buildingId: null,
        roomId: null,
        assetId: null,
        responsible: null,
        performer: 'contractor',
        performerPerson: null,
        contractorNote: null,
        contractorId: 'c-fire',
      },
    ],
  },
}

function mounted(
  role: RoleKey,
  at = '/fremdfirmen',
  further: Record<string, unknown> = {},
  queries?: QueryClient,
) {
  const written = signedInOffice(role, [nord], { ...answers, ...further }, (write: Written) => ({
    status: write.method === 'POST' ? 201 : 200,
    body: write.path === '/contractors/takeover' ? { firms: 2, duties: 3 } : { id: 'made' },
  }))

  return { written, done: mountOffice(at, new TestServer(), [], queries) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

const listTable = 'Fremdfirmen mit Ort, Leistungen und offenen Pflichten'

type InDialog = ReturnType<typeof within>

function takingOver(dialog: InDialog, count: number) {
  return dialog.getByRole('button', {
    name: `${String(count)} übernehmen`,
  }) as HTMLButtonElement
}

/** Nothing goes out while the names or the firms are being read. */
async function takeOver(dialog: InDialog, count: number) {
  await waitFor(() => {
    expect(takingOver(dialog, count).disabled).toBe(false)
  })
  await userEvent.click(takingOver(dialog, count))
}

describe('the list of the contractors', () => {
  it('shows every firm with its place, its services and its open duties', async () => {
    const { done } = mounted('technician')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: listTable })

    expect(rowsOf(listTable)).toEqual([
      ['Aufzugsdienst Rhein-Neckar GmbH68219 Mannheim', 'KG 460', '3'],
      ['Brandschutz Beispiel GmbH68169 Mannheim', 'KG 450, KG 470', '0'],
    ])

    // Narrowed to the firms of one cost group.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Leistung' }), '470')
    expect(rowsOf(listTable).map((row) => row[1])).toEqual(['KG 450, KG 470'])
  })

  it('offers whoever only looks neither a new firm nor the names to take over', async () => {
    const { done } = mounted('site_management')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: listTable })

    expect(screen.queryByRole('button', { name: 'Fremdfirma anlegen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Namen übernehmen' })).toBeNull()
  })

  it('makes a firm with its services once each, in the order of the groups', async () => {
    const { written, done } = mounted('technical_management')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Fremdfirma anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Fremdfirma anlegen' }))

    await userEvent.type(dialog.getByLabelText(/^Name/), ' Elektro Kraus & Sohn ')
    await userEvent.type(dialog.getByLabelText('Ort'), 'Edingen-Neckarhausen')
    await userEvent.click(dialog.getByRole('checkbox', { name: /^KG 450/ }))
    await userEvent.click(dialog.getByRole('checkbox', { name: /^KG 440/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/contractors',
          body: {
            name: 'Elektro Kraus & Sohn',
            street: null,
            postalCode: null,
            city: 'Edingen-Neckarhausen',
            phone: null,
            email: null,
            services: ['440', '450'],
            note: null,
          },
        },
      ])
    })
  })

  // The people to talk to come with the firm (#383): an empty one is none, a filled one needs its family name.
  it('makes a firm with the people to talk to who say something, and none without a family name', async () => {
    const { written, done } = mounted('technical_management')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Fremdfirma anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Fremdfirma anlegen' }))

    await userEvent.type(dialog.getByLabelText(/^Name/), 'Kältetechnik Süd')
    await userEvent.click(dialog.getByRole('button', { name: /^Ansprechpartner/ }))

    const first = within(dialog.getByRole('group', { name: 'Ansprechpartner 1' }))

    await userEvent.type(first.getByLabelText('Vorname'), 'Klaus')
    await userEvent.click(dialog.getByRole('button', { name: 'Weiteren hinzufügen' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Weiteren hinzufügen' }))

    const second = within(dialog.getByRole('group', { name: 'Ansprechpartner 2' }))

    await userEvent.type(second.getByLabelText(/^Nachname/), 'Lang')
    await userEvent.type(second.getByLabelText('Telefon'), '0621 123')
    await userEvent.type(second.getByLabelText('Mobil'), '0170 456')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    // The first says something and has no family name: nothing goes out.
    expect(await first.findByText('Der Nachname fehlt.')).toBeDefined()
    expect(written).toEqual([])

    await userEvent.type(first.getByLabelText(/^Nachname/), 'Berger')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/contractors',
          body: {
            name: 'Kältetechnik Süd',
            street: null,
            postalCode: null,
            city: null,
            phone: null,
            email: null,
            services: [],
            note: null,
            contacts: [
              {
                givenName: 'Klaus',
                familyName: 'Berger',
                role: null,
                phone: null,
                mobile: null,
                email: null,
              },
              {
                givenName: null,
                familyName: 'Lang',
                role: null,
                phone: '0621 123',
                mobile: '0170 456',
                email: null,
              },
            ],
          },
        },
      ])
    })
  })

  it('takes the names at duties over, each as a new firm or one of the list', async () => {
    const { written, done } = mounted('technical_management')

    await done
    await untilTheRightsAreKnown()
    expect(
      await screen.findByText(
        'An 3 Pflichten steht eine Fremdfirma noch als Text: „Kälte Klima Süd“ (2 Pflichten) und „Prüfdienst Weber“ (1 Pflicht). Übernehmen Sie sie in die Liste, dann wählen die Pflichten sie aus.',
      ),
    ).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Namen übernehmen' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Namen als Fremdfirmen übernehmen' }),
    )

    await userEvent.selectOptions(
      dialog.getByRole('combobox', { name: 'Wird zu, für Prüfdienst Weber' }),
      'c-fire',
    )
    await takeOver(dialog, 2)

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/contractors/takeover',
          body: {
            items: [
              { name: 'Kälte Klima Süd', contractorId: null },
              { name: 'Prüfdienst Weber', contractorId: 'c-fire' },
            ],
          },
        },
      ])
    })
  })
})

describe('the duties that bear a name as text (#732)', () => {
  /** The dialog with these names on offer, with the cache as the application sets it up. */
  async function dialogOver(
    names: readonly object[],
    firms: readonly object[] = answers['/contractors'],
  ) {
    const { written, done } = mounted(
      'technical_management',
      '/fremdfirmen',
      { '/contractors/names': names, '/contractors': firms },
      new QueryClient({ defaultOptions: applicationQueries.getDefaultOptions() }),
    )

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Namen übernehmen' }))

    return {
      written,
      dialog: within(
        await screen.findByRole('dialog', { name: 'Namen als Fremdfirmen übernehmen' }),
      ),
    }
  }

  /** Holds the answers to one address back from here on, until they are let go. */
  function late(path: string) {
    const asked = globalThis.fetch
    let letGo = () => {}
    const held = new Promise<void>((resolve) => {
      letGo = resolve
    })

    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const address = input instanceof Request ? input.url : String(input)

      if (new URL(address, 'http://localhost').pathname.endsWith(path)) {
        await held
      }

      return asked(input, init)
    })

    return letGo
  }

  it('stand under it with asset, place and the way to each, in a tab of its own', async () => {
    const { dialog } = await dialogOver(answers['/contractors/names'])
    const ofTheFirst = within(dialog.getByRole('list', { name: 'Pflichten mit Kälte Klima Süd' }))

    expect(ofTheFirst.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Wartung der KlimaanlageA-0031 Klimaanlage Serverraum, Schulzentrum Am LindenhainPflicht ansehen',
      'DichtheitsprüfungA-0031 Klimaanlage Serverraum, Schulzentrum Am LindenhainPflicht ansehen',
    ])

    // Each leads to its own duty, those of the other name as well.
    const ways = dialog.getAllByRole('link')

    expect(ways.map((way) => way.getAttribute('href'))).toEqual([
      '/pflichten/d-1',
      '/pflichten/d-2',
      '/pflichten/d-3',
    ])
    expect(ways.map((way) => way.getAttribute('target'))).toEqual(['_blank', '_blank', '_blank'])
    expect(
      within(dialog.getByRole('list', { name: 'Pflichten mit Prüfdienst Weber' })).getAllByRole(
        'listitem',
      ),
    ).toHaveLength(1)
  })

  it('offer the firm made with that name in another tab just now, by its name, and keep what is chosen', async () => {
    const lifts = { name: 'Aufzug Beispiel', duties: 1, bearers: [], contractorId: null }
    const ladders = { name: 'Prüfdienst Weber', duties: 1, bearers: [], contractorId: null }
    const names: object[] = [lifts, ladders]
    const firms: object[] = [...answers['/contractors']]
    const { dialog, written } = await dialogOver(names, firms)
    const target = (name: string) =>
      dialog.getByRole('combobox', { name: `Wird zu, für ${name}` }) as HTMLSelectElement
    const shown = (name: string) => target(name).selectedOptions[0]?.textContent
    const comeBack = () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    }

    expect(shown('Aufzug Beispiel')).toBe('Als neue Fremdfirma')
    await userEvent.selectOptions(target('Prüfdienst Weber'), 'c-fire')
    await userEvent.selectOptions(target('Prüfdienst Weber'), '')
    names.splice(0, 2, { ...lifts, contractorId: 'c-new' }, { ...ladders, contractorId: 'c-fire' })
    comeBack()

    // Named even where the list of the firms does not hold it yet.
    await waitFor(() => {
      expect(shown('Aufzug Beispiel')).toBe('Aufzug Beispiel')
    })
    expect(target('Aufzug Beispiel').value).toBe('c-new')
    // Chosen here as a new firm, it stays one.
    expect(target('Prüfdienst Weber').value).toBe('')

    // In the list, it stands there once, under the name it was made with.
    firms.push({ ...lift, id: 'c-new', name: 'AUFZUG Beispiel', openDuties: 0 })
    comeBack()
    await waitFor(() => {
      expect(shown('Aufzug Beispiel')).toBe('AUFZUG Beispiel')
    })
    expect(
      [...target('Aufzug Beispiel').options].filter((option) => option.value === 'c-new'),
    ).toHaveLength(1)

    // What is shown is what goes out.
    await takeOver(dialog, 2)
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        {
          items: [
            { name: 'Aufzug Beispiel', contractorId: 'c-new' },
            { name: 'Prüfdienst Weber', contractorId: null },
          ],
        },
      ])
    })
  })

  it('offer the firm of that name out of the list where the names came first, and none for any other', async () => {
    const { dialog, written } = await dialogOver([
      { name: 'aufzugsdienst  rhein-neckar gmbh', duties: 1, bearers: [], contractorId: null },
      // A name every object answers to on its own.
      { name: '__proto__', duties: 1, bearers: [], contractorId: null },
    ])

    await takeOver(dialog, 2)
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        {
          items: [
            { name: 'aufzugsdienst  rhein-neckar gmbh', contractorId: 'c-lift' },
            { name: '__proto__', contractorId: null },
          ],
        },
      ])
    })
  })

  it('keep the firm chosen by hand, and let go of one removed in another tab since', async () => {
    const firms: object[] = [...answers['/contractors']]
    const { dialog, written } = await dialogOver(
      [
        { name: 'Aufzug Beispiel', duties: 1, bearers: [], contractorId: null },
        { name: 'Prüfdienst Weber', duties: 1, bearers: [], contractorId: null },
      ],
      firms,
    )
    const target = (name: string) =>
      dialog.getByRole('combobox', { name: `Wird zu, für ${name}` }) as HTMLSelectElement

    await userEvent.selectOptions(target('Aufzug Beispiel'), 'c-lift')
    await userEvent.selectOptions(target('Prüfdienst Weber'), 'c-fire')
    firms.splice(
      0,
      firms.length,
      ...firms.filter((firm) => (firm as { id: string }).id !== 'c-fire'),
    )
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect([...target('Prüfdienst Weber').options].map((option) => option.value)).not.toContain(
        'c-fire',
      )
    })
    expect(target('Prüfdienst Weber').selectedOptions[0]?.textContent).toBe('Als neue Fremdfirma')

    await takeOver(dialog, 2)
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        {
          items: [
            { name: 'Aufzug Beispiel', contractorId: 'c-lift' },
            { name: 'Prüfdienst Weber', contractorId: null },
          ],
        },
      ])
    })
  })

  it('go out only once the names are read again, not with a firm the list no longer holds', async () => {
    const weber = { name: 'Prüfdienst Weber', duties: 1, bearers: [], contractorId: 'c-fire' }
    const names: object[] = [weber]
    const firms: object[] = [...answers['/contractors']]
    const { dialog, written } = await dialogOver(names, firms)
    const target = () => dialog.getByRole('combobox') as HTMLSelectElement

    expect(target().value).toBe('c-fire')
    names.splice(0, 1, { ...weber, contractorId: null })
    firms.splice(0, firms.length, lift)
    const letGo = late('/contractors/names')

    focusManager.setFocused(false)
    focusManager.setFocused(true)
    // The list is in, the names still speak of the firm removed.
    await waitFor(() => {
      expect([...target().options].map((option) => option.textContent)).not.toContain(
        'Brandschutz Beispiel GmbH',
      )
    })
    expect(target().value).toBe('c-fire')
    expect(takingOver(dialog, 1).disabled).toBe(true)

    letGo()
    await takeOver(dialog, 1)
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        { items: [{ name: 'Prüfdienst Weber', contractorId: null }] },
      ])
    })
  })

  it('go out only once the list is read again, with the firm chosen by hand and renamed since', async () => {
    const weber = { name: 'Prüfdienst Weber', duties: 1, bearers: [], contractorId: 'c-new' }
    const names: object[] = [weber]
    const firms: object[] = [...answers['/contractors']]
    const { dialog, written } = await dialogOver(names, firms)
    const target = () => dialog.getByRole('combobox') as HTMLSelectElement

    await userEvent.selectOptions(target(), '')
    await userEvent.selectOptions(target(), 'c-new')
    names.splice(0, 1, { ...weber, contractorId: null })
    firms.push({ ...lift, id: 'c-new', name: 'Weber Prüftechnik GmbH', openDuties: 0 })
    const letGo = late('/contractors')

    focusManager.setFocused(false)
    focusManager.setFocused(true)
    // The names are in, the list does not hold the firm yet.
    await waitFor(() => {
      expect(target().value).toBe('')
    })
    expect(takingOver(dialog, 1).disabled).toBe(true)

    letGo()
    await waitFor(() => {
      expect(target().selectedOptions[0]?.textContent).toBe('Weber Prüftechnik GmbH')
    })
    await takeOver(dialog, 1)
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        { items: [{ name: 'Prüfdienst Weber', contractorId: 'c-new' }] },
      ])
    })
  })

  it('are three at first, and all the server names once asked for', async () => {
    const { dialog } = await dialogOver([
      {
        name: 'Kälte Klima Süd',
        duties: 7,
        bearers: ['1', '2', '3', '4', '5'].map((n) => bearer(`d-${n}`, `Pflicht ${n}`, 'Halle')),
        contractorId: null,
      },
    ])

    expect(dialog.getAllByRole('link')).toHaveLength(3)
    await userEvent.click(dialog.getByRole('button', { name: '5 Pflichten zeigen' }))
    expect(dialog.getAllByRole('link')).toHaveLength(5)
    expect(dialog.getByText('Dazu kommen 2 weitere Pflichten.')).toBeTruthy()
  })

  it('are only counted where the server names none, as to whoever does not read duties', async () => {
    const { dialog } = await dialogOver([
      { name: 'Kälte Klima Süd', duties: 1, bearers: [], contractorId: null },
    ])

    expect(dialog.getByText('1 Pflicht')).toBeTruthy()
    expect(dialog.queryByRole('link')).toBeNull()
  })

  it('are named in the note over the list where there is a single one', () => {
    const only = {
      name: 'Aufzug Beispiel',
      duties: 1,
      bearers: [bearer('d-9', 'Notruf prüfen', 'A-0001 Aufzug 1')],
    }

    expect(takeoverSentence([only])).toBe(
      'An der Pflicht „Notruf prüfen“ (A-0001 Aufzug 1, Schulzentrum Am Lindenhain) steht eine Fremdfirma noch als Text: „Aufzug Beispiel“. Übernehmen Sie sie in die Liste, dann wählt die Pflicht sie aus.',
    )
    expect(takeoverSentence([{ ...only, bearers: [] }])).toContain('An einer Pflicht steht')
  })
})

describe('the page of a contractor', () => {
  it('shows its address, its services and the evidence of its reports with the organisation as written', async () => {
    const { done } = mounted('technician', '/fremdfirmen/c-fire')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Brandschutz Beispiel GmbH' })

    expect(screen.getByText('Industriestraße 12')).toBeTruthy()
    expect(screen.getByText('68169 Mannheim')).toBeTruthy()
    expect(screen.getByText('Rufbereitschaft am Wochenende.')).toBeTruthy()
    expect(screen.getByText('Organisation: Brandschutz Beispiel GmbH')).toBeTruthy()
    expect(await screen.findByRole('link', { name: 'Prüfung der Feuerlöscher' })).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'NW-2026-00118 Prüfung der Brandmeldeanlage' }),
    ).toBeTruthy()
    // The briefings and permits at its orders (#330), with the way to the order.
    expect((await screen.findByRole('link', { name: 'AU-2026-0034' })).getAttribute('href')).toBe(
      '/auftraege/ac-fire',
    )
    expect(screen.getByText('Marco Petri')).toBeTruthy()
    // Whoever only looks neither changes nor removes the firm.
    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Entfernen' })).toBeNull()
  })

  it('names its contracts to whoever reads contracts, each to its page (#570)', async () => {
    const { done } = mounted('site_management', '/fremdfirmen/c-fire')

    await done
    await untilTheRightsAreKnown()

    expect(
      (await screen.findByRole('link', { name: 'Wartungsvertrag Brandmeldeanlagen' })).getAttribute(
        'href',
      ),
    ).toBe('/vertraege/k-1')
    expect(screen.getByText('läuft bis 31.12.2027, 2 Gebäude, 3 Anlagen')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Prüfvertrag Feuerlöscher' })).toBeTruthy()
  })

  it('names no contract to whoever does not read contracts (#570)', async () => {
    const { done } = mounted('technician', '/fremdfirmen/c-fire')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Brandschutz Beispiel GmbH' })

    expect(screen.queryByRole('heading', { name: 'Verträge' })).toBeNull()
    expect(screen.queryByText('Wartungsvertrag Brandmeldeanlagen')).toBeNull()
  })

  it('says why a firm that open duties name cannot be removed, and offers no removal', async () => {
    const { written, done } = mounted('technical_management', '/fremdfirmen/c-lift')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Entfernen' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Aufzugsdienst Rhein-Neckar GmbH entfernen?' }),
    )

    expect(
      dialog.getByText(
        'Solange eine offene Pflicht oder ein offener Vorgang die Firma nennt, lässt sie sich nicht entfernen. 3 offene Pflichten und 1 offener Vorgang nennen sie; wählen Sie dort eine andere Firma oder die eigenen Leute.',
      ),
    ).toBeTruthy()
    expect(dialog.queryByRole('button', { name: 'Entfernen' })).toBeNull()
    expect(written).toEqual([])
  })

  it('removes a firm nothing open names, after the question', async () => {
    const { written, done } = mounted('technical_management', '/fremdfirmen/c-fire')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Entfernen' }))

    const asking = within(
      await screen.findByRole('alertdialog', { name: 'Brandschutz Beispiel GmbH entfernen?' }),
    )

    await userEvent.click(asking.getByRole('button', { name: 'Entfernen' }))

    await waitFor(() => {
      expect(written).toEqual([{ method: 'DELETE', path: '/contractors/c-fire' }])
    })
  })
})

describe('the people and documents of a contractor (#328)', () => {
  const firmPlace = { propertyId: null, areaId: null, contractorId: fire.id }
  const caller = {
    ...synced,
    id: 'k-kraemer',
    ...firmPlace,
    givenName: 'Petra',
    familyName: 'Krämer',
    role: 'Disposition',
    phone: '0621 445567',
    email: null,
  }
  const certificate = {
    ...synced,
    id: 'd-certificate',
    ...firmPlace,
    buildingId: null,
    roomId: null,
    assetId: null,
    activityId: null,
    defectId: null,
    areaFromPropertyId: null,
    title: 'Zertifikat Fachbetrieb nach DIN 14675',
    kind: 'test_certificate',
    legacy: false,
  }

  /** The page of the firm, with its people and its certificate on the device. */
  async function page(role: RoleKey) {
    const server = new TestServer()

    server.put('contacts', caller)
    server.put('attachments', certificate)
    // The certificate of another firm, which this page does not show.
    server.put('attachments', {
      ...certificate,
      id: 'd-lift',
      contractorId: lift.id,
      title: 'Zulassung Aufzugsdienst',
    })
    server.put('attachment_versions', {
      id: '00000000-0000-7000-8000-000000000011',
      attachmentId: certificate.id,
      sha256: '11'.padEnd(64, 'a'),
      fileName: 'zertifikat-din-14675.pdf',
      mediaType: 'application/pdf',
      sizeBytes: 420_000,
      previewSha256: null,
      validUntil: '2027-03-31',
      createdBy: 'u-lead',
      createdAt: '2026-10-01T09:00:00.000Z',
    })
    signedInOffice(role, [nord], answers)

    const mounted = await mountOffice('/fremdfirmen/c-fire', server, [
      'contacts',
      'attachments',
      'attachment_versions',
    ])

    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Brandschutz Beispiel GmbH' })

    return { ...mounted, server }
  }

  const documents = () => screen.getByRole('region', { name: 'Dokumente' })

  it('shows them on the page of the firm, and to whoever only looks nothing to add', async () => {
    await page('technician')

    expect(await screen.findByText(/Krämer/)).toBeTruthy()
    expect(
      await within(documents()).findByRole('link', {
        name: 'Zertifikat Fachbetrieb nach DIN 14675',
      }),
    ).toBeTruthy()
    // Its kind and the day it is valid until, as the board draws it.
    expect(within(documents()).getByText('Prüfbescheinigung, gültig bis 31.03.2027')).toBeTruthy()
    expect(within(documents()).queryByText('Zulassung Aufzugsdienst')).toBeNull()
    expect(within(documents()).queryByRole('button', { name: 'Hochladen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hinzufügen' })).toBeNull()
  })

  it('files a document at the firm and names no place', async () => {
    const { client, server } = await page('technical_management')

    fireEvent.click(within(documents()).getByRole('button', { name: 'Hochladen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Dokument hochladen' }))

    fireEvent.change(dialog.getByLabelText('Datei wählen'), {
      target: {
        files: [
          new File(['%PDF-1.7 Versicherung'], 'Betriebshaftpflicht 2026.pdf', {
            type: 'application/pdf',
          }),
        ],
      },
    })
    await waitFor(() => {
      expect(dialog.getByRole<HTMLInputElement>('textbox', { name: /Bezeichnung/ }).value).toBe(
        'Betriebshaftpflicht 2026',
      )
    })
    expect(dialog.getByText(/^Hängt an:/).textContent).toContain(
      'Fremdfirma Brandschutz Beispiel GmbH',
    )
    fireEvent.click(dialog.getByRole('button', { name: 'Hochladen' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    await client.synchronise()

    expect(
      server
        .operations()
        .filter((operation) => operation.kind === 'create' && operation.entity === 'attachments')
        .map((operation) =>
          Object.fromEntries(operation.patches.map((patch) => [patch.field, patch.to])),
        ),
    ).toEqual([{ title: 'Betriebshaftpflicht 2026', contractorId: fire.id }])
  })
})

describe('the dialog of a firm (#683)', () => {
  it('sends only what was changed in it, the address as a whole', async () => {
    const { written, done } = mounted('technical_management', '/fremdfirmen/c-fire')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Brandschutz Beispiel GmbH ändern' }),
    )

    await userEvent.clear(dialog.getByLabelText(/^Ort/))
    await userEvent.type(dialog.getByLabelText(/^Ort/), 'Ludwigshafen')
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PATCH',
          path: '/contractors/c-fire',
          body: { street: 'Industriestraße 12', postalCode: '68169', city: 'Ludwigshafen' },
        },
      ])
    })
  })

  it('sends an address set back where the answer got lost (#774)', async () => {
    const { written, done } = mounted('technical_management', '/fremdfirmen/c-fire')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Brandschutz Beispiel GmbH ändern' }),
    )
    const city = (dialog.getByLabelText(/^Ort/) as HTMLInputElement).value
    const address = { street: 'Industriestraße 12', postalCode: '68169' }

    answersGetLost()
    fireEvent.change(dialog.getByLabelText(/^Ort/), { target: { value: 'Ludwigshafen' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    await dialog.findByRole('alert')
    fireEvent.change(dialog.getByLabelText(/^Ort/), { target: { value: city } })
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        { ...address, city: 'Ludwigshafen' },
        { ...address, city },
      ])
    })
  })
})
