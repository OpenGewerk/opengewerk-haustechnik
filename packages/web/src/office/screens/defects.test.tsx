import type {
  DefectClassChoice,
  DefectEntry,
  DefectReading,
  DefectRegister,
  RoleKey,
} from '@opengewerk/haustechnik-domain'
import { today } from '@opengewerk/platform-web/format'
import { refusalFor } from '@opengewerk/platform-web/sync'
import { TestServer } from '@opengewerk/platform-web/testing'
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { servingCatalogue } from '../../app/test-catalogue.js'
import {
  answersGetLost,
  mountOffice,
  type NamedArea,
  onA,
  rowsOf,
  servingPdf,
  servingTables,
  signedInOffice,
  untilTheRightsAreKnown,
  type Written,
} from '../test-office.js'
import { defectWords } from './defects.js'

/**
 * "Mängel" in the office (#116, 4.6 of the concept): the list asked of the
 * server a page at a time, the page of a defect with how far it is, keeping
 * it and checking it again for whoever keeps defects and nobody else, and
 * reporting one by hand, with class and deadline only from whoever keeps
 * defects.
 */

const sued: NamedArea = { id: 'a-sued', name: 'Süd' }

const school = {
  id: 'p-school',
  areaId: sued.id,
  name: 'Schulzentrum Am Lindenhain',
  street: 'Am Lindenhain 7',
  postalCode: '00003',
  city: 'Musterhausen',
  federalState: 'DE-BW',
  note: null,
}
const house = {
  id: 'b-house',
  propertyId: school.id,
  areaId: sued.id,
  name: 'Schulhaus',
  kinds: '["school"]',
  yearBuilt: 1975,
}
const lift = {
  id: 'as-lift',
  propertyId: school.id,
  areaId: sued.id,
  buildingId: house.id,
  roomId: null,
  parentAssetId: null,
  kind: 'probe.elevator',
  number: 'AN-00044',
  name: 'Aufzug Schulhaus',
}

const everything = ['properties', 'buildings', 'floors', 'rooms', 'assets', 'attachments'] as const

const place: DefectEntry['place'] = {
  propertyId: school.id,
  propertyName: school.name,
  buildingId: house.id,
  buildingName: house.name,
  roomId: null,
  roomLabel: null,
  asset: { id: lift.id, number: lift.number, name: lift.name },
}

function defect(id: string, further: Partial<DefectEntry> = {}): DefectEntry {
  return {
    id: id as DefectEntry['id'],
    description: 'Notruf im Fahrkorb ohne Verbindung',
    defectClass: 'probe.severe',
    foundOn: '2026-10-04',
    dueOn: '2026-10-05',
    status: 'found',
    overdue: true,
    origin: { kind: 'hand' },
    place,
    workOrder: null,
    ...further,
  }
}

const late = defect('df-late')
const unclassed = defect('df-new', {
  description: 'Kratzgeräusch an der Schachttür',
  defectClass: null,
  dueOn: null,
  overdue: false,
  origin: { kind: 'activity', activityId: 'ac-1', activityKind: 'round', title: 'Rundgang' },
})
const remedied = defect('df-remedied', {
  description: 'Beleuchtung im Fahrkorb flackert',
  defectClass: 'probe.slight',
  dueOn: '2099-10-12',
  status: 'remedied',
  overdue: false,
  workOrder: {
    activityId: 'ac-order',
    number: 'AU-2026-0029',
    title: 'Beleuchtung tauschen',
    status: 'signed',
    performedOn: '2026-10-06',
  },
})

const choices: readonly DefectClassChoice[] = [
  { key: 'probe.slight', label: 'leicht', dueDays: 14 },
  { key: 'probe.severe', label: 'schwer', dueDays: null },
]

function register(defects: readonly DefectEntry[]): DefectRegister {
  return {
    total: defects.length,
    counts: { open: 4, overdue: 1, verified: 2 },
    more: false,
    defects,
  }
}

function reading(entry: DefectEntry, further: Partial<DefectReading> = {}): DefectReading {
  return {
    ...entry,
    areaId: sued.id as DefectReading['areaId'],
    checkedOn: null,
    checkNote: null,
    emptiedAt: null,
    classChoices: choices,
    ...further,
  }
}

let server: TestServer

function mount(
  at: string,
  answers: Readonly<Record<string, unknown>> = {},
  role: RoleKey = 'site_management',
  answerToWrite?: (write: Written) => { status: number; body: unknown },
  queries?: QueryClient,
) {
  const written = signedInOffice(role, [sued], { ...servingCatalogue(), ...answers }, answerToWrite)

  return { written, mounted: mountOffice(at, server, everything, queries) }
}

const caption = 'Mängel mit Anlage oder Ort, Klasse, Frist, Stand, Herkunft und Auftrag'

/** The four statuses of the page, each as it reads: reached or not, and its line. */
async function steps(): Promise<(string | null)[]> {
  const list = await screen.findByRole('list', { name: 'Stand des Mangels' })

  return within(list)
    .getAllByRole('listitem')
    .map((step) => step.textContent)
}

beforeEach(() => {
  localStorage.clear()
  onA('desktop')
  server = new TestServer()
  server.put('properties', school)
  server.put('buildings', house)
  server.put('assets', lift)
})

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
  focusManager.setFocused(undefined)
})

describe('the list "Mängel"', () => {
  it('names each defect, where it is, its class, its deadline, how far it is, where it comes from and its work order', async () => {
    const { mounted } = mount('/maengel', { '/defects': register([remedied, late, unclassed]) })

    await mounted
    // The words of the classes come with the catalogue of the device.
    await waitFor(() => {
      expect(rowsOf(caption)[0]?.[2]).toBe('leicht')
    })
    expect(rowsOf(caption)).toEqual([
      [
        'Beleuchtung im Fahrkorb flackert',
        'AN-00044 Aufzug SchulhausSchulzentrum Am Lindenhain, Schulhaus',
        'leicht',
        '12.10.2099',
        'Behoben',
        'von Hand, 04.10.2026',
        'AU-2026-0029',
      ],
      [
        'Notruf im Fahrkorb ohne Verbindung',
        'AN-00044 Aufzug SchulhausSchulzentrum Am Lindenhain, Schulhaus',
        // "schwer" makes an asset unsafe: the defect puts its asset out of service (#345).
        'schwerAnlage außer Betrieb',
        '05.10.2026über der Frist',
        'Festgestellt',
        'von Hand, 04.10.2026',
        'keiner',
      ],
      [
        'Kratzgeräusch an der Schachttür',
        'AN-00044 Aufzug SchulhausSchulzentrum Am Lindenhain, Schulhaus',
        'ohne Klasse',
        'keine',
        'Festgestellt',
        'Rundgang, 04.10.2026',
        'keiner',
      ],
    ])
    expect(screen.getByText('4 offen, 1 über ihrer Frist')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Über der Frist 1' })).toBeDefined()
  })

  it('asks the server for the list a chip and a filter name, and for the defects without a class', async () => {
    const { mounted } = mount('/maengel', {
      '/defects': register([remedied, late, unclassed]),
      '/defects?state=overdue': register([late]),
      '/defects?state=overdue&defectClass=none': register([]),
    })

    await mounted
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(3)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Über der Frist 1' }))
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(1)
    })
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'none' } })

    expect(
      await screen.findByText('Kein Mangel passt zu dem, wonach die Liste eingegrenzt ist.'),
    ).toBeDefined()
  })

  it('is narrowed to the building the Lagebild leads in with, says so, and lets go of it (#121)', async () => {
    const { mounted } = mount('/maengel?gebaeude=b-house', {
      '/defects?buildingId=b-house': register([late]),
      '/defects': register([remedied, late, unclassed]),
    })
    const { router } = await mounted

    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(1)
    })
    expect(screen.getByText(/Eingegrenzt auf das Gebäude „Schulhaus“/)).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Aufheben' }))
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(3)
    })
    expect(router.state.location.href).toBe('/maengel')
  })

  it('narrows the list to an area once the person has more than one', async () => {
    const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

    signedInOffice('management', [nord, sued], {
      ...servingCatalogue(),
      '/defects': register([remedied, late, unclassed]),
      [`/defects?areaId=${nord.id}`]: register([late]),
    })
    await mountOffice('/maengel', server, everything)
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(3)
    })
    fireEvent.change(screen.getByLabelText('Bereich'), { target: { value: nord.id } })
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(1)
    })
  })

  it('offers reporting one to every role, the Haustechnik included', async () => {
    const { mounted } = mount('/maengel', { '/defects': register([late]) }, 'technician')

    await mounted
    await untilTheRightsAreKnown()

    expect(await screen.findByRole('button', { name: 'Mangel melden' })).toBeDefined()
  })
})

describe('the page of a defect', () => {
  it('shows how far it is, what was found, where, its class, its deadline and its work order', async () => {
    const { mounted } = mount('/maengel/df-remedied', {
      '/defects/df-remedied': reading(remedied),
    })

    await mounted

    expect(await steps()).toEqual([
      'Festgestellt, erreicht04.10.2026, von Hand',
      'Beauftragt, erreichtAU-2026-0029',
      'Behoben, erreicht06.10.2026, aus dem Auftrag',
      'Nachgeprüft, noch nichtein eigener Schritt',
    ])
    expect(screen.getByText('12.10.2099, Vorgabe der Klasse: 14 Tage')).toBeDefined()
    expect(screen.getByText('AU-2026-0029 Beleuchtung tauschen')).toBeDefined()
  })

  it('lets whoever keeps defects check a remedied one again, and sends how it came out', async () => {
    const { written, mounted } = mount(
      '/maengel/df-remedied',
      { '/defects/df-remedied': reading(remedied) },
      'site_management',
      () => ({ status: 201, body: { id: 'df-remedied' } }),
    )

    await mounted
    fireEvent.change(await screen.findByLabelText('Bemerkung zur Nachprüfung'), {
      target: { value: 'Leuchte getauscht, brennt ruhig.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Nachgeprüft' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/defects/df-remedied/check',
          body: {
            outcome: 'verified',
            checkedOn: today(),
            note: 'Leuchte getauscht, brennt ruhig.',
          },
        },
      ])
    })
  })

  it('asks what was found before it sends that a defect is not set right', async () => {
    const { written, mounted } = mount(
      '/maengel/df-remedied',
      { '/defects/df-remedied': reading(remedied) },
      'site_management',
      () => ({ status: 201, body: { id: 'df-remedied' } }),
    )

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Nicht behoben' }))

    expect(await screen.findByText('Sagen Sie, was Sie vorgefunden haben.')).toBeDefined()
    expect(written).toEqual([])
  })

  it('offers checking again only for a remedied defect, and keeping it to nobody in the Haustechnik', async () => {
    const technician = mount(
      '/maengel/df-remedied',
      { '/defects/df-remedied': reading(remedied) },
      'technician',
    )

    await technician.mounted
    await untilTheRightsAreKnown()
    await steps()

    expect(screen.queryByRole('button', { name: 'Nachgeprüft' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).toBeNull()
  })

  it('names the circuit a value outside its limit was measured on, with the way to it (#350)', async () => {
    const onLift = { propertyId: school.id, areaId: sued.id, assetId: lift.id }

    server.put('distribution_boards', {
      id: 'b-hv',
      ...onLift,
      kind: 'main_distribution',
      designation: 'HV Halle 1',
      location: null,
      position: 0,
    })
    server.put('circuits', {
      id: 'c-f2',
      ...onLift,
      distributionBoardId: 'b-hv',
      boardSectionId: null,
      designation: 'F2',
      consumer: 'Steckdosen Nordwand',
      position: 1,
    })
    server.put('defects', {
      id: late.id,
      ...onLift,
      roomId: null,
      buildingId: house.id,
      description: late.description,
      defectClass: null,
      foundOn: '2026-10-01',
      dueOn: '2026-10-19',
      status: 'found',
      circuitId: 'c-f2',
    })
    signedInOffice('site_management', [sued], {
      ...servingCatalogue(),
      '/defects/df-late': reading(late),
    })
    await mountOffice('/maengel/df-late', server, [
      ...everything,
      'defects',
      'distribution_boards',
      'circuits',
    ])

    const link = await screen.findByRole('link', { name: 'F2 Steckdosen Nordwand' })

    expect(link.getAttribute('href')).toBe('/anlagen/as-lift/verteiler/b-hv/stromkreise/c-f2')
    expect(link.parentElement?.textContent).toBe('F2 Steckdosen Nordwand, HV Halle 1')
  })

  it('names no circuit for a defect found on none', async () => {
    const { mounted } = mount('/maengel/df-late', { '/defects/df-late': reading(late) })

    await mounted
    await steps()

    expect(screen.queryByText('Stromkreis')).toBeNull()
  })

  it('says what stays of one whose content went after its retention, and offers nothing (#412)', async () => {
    const { mounted } = mount('/maengel/df-remedied', {
      '/defects/df-remedied': reading(remedied, {
        description: 'Gelöscht nach Ablauf der Aufbewahrung.',
        emptiedAt: '2026-10-21T05:40:00.000Z',
      }),
    })

    await mounted
    await untilTheRightsAreKnown()
    await steps()

    expect(screen.getByText(defectWords.emptied('2026-10-21T05:40:00.000Z'))).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Nachgeprüft' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Fotos' })).toBeNull()
  })

  it('does not offer checking again before the defect is remedied', async () => {
    const { mounted } = mount('/maengel/df-late', { '/defects/df-late': reading(late) })

    await mounted
    await untilTheRightsAreKnown()
    await steps()

    expect(screen.queryByRole('button', { name: 'Nachgeprüft' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Bearbeiten' })).toBeDefined()
  })

  it('proposes the deadline of a class chosen while keeping it, and sends class and day without the description it left (#671)', async () => {
    const { written, mounted } = mount(
      '/maengel/df-new',
      { '/defects/df-new': reading(unclassed) },
      'site_management',
      () => ({ status: 200, body: { id: 'df-new' } }),
    )

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Klasse'), {
      target: { value: 'probe.slight' },
    })

    expect((screen.getByLabelText('Frist zur Beseitigung') as HTMLInputElement).value).toBe(
      '2026-10-18',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PATCH',
          path: '/defects/df-new',
          body: {
            defectClass: 'probe.slight',
            dueOn: '2026-10-18',
            classBefore: null,
            dueOnBefore: null,
          },
        },
      ])
    })
  })

  it.each([
    ['with a year half typed', '0026-10-04'],
    ['yet to come', '6002-10-04'],
  ] as const)('changes one whose day was kept %s (#748)', async (_words, foundOn) => {
    const { written, mounted } = mount(
      '/maengel/df-new',
      { '/defects/df-new': reading({ ...unclassed, foundOn }) },
      'site_management',
      () => ({ status: 200, body: { id: 'df-new' } }),
    )

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
    // Its class proposes no term in the year 26, and none in 6002.
    expect((screen.getByLabelText('Frist zur Beseitigung') as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PATCH',
          path: '/defects/df-new',
          body: { defectClass: 'probe.slight', dueOn: null, classBefore: null, dueOnBefore: null },
        },
      ])
    })
  })

  it('changes one whose term was kept with a year half typed, and asks about a term typed anew (#748)', async () => {
    const { written, mounted } = mount(
      '/maengel/df-new',
      {
        '/defects/df-new': reading({
          ...unclassed,
          foundOn: '0026-10-04',
          dueOn: '0026-10-18',
        }),
      },
      'site_management',
      () => ({ status: 200, body: { id: 'df-new' } }),
    )
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
    fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
      target: { value: '0026-10-19' },
    })
    save()
    expect(screen.getByLabelText('Frist zur Beseitigung').getAttribute('aria-invalid')).toBe('true')
    expect(written).toEqual([])

    // The class goes with its day, also with the one held.
    fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
      target: { value: '0026-10-18' },
    })
    save()
    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        {
          defectClass: 'probe.slight',
          dueOn: '0026-10-18',
          classBefore: null,
          dueOnBefore: '0026-10-18',
        },
      ])
    })
  })

  it('shows the class and the term somebody else decided since it opened, keeps what was typed, and saves from there (#755)', async () => {
    const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
    const message = 'Klasse oder Frist dieses Mangels hat inzwischen jemand anderes geändert.'
    const { written, mounted } = mount(
      '/maengel/df-new',
      { '/defects/df-new': held },
      'site_management',
      () => {
        if (held.dueOn === '2099-01-20') {
          return { status: 200, body: { id: 'df-new' } }
        }

        Object.assign(held, { defectClass: 'probe.severe', dueOn: '2099-01-20' })

        return { status: 409, body: { message } }
      },
    )
    const term = () => (screen.getByLabelText('Frist zur Beseitigung') as HTMLInputElement).value
    const chosen = () => (screen.getByLabelText('Klasse') as HTMLSelectElement).value
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText(/^Beschreibung/), { target: { value: 'Kratzt laut' } })
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
    fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
      target: { value: '2099-01-10' },
    })
    save()

    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(term()).toBe('2099-01-20')
    expect(chosen()).toBe('probe.severe')
    expect((screen.getByLabelText(/^Beschreibung/) as HTMLTextAreaElement).value).toBe(
      'Kratzt laut',
    )

    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
    fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
      target: { value: '2099-01-20' },
    })
    save()

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        {
          description: 'Kratzt laut',
          defectClass: 'probe.slight',
          dueOn: '2099-01-10',
          classBefore: null,
          dueOnBefore: '2099-01-10',
        },
        {
          description: 'Kratzt laut',
          defectClass: 'probe.slight',
          dueOn: '2099-01-20',
          classBefore: 'probe.severe',
          dueOnBefore: '2099-01-20',
        },
      ])
    })
  })

  it('keeps the class and the term chosen where the server only has no room for it now (#755)', async () => {
    const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
    const { written, mounted } = mount(
      '/maengel/df-new',
      { '/defects/df-new': held },
      'site_management',
      () => {
        // Somebody else has moved the term too, which this answer does not say.
        Object.assign(held, { dueOn: '2099-01-20' })

        return { status: 503, body: { message: 'Der Server ist gerade ausgelastet.' } }
      },
    )
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
    fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
      target: { value: '2099-01-15' },
    })
    save()

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Der Server ist gerade ausgelastet.',
    )
    save()
    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual(
        Array.from({ length: 2 }, () => ({
          defectClass: 'probe.slight',
          dueOn: '2099-01-15',
          classBefore: null,
          dueOnBefore: '2099-01-10',
        })),
      )
    })
  })

  describe('where the answer to a change got lost (#774)', () => {
    /** Chooses the slight class, whose answer gets lost, and then sets back what stood there. */
    async function setBack(stands: object) {
      const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': held },
        'site_management',
        () => {
          Object.assign(held, stands)

          return { status: 200, body: { id: 'df-new' } }
        },
      )
      const choose = (defectClass: string, dueOn: string) => {
        fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: defectClass } })
        fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
          target: { value: dueOn },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      }

      await mounted
      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
      answersGetLost()
      choose('probe.slight', '2099-01-15')
      await screen.findByRole('alert')
      choose('', '2099-01-10')

      return () => written.slice(1).map(({ body }) => body)
    }

    const back = { defectClass: null, dueOn: '2099-01-10' }

    it('sends a description set back', async () => {
      const held = reading({ ...unclassed })
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': held },
        undefined,
        () => ({
          status: 200,
          body: { id: 'df-new' },
        }),
      )
      const describeAs = (text: string) => {
        fireEvent.change(screen.getByLabelText(/^Beschreibung/), { target: { value: text } })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      }

      await mounted
      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
      answersGetLost()
      describeAs('Etwas anderes')
      await screen.findByRole('alert')
      describeAs(held.description)

      await waitFor(() => {
        expect(written.map(({ body }) => body)).toEqual([
          { description: 'Etwas anderes' },
          { description: held.description },
        ])
      })
    })

    it.each([
      ['what the server says', 403, 'Dafür fehlt das Recht.'],
      ['that it needs a connection', null, refusalFor({ reason: 'online_only' })],
      // The exchange asks for the sign in again, as it does after a change.
      ['that the session has run out', 401, 'Bitte neu anmelden.'],
    ])('stays open and says %s where the defect cannot be read', async (_case, status, said) => {
      const save = () => {
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      }
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': reading({ ...unclassed }) },
        undefined,
        () => ({ status: 200, body: { id: 'df-new' } }),
      )

      const { client } = await mounted

      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
      answersGetLost()
      fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
      save()
      await screen.findByRole('alert')

      const before = globalThis.fetch
      const exchanged = vi.spyOn(client, 'synchronise').mockResolvedValue()

      vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
        path.endsWith('/defects/df-new') && (init?.method ?? 'GET') === 'GET'
          ? status === null
            ? Promise.reject(new TypeError('Failed to fetch'))
            : Promise.resolve(
                new Response(JSON.stringify({ message: said }), {
                  status,
                  headers: { 'content-type': 'application/json' },
                }),
              )
          : before(path, init),
      )
      fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: '' } })
      save()

      await waitFor(() => {
        expect(screen.getByRole('alert').textContent).toBe(said)
      })
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Speichern' }).disabled).toBe(
        false,
      )
      expect(written).toHaveLength(1)
      expect(exchanged).toHaveBeenCalledTimes(status === 401 ? 1 : 0)
    })

    it('shows what somebody else decided again after what came through', async () => {
      const first = { defectClass: null, dueOn: '2099-01-10' }
      const held = { ...reading({ ...unclassed, ...first }) }
      const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      let tries = 0
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': held },
        'site_management',
        () => {
          tries += 1

          // The first comes through, and somebody takes it back before the second.
          Object.assign(
            held,
            tries === 1 ? { defectClass: 'probe.slight', dueOn: '2099-01-15' } : first,
          )

          return tries === 1
            ? { status: 200, body: { id: 'df-new' } }
            : { status: 409, body: { message: 'Inzwischen anders entschieden.' } }
        },
        queries,
      )
      const due = () => screen.getByLabelText<HTMLInputElement>('Frist zur Beseitigung')
      const save = () => {
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      }

      await mounted
      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

      const reached = globalThis.fetch

      answersGetLost()
      fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
      fireEvent.change(due(), { target: { value: '2099-01-15' } })
      save()
      await screen.findByRole('alert')
      vi.stubGlobal('fetch', reached)
      queries.setQueryData(['assets', 'a list'], [])
      queries.setQueryData(['defects', 'register', 'a list'], [])
      fireEvent.change(due(), { target: { value: '2099-01-20' } })
      save()
      expect(await screen.findByText('Inzwischen anders entschieden.')).toBeDefined()
      expect(written[1]?.body).toMatchObject({
        dueOn: '2099-01-20',
        classBefore: 'probe.slight',
        dueOnBefore: '2099-01-15',
      })
      expect(due().value).toBe('2099-01-10')
      expect(screen.getByLabelText<HTMLSelectElement>('Klasse').value).toBe('')
      // The lists hear of what came through, although the second was refused.
      await waitFor(() => {
        expect(queries.getQueryState(['assets', 'a list'])?.isInvalidated).toBe(true)
        expect(queries.getQueryState(['defects', 'register', 'a list'])?.isInvalidated).toBe(true)
      })
    })

    it.each([
      [
        'over what came through',
        { defectClass: 'probe.slight', dueOn: '2099-01-15' },
        [{ ...back, classBefore: 'probe.slight', dueOnBefore: '2099-01-15' }],
      ],
      [
        'for the server to refuse, where the term became another one',
        { defectClass: 'probe.slight', dueOn: '2099-01-30' },
        [{ ...back, classBefore: null, dueOnBefore: '2099-01-10' }],
      ],
      // The change may still be on its way there.
      [
        'also where nothing came through yet',
        {},
        [{ ...back, classBefore: null, dueOnBefore: '2099-01-10' }],
      ],
    ])('sends the class and the term set back %s', async (_case, stands, sent) => {
      const written = await setBack(stands)

      await waitFor(() => {
        expect(written()).toEqual(sent)
      })
    })

    it.each([
      ['the first', { defectClass: 'probe.slight', dueOn: '2099-01-15' }],
      ['the second', { defectClass: 'probe.slight', dueOn: '2099-01-20' }],
    ])('takes %s of two lost changes for its own, and sends over it', async (_, came) => {
      const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': held },
        'site_management',
        () => ({ status: 200, body: { id: 'df-new' } }),
      )
      const choose = async (defectClass: string, dueOn: string, times: number) => {
        fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: defectClass } })
        fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
          target: { value: dueOn },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        await waitFor(() => {
          expect(written).toHaveLength(times)
        })
      }

      await mounted
      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

      const reached = globalThis.fetch
      const enabled = () =>
        waitFor(() => {
          expect(screen.getByRole('button', { name: 'Speichern' })).toHaveProperty(
            'disabled',
            false,
          )
        })

      answersGetLost()
      await choose('probe.slight', '2099-01-15', 1)
      await enabled()
      await choose('probe.slight', '2099-01-20', 2)
      await enabled()
      vi.stubGlobal('fetch', reached)
      Object.assign(held, came)
      await choose('', '2099-01-10', 3)
      expect(written[2]?.body).toEqual({
        ...back,
        classBefore: came.defectClass,
        dueOnBefore: came.dueOn,
      })
    })

    it('sends what stands there already while a later lost change may still be on its way', async () => {
      const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': held },
        'site_management',
        () => ({ status: 200, body: { id: 'df-new' } }),
      )
      const due = async (dueOn: string, times: number) => {
        fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
        fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
          target: { value: dueOn },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        await waitFor(() => {
          expect(written).toHaveLength(times)
        })
      }

      await mounted
      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

      const reached = globalThis.fetch

      answersGetLost()
      await due('2099-01-15', 1)
      await screen.findByRole('alert')
      await due('2099-01-20', 2)
      await screen.findByRole('alert')
      vi.stubGlobal('fetch', reached)
      // Only the first came through yet, and it is what somebody goes back to.
      Object.assign(held, { defectClass: 'probe.slight', dueOn: '2099-01-15' })
      await due('2099-01-15', 3)
      expect(written[2]?.body).toEqual({
        defectClass: 'probe.slight',
        dueOn: '2099-01-15',
        classBefore: 'probe.slight',
        dueOnBefore: '2099-01-15',
      })
    })

    it('sends once more what was set back, where that got lost too and the old one still stands', async () => {
      const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': held },
        'site_management',
        () => ({ status: 200, body: { id: 'df-new' } }),
      )
      const press = async (times: number) => {
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        await waitFor(() => {
          expect(written).toHaveLength(times)
        })
      }
      const choose = (defectClass: string, dueOn: string) => {
        fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: defectClass } })
        fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
          target: { value: dueOn },
        })
      }

      await mounted
      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

      const reached = globalThis.fetch

      answersGetLost()
      choose('probe.slight', '2099-01-15')
      await press(1)
      await screen.findByRole('alert')
      choose('', '2099-01-10')
      await press(2)
      await screen.findByRole('alert')
      vi.stubGlobal('fetch', reached)
      await press(3)

      const setBackTo = { ...back, classBefore: null, dueOnBefore: '2099-01-10' }

      expect(written.slice(1).map(({ body }) => body)).toEqual([setBackTo, setBackTo])
    })

    it.each([
      ['refused for good', 403, 'Das darfst du gerade nicht.'],
      ['held against the first', 409, 'Inzwischen anders entschieden.'],
    ])(
      'sends over the second of two lost ones that comes through after a third was %s',
      async (_, status, message) => {
        const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
        const first = { defectClass: 'probe.slight', dueOn: '2099-01-15' }
        const second = { defectClass: 'probe.slight', dueOn: '2099-01-20' }
        const { written, mounted } = mount(
          '/maengel/df-new',
          { '/defects/df-new': held },
          'site_management',
          () => {
            if (written.length !== 3) {
              return { status: 200, body: { id: 'df-new' } }
            }

            if (status === 409) {
              Object.assign(held, first)
            }

            return { status, body: { message } }
          },
        )
        const save = async (dueOn: string, times: number) => {
          fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
          fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
            target: { value: dueOn },
          })
          fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
          await waitFor(() => {
            expect(written).toHaveLength(times)
          })
        }

        await mounted
        fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

        const reached = globalThis.fetch

        answersGetLost()
        await save(first.dueOn, 1)
        await screen.findByRole('alert')
        await save(second.dueOn, 2)
        await screen.findByRole('alert')
        vi.stubGlobal('fetch', reached)

        // With 403 it is read before the third goes out, with 409 only behind it.
        if (status === 403) {
          Object.assign(held, first)
        }

        await save(first.dueOn, 3)
        await screen.findByText(message)
        Object.assign(held, second)
        await save(first.dueOn, 4)
        expect(written[3]?.body).toEqual({
          ...first,
          classBefore: second.defectClass,
          dueOnBefore: second.dueOn,
        })
      },
    )

    it('shows a change that came through only after it was read what stands there', async () => {
      const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const held = { ...reading({ ...unclassed, dueOn: '2099-01-10' }) }
      let tries = 0
      const { written, mounted } = mount(
        '/maengel/df-new',
        { '/defects/df-new': held },
        'site_management',
        () => {
          tries += 1

          if (tries === 1) {
            return { status: 200, body: { id: 'df-new' } }
          }

          // The server took the lost one first, and holds this one against it.
          Object.assign(held, { defectClass: 'probe.slight', dueOn: '2099-01-15' })

          return { status: 409, body: { message: 'Inzwischen anders entschieden.' } }
        },
        queries,
      )
      const choose = (defectClass: string, dueOn: string) => {
        fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: defectClass } })
        fireEvent.change(screen.getByLabelText('Frist zur Beseitigung'), {
          target: { value: dueOn },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      }

      queries.setQueryData(['assets', 'a list'], [])
      queries.setQueryData(['defects', 'register', 'a list'], [])
      await mounted
      fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

      const reached = globalThis.fetch

      answersGetLost()
      choose('probe.slight', '2099-01-15')
      await screen.findByRole('alert')
      vi.stubGlobal('fetch', reached)
      choose('', '2099-01-10')
      expect(await screen.findByText('Inzwischen anders entschieden.')).toBeDefined()
      expect(written[1]?.body).toEqual({ ...back, classBefore: null, dueOnBefore: '2099-01-10' })
      expect(screen.getByLabelText<HTMLSelectElement>('Klasse').value).toBe('probe.slight')
      expect(screen.getByLabelText<HTMLInputElement>('Frist zur Beseitigung').value).toBe(
        '2099-01-15',
      )
      // The lists show the one from before, and nothing else tells them.
      await waitFor(() => {
        expect(queries.getQueryState(['assets', 'a list'])?.isInvalidated).toBe(true)
        expect(queries.getQueryState(['defects', 'register', 'a list'])?.isInvalidated).toBe(true)
      })
    })
  })

  it('says so without a connection, and is saved with the next try (#755)', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let reached = false
    const { written, mounted } = mount(
      '/maengel/df-new',
      { '/defects/df-new': reading(unclassed) },
      'site_management',
      () => {
        if (!reached) {
          throw new TypeError('Failed to fetch')
        }

        return { status: 200, body: { id: 'df-new' } }
      },
      queries,
    )

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
    onlineManager.setOnline(false)
    // Coming back to the window asks for the defect again, which waits for the
    // connection. The dialog does not.
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => {
      expect(queries.getQueryState(['defects', 'page', 'df-new'])?.fetchStatus).toBe('paused')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(await screen.findByRole('alert')).toBeDefined()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Speichern' })).toHaveProperty('disabled', false)
    })
    expect((screen.getByLabelText('Klasse') as HTMLSelectElement).value).toBe('probe.slight')

    reached = true
    onlineManager.setOnline(true)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull()
    })
    expect(written.map(({ body }) => body)).toEqual(
      Array.from({ length: 2 }, () => ({
        defectClass: 'probe.slight',
        dueOn: '2026-10-18',
        classBefore: null,
        dueOnBefore: null,
      })),
    )
  })

  it('sends only the description where nothing else changed, and nothing where nothing did (#671)', async () => {
    const { written, mounted } = mount(
      '/maengel/df-new',
      { '/defects/df-new': reading(unclassed) },
      'site_management',
      () => ({ status: 200, body: { id: 'df-new' } }),
    )

    await mounted
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull()
    })
    expect(written).toEqual([])

    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText(/^Beschreibung/), {
      target: { value: 'Kratzgeräusch an der Schachttür, auch nachts' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PATCH',
          path: '/defects/df-new',
          body: { description: 'Kratzgeräusch an der Schachttür, auch nachts' },
        },
      ])
    })
  })
})

describe('reporting a defect by hand', () => {
  it('sends what was found at the asset the way here came from, without class and deadline from the Haustechnik', async () => {
    const { written, mounted } = mount('/maengel/neu?anlage=as-lift', {}, 'technician', () => ({
      status: 201,
      body: { id: 'df-made' },
    }))

    await mounted
    await untilTheRightsAreKnown()
    fireEvent.change(await screen.findByLabelText(/Beschreibung/), {
      target: { value: 'Schachttür schließt nicht ganz' },
    })

    expect(screen.queryByLabelText('Klasse')).toBeNull()
    expect(screen.queryByLabelText('Frist zur Beseitigung')).toBeNull()
    expect(screen.getByText('Klasse und Frist vergibt, wer Mängel führt.')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Mangel melden' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/defects',
          body: {
            assetId: 'as-lift',
            description: 'Schachttür schließt nicht ganz',
            foundOn: today(),
          },
        },
      ])
    })
  })

  it('takes class and deadline from whoever keeps defects, the deadline proposed by the class', async () => {
    const { written, mounted } = mount(
      '/maengel/neu?anlage=as-lift',
      { '/defects/classes': choices },
      'site_management',
      () => ({ status: 201, body: { id: 'df-made' } }),
    )

    await mounted
    fireEvent.change(await screen.findByLabelText(/Beschreibung/), {
      target: { value: 'Notrufknopf ohne Funktion' },
    })
    await screen.findByRole('option', { name: 'leicht' })
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'probe.slight' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mangel melden' }))

    await waitFor(() => {
      expect(written[0]?.body).toEqual({
        assetId: 'as-lift',
        description: 'Notrufknopf ohne Funktion',
        foundOn: today(),
        defectClass: 'probe.slight',
        dueOn: (written[0]?.body as { dueOn: string }).dueOn,
      })
    })
    expect((written[0]?.body as { dueOn: string }).dueOn > today()).toBe(true)
  })

  it('sends nothing without a description', async () => {
    const { written, mounted } = mount('/maengel/neu?anlage=as-lift', {}, 'technician')

    await mounted
    await untilTheRightsAreKnown()
    fireEvent.click(await screen.findByRole('button', { name: 'Mangel melden' }))

    expect(await screen.findByText('Die Beschreibung fehlt.')).toBeDefined()
    expect(written).toEqual([])
  })

  it('offers as its place only a property whose area the person holds, and the buildings of the others all the same (#310)', async () => {
    const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

    server.put('properties', { ...school, id: 'p-yard', areaId: nord.id, name: 'Werkhof Nord' })

    const { mounted } = mount('/maengel/neu', { '/areas': [nord] })
    const offered = (name: string) =>
      within(screen.getByRole('combobox', { name }))
        .getAllByRole('option')
        .map((option) => option.textContent)

    await mounted
    await untilTheRightsAreKnown()
    fireEvent.click(await screen.findByRole('radio', { name: 'Gebäude' }))
    await waitFor(() => {
      expect(offered('Gebäude')).toContain('Schulhaus, Schulzentrum Am Lindenhain')
    })

    fireEvent.click(screen.getByRole('radio', { name: 'Liegenschaft' }))
    await waitFor(() => {
      expect(offered('Liegenschaft')).toEqual(['Bitte wählen', 'Werkhof Nord'])
    })
  })
})

describe('the defaults of the classes', () => {
  it('are set by the Leitung, a class at a time', async () => {
    const { written, mounted } = mount(
      '/einstellungen/maengelklassen',
      {
        '/settings/defect-classes': [
          {
            key: 'allgemein.minor',
            label: 'gering',
            unsafe: false,
            packageName: 'allgemein',
            packageTitle: 'Allgemein',
            dueDays: null,
          },
        ],
      },
      'management',
      () => ({ status: 200, body: { dueDays: 30 } }),
    )

    await mounted

    const field = await screen.findByLabelText('Vorgabe der Frist für gering in Tagen')

    fireEvent.change(field, { target: { value: '30' } })
    fireEvent.click(within(field.closest('form') as HTMLElement).getByRole('button'))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PUT',
          path: '/settings/defect-classes/allgemein.minor',
          body: { dueDays: 30 },
        },
      ])
    })
  })
})

describe('the navigation', () => {
  it('counts the defects over their deadline beside "Mängel"', async () => {
    const { mounted } = mount('/maengel', {
      '/defects': register([late]),
      '/defects/summary': { open: 4, overdue: 2 },
    })

    await mounted

    expect(
      await within(screen.getByRole('navigation', { name: 'Hauptbereiche' })).findByText('2'),
    ).toBeDefined()
  })
})

describe('the list "Mängel" as a table (#236)', () => {
  it('is asked for with the list a chip names and what the filter narrows it by', async () => {
    const { mounted } = mount('/maengel', {
      '/defects': register([remedied, late, unclassed]),
      '/defects?state=overdue': register([late]),
      '/defects?state=overdue&defectClass=none': register([]),
    })

    await mounted
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(3)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Über der Frist 1' }))
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(1)
    })
    fireEvent.change(screen.getByLabelText('Klasse'), { target: { value: 'none' } })
    await screen.findByText('Kein Mangel passt zu dem, wonach die Liste eingegrenzt ist.')

    // After the answers of the test, which it hands every other request to.
    const tables = servingTables()

    fireEvent.click(screen.getByRole('button', { name: 'Als Tabelle' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }))

    await waitFor(() => {
      expect(tables.asked).toEqual(['/defects/table?state=overdue&defectClass=none&format=xlsx'])
    })
  })
})

describe('the report of the defects (#345)', () => {
  it('is asked for as a PDF with the list a chip names and what the filter narrows it by, and opened', async () => {
    const { mounted } = mount('/maengel', {
      '/defects': register([remedied, late, unclassed]),
      '/defects?state=overdue': register([late]),
    })

    await mounted
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(3)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Über der Frist 1' }))
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(1)
    })

    // After the answers of the test, which it hands every other request to.
    const pdf = servingPdf()

    fireEvent.click(screen.getByRole('button', { name: 'Mängelbericht' }))

    await waitFor(() => {
      expect(pdf.saved).toHaveLength(1)
    })
    expect(pdf.asked).toEqual(['/defects/report/pdf?state=overdue'])
  })

  it('says why there is none where the instance makes no PDF', async () => {
    const { mounted } = mount('/maengel', { '/defects': register([late]) })

    await mounted
    await waitFor(() => {
      expect(rowsOf(caption)).toHaveLength(1)
    })

    const pdf = servingPdf('Auf dieser Instanz ist kein Dienst eingerichtet, der PDFs erzeugt.')

    fireEvent.click(screen.getByRole('button', { name: 'Mängelbericht' }))

    expect(
      await screen.findByText('Auf dieser Instanz ist kein Dienst eingerichtet, der PDFs erzeugt.'),
    ).toBeTruthy()
    expect(pdf.saved).toEqual([])
  })
})

describe('the classes of defects as a table (#236)', () => {
  it('are asked for as the settings list them', async () => {
    const { mounted } = mount(
      '/einstellungen/maengelklassen',
      {
        '/settings/defect-classes': [
          {
            key: 'allgemein.minor',
            label: 'gering',
            unsafe: false,
            packageName: 'allgemein',
            packageTitle: 'Allgemein',
            dueDays: null,
          },
        ],
      },
      'management',
    )

    await mounted
    await screen.findByLabelText('Vorgabe der Frist für gering in Tagen')

    // After the answers of the test, which it hands every other request to.
    const tables = servingTables()

    fireEvent.click(screen.getByRole('button', { name: 'Als Tabelle' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'CSV (.csv)' }))

    await waitFor(() => {
      expect(tables.asked).toEqual(['/settings/defect-classes/table?format=csv'])
    })
  })
})
