import type {
  ActivityCandidates,
  ActivityDetails,
  ActivityEntry,
  ActivityList,
  RoleKey,
} from '@opengewerk/haustechnik-domain'
import { accountQuery, QueryProvider } from '@opengewerk/platform-web/session'
import { TestServer } from '@opengewerk/platform-web/testing'
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { servingCatalogue } from '../../app/test-catalogue.js'
import {
  answeringNow,
  answersGetLost,
  changedElsewhere,
  mountOffice,
  type NamedArea,
  onA,
  rowsOf,
  servingTables,
  signedInOffice,
  untilTheRightsAreKnown,
  type Written,
} from '../test-office.js'
import { activityWords } from './activities.js'

/**
 * "Prüfungen" in the office (#105, 4.4 of the concept): the inspections and
 * the maintenance that came of the due days, asked of the server a page at a
 * time and narrowed there; the page of one with the duties it is to meet;
 * and its plan, which whoever plans and hands out work changes while it is
 * open and nobody else; and closing one with the reason (#183).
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
const light = {
  id: 'as-light',
  propertyId: school.id,
  areaId: sued.id,
  buildingId: house.id,
  roomId: null,
  parentAssetId: null,
  kind: 'probe.elevator',
  number: 'AN-00044',
  name: 'Sicherheitsbeleuchtung Schulhaus',
}

const everything = ['properties', 'buildings', 'floors', 'rooms', 'assets'] as const

/** The first page of what is still to be done, narrowed by nothing, as the list asks for it. */
const firstPage = '/activities?offset=0&limit=50'

function activity(id: string, further: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: id as ActivityEntry['id'],
    kind: 'inspection',
    title: 'Prüfung der Sicherheitsbeleuchtung',
    status: 'open',
    dueOn: '2099-10-12',
    propertyId: school.id as ActivityEntry['propertyId'],
    areaId: sued.id as ActivityEntry['areaId'],
    buildingId: null,
    roomId: null,
    assetId: light.id as ActivityEntry['assetId'],
    responsible: { userId: 'u-roth', name: 'Dennis Roth' },
    performer: 'own_staff',
    performerPerson: { userId: 'u-wendt', name: 'Tobias Wendt' },
    contractorNote: null,
    contractorId: null,
    ...further,
  }
}

const own = activity('ac-own')
const late = activity('ac-late', {
  title: 'Prüfung der Feuerlöscher',
  dueOn: '2020-09-30',
  assetId: null,
  buildingId: house.id as ActivityEntry['buildingId'],
  performer: 'contractor',
  performerPerson: null,
  contractorNote: 'Brandschutz Beispiel GmbH',
})
const nobodys = activity('ac-nobody', {
  kind: 'maintenance',
  title: 'Wartung der Brandmeldeanlage',
  dueOn: '2099-10-20',
  assetId: null,
  performer: null,
  performerPerson: null,
  responsible: null,
})

function page(activities: readonly ActivityEntry[], total = activities.length): ActivityList {
  return { activities, total, more: false }
}

function details(entry: ActivityEntry, further: Partial<ActivityDetails> = {}): ActivityDetails {
  return {
    ...entry,
    createdAt: '2026-09-12T06:00:00.000Z',
    performedOn: null,
    closingReason: null,
    duties: [
      {
        id: 'ad-1' as ActivityDetails['duties'][number]['id'],
        dutyId: 'd-light' as ActivityDetails['duties'][number]['dutyId'],
        title: 'Prüfung der Sicherheitsbeleuchtung',
        source: 'DIN EN 50172',
        interval: { months: 12 },
        state: 'due',
        appointment: '2099-10-12',
        lastMetOn: '2025-10-12',
        qualification: 'skilled_person',
        qualificationKind: null,
        takesReport: true,
        result: null,
        resultReason: null,
      },
    ],
    shell: null,
    ...further,
  }
}

const candidates: ActivityCandidates = {
  responsible: [
    { userId: 'u-roth', name: 'Dennis Roth' },
    { userId: 'u-lindner', name: 'Petra Lindner' },
  ],
  performers: [
    { userId: 'u-roth', name: 'Dennis Roth' },
    { userId: 'u-wendt', name: 'Tobias Wendt' },
    { userId: 'u-yilmaz', name: 'Murat Yilmaz' },
  ],
}

let server: TestServer

function mount(
  at: string,
  answers: Readonly<Record<string, unknown>> = {},
  role: RoleKey = 'site_management',
  answerToWrite?: (write: Written) => { status: number; body: unknown },
) {
  const written = signedInOffice(role, [sued], { ...servingCatalogue(), ...answers }, answerToWrite)

  return { written, mounted: mountOffice(at, server, everything) }
}

beforeEach(() => {
  localStorage.clear()
  onA('desktop')
  server = new TestServer()
  server.put('properties', school)
  server.put('buildings', house)
  server.put('assets', light)
})

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
  focusManager.setFocused(undefined)
})

describe('the list "Prüfungen"', () => {
  it('names the due day, the activity, where it is, who answers, who performs and how far it is', async () => {
    const { mounted } = mount('/pruefungen', { [firstPage]: page([late, own, nobodys], 14) })

    await mounted
    await waitFor(() => {
      expect(
        rowsOf('Prüfungen und Wartungen mit Fälligkeit, Anlage oder Ort, Zuständigkeit und Stand'),
      ).toHaveLength(3)
    })
    expect(
      rowsOf('Prüfungen und Wartungen mit Fälligkeit, Anlage oder Ort, Zuständigkeit und Stand'),
    ).toEqual([
      [
        '30.09.2020überfällig',
        'Prüfung der FeuerlöscherPrüfung',
        'SchulhausSchulzentrum Am Lindenhain',
        'Dennis Roth',
        'Brandschutz Beispiel GmbHFremdfirma',
        'Offen',
      ],
      [
        '12.10.2099',
        'Prüfung der SicherheitsbeleuchtungPrüfung',
        'AN-00044 Sicherheitsbeleuchtung SchulhausSchulzentrum Am Lindenhain, Schulhaus',
        'Dennis Roth',
        'Tobias Wendt',
        'Offen',
      ],
      [
        '20.10.2099',
        'Wartung der BrandmeldeanlageWartung',
        'Schulzentrum Am LindenhainLiegenschaft',
        'noch niemand',
        'noch niemand',
        'Offen',
      ],
    ])
    expect(
      screen.getByRole('link', { name: 'Prüfung der Sicherheitsbeleuchtung' }).getAttribute('href'),
    ).toBe('/pruefungen/ac-own')
    expect(screen.getByText('14 offen')).toBeTruthy()
    expect(screen.getByText('3 von 14')).toBeTruthy()
  })

  it('asks the server for what is done, for a kind and for a property', async () => {
    const { mounted } = mount('/pruefungen', {
      [firstPage]: page([own]),
      '/activities?state=done&offset=0&limit=50': page([nobodys]),
      '/activities?state=done&kind=maintenance&offset=0&limit=50': page([]),
      '/activities?state=done&kind=maintenance&property=p-school&offset=0&limit=50': page([]),
    })

    await mounted
    await screen.findByRole('link', { name: 'Prüfung der Sicherheitsbeleuchtung' })
    fireEvent.click(screen.getByRole('button', { name: 'Erledigt' }))
    await screen.findByRole('link', { name: 'Wartung der Brandmeldeanlage' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Art' }), {
      target: { value: 'maintenance' },
    })
    await screen.findByText(
      'Keine Prüfung und keine Wartung passt zu dem, wonach die Liste eingegrenzt ist.',
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Liegenschaft' }), {
      target: { value: 'p-school' },
    })

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Liegenschaft' })).toHaveProperty(
        'value',
        'p-school',
      )
    })
  })
})

describe('the list "Bericht fehlt" and an area (#122)', () => {
  it('asks the server for the reports missing in an area, and shows what the list is narrowed to', async () => {
    const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

    signedInOffice('management', [nord, sued], {
      ...servingCatalogue(),
      '/activities?state=report_missing&area=a-nord&offset=0&limit=50': page([late], 1),
      '/activities?state=report_missing&offset=0&limit=50': page([late, own], 2),
    })

    const { router } = await mountOffice(
      '/pruefungen?stand=report_missing&bereich=a-nord',
      server,
      everything,
    )

    await screen.findByRole('link', { name: 'Prüfung der Feuerlöscher' })
    expect(screen.getByText('1 ohne Bericht')).toBeTruthy()
    expect(
      within(screen.getByRole('group', { name: 'Stand' }))
        .getAllByRole('button')
        .map(
          (chip) =>
            `${chip.textContent}${chip.getAttribute('aria-pressed') === 'true' ? ' *' : ''}`,
        ),
    ).toEqual(['Offen', 'Bericht fehlt *', 'Erledigt', 'Nicht durchgeführt', 'Alle'])
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Bereich' })).toHaveProperty('value', 'a-nord')
    })

    fireEvent.change(screen.getByRole('combobox', { name: 'Bereich' }), { target: { value: '' } })
    await screen.findByText('2 ohne Bericht')
    expect(router.state.location.href).toBe('/pruefungen?stand=report_missing')
  })

  it('offers no area to somebody who sees one', async () => {
    const { mounted } = mount('/pruefungen', { [firstPage]: page([own]) })

    await mounted
    await screen.findByRole('link', { name: 'Prüfung der Sicherheitsbeleuchtung' })

    expect(screen.queryByRole('combobox', { name: 'Bereich' })).toBeNull()
  })
})

describe('the page of an activity', () => {
  it('shows the duties it is to meet with their state, and where it came from', async () => {
    const { mounted } = mount('/pruefungen/ac-own', {
      '/activities/ac-own': details(own),
      '/activities/ac-own/candidates': candidates,
    })

    await mounted
    await screen.findByRole('heading', { level: 1, name: 'Prüfung der Sicherheitsbeleuchtung' })

    expect(rowsOf('Pflichten dieses Vorgangs')).toEqual([
      [
        'Prüfung der SicherheitsbeleuchtungDIN EN 50172 · 12 Monate',
        'AN-00044 Sicherheitsbeleuchtung SchulhausSchulzentrum Am Lindenhain, Schulhaus',
        '12.10.2099',
        'Fällig',
        'noch keines',
      ],
    ])
    expect(screen.getByText('am 12.09.2026')).toBeTruthy()
    expect(screen.getByText('Fachkraft')).toBeTruthy()
    expect(screen.getByText('12.10.2025')).toBeTruthy()
  })

  it('shows what stays of one emptied with its last evidence, whatever its kind, and offers nothing (#409)', async () => {
    const [line] = details(own).duties
    const { mounted } = mount(
      '/pruefungen/ac-own',
      {
        '/activities/ac-own': details(
          {
            ...own,
            kind: 'work_order',
            title: 'Gelöscht nach Ablauf der Aufbewahrung',
            responsible: null,
            performerPerson: null,
            emptied: true,
          },
          {
            performedOn: '2016-06-20',
            duties: line === undefined ? [] : [{ ...line, result: 'without_defects' }],
            shell: {
              at: '2026-10-17T07:30:00.000Z',
              evidence: [{ id: 'ev-48' as never, number: 'NW-2016-00048' }],
              orderNumber: 'A-2016-0012',
            },
          },
        ),
      },
      'management',
    )

    await mounted
    await screen.findByRole('heading', { level: 1, name: 'Arbeitsauftrag A-2016-0012' })

    expect(screen.getByText(activityWords.emptied('2026-10-17T07:30:00.000Z'))).toBeTruthy()
    expect(screen.getByRole('link', { name: 'NW-2016-00048' })).toBeTruthy()
    expect(screen.getByText('20.06.2016')).toBeTruthy()
    expect(rowsOf('Pflichten dieses Vorgangs')).toEqual([
      ['Prüfung der SicherheitsbeleuchtungDIN EN 50172', 'Ohne Mangel'],
    ])
    await untilTheRightsAreKnown()
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Nicht durchgeführt' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bericht eintragen' })).toBeNull()
  })

  it('says when the activity is not there for this access', async () => {
    const { mounted } = mount('/pruefungen/ac-gone')

    await mounted
    await screen.findByText(
      'Diesen Vorgang gibt es nicht, oder er liegt außerhalb dessen, was dieser Zugang sieht.',
    )
  })
})

describe('the plan of an activity', () => {
  it('sends who answers for it, who performs it and the day, for whoever plans', async () => {
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': details(own), '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: details(own) }),
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    fireEvent.change(screen.getByRole('combobox', { name: 'Verantwortlich' }), {
      target: { value: 'u-lindner' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })
    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PUT',
          path: '/activities/ac-own/plan',
          body: {
            responsibleUserId: 'u-lindner',
            performer: 'own_staff',
            performerUserId: 'u-yilmaz',
            contractorNote: null,
            contractorId: null,
            handedOnFrom: 'u-wendt',
            dueOn: '2099-11-02',
          },
        },
      ])
    })
  })

  it('names a contractor out of the list instead of a person when a contractor performs it', async () => {
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      {
        '/activities/ac-own': details(own),
        '/activities/ac-own/candidates': candidates,
        // The firms of the operator (#328).
        '/contractors': [{ id: 'c-licht', name: 'Licht Beispiel GmbH', services: ['440'] }],
      },
      'site_management',
      () => ({ status: 200, body: details(own) }),
    )

    await mounted
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.click(screen.getByRole('radio', { name: 'Fremde Durchführung' }))
    await screen.findByRole('option', { name: 'Licht Beispiel GmbH' })
    fireEvent.change(screen.getByLabelText('Fremdfirma'), { target: { value: 'c-licht' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        {
          performer: 'contractor',
          performerUserId: null,
          contractorNote: null,
          contractorId: 'c-licht',
          handedOnFrom: 'u-wendt',
        },
      ])
    })
  })

  it('is offered for one begun, with who carries it out as a whole settled (#731)', async () => {
    const begun = { ...own, status: 'started' as const }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': details(begun), '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: details(begun) }),
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const duties = within(screen.getByRole('table', { name: 'Pflichten dieses Vorgangs' }))

    expect(duties.getByText('noch keines')).toBeTruthy()
    expect(screen.getByText(/Was vor Ort schon eingetragen ist, bleibt am Vorgang/)).toBeTruthy()
    expect(
      screen.getByRole('radio', { name: 'Fremde Durchführung' }).closest('fieldset')?.disabled,
    ).toBe(true)

    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        {
          performer: 'own_staff',
          performerUserId: 'u-yilmaz',
          contractorNote: null,
          contractorId: null,
          handedOnFrom: 'u-wendt',
        },
      ])
    })
  })

  it('sends what is set back after an answer that got lost, and not once that is answered (#774)', async () => {
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': details(own), '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: details(own) }),
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const fields = () =>
      [
        screen.getByRole('combobox', { name: 'Verantwortlich' }),
        screen.getByRole('combobox', { name: 'Ausführend' }),
        screen.getByLabelText('Fällig am'),
      ] as HTMLInputElement[]
    const stood = fields().map(({ value }) => value)
    const save = async (values: readonly string[], times: number) => {
      values.forEach((value, at) => {
        fireEvent.change(fields()[at]!, { target: { value } })
      })
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => {
        expect(written).toHaveLength(times)
      })
    }
    const reached = globalThis.fetch

    answersGetLost()
    await save(['u-lindner', 'u-yilmaz', '2099-11-02'], 1)
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    await save(stood, 2)
    await screen.findByText('Gespeichert.')

    const [responsible, performer, dueOn] = stood

    expect(written[1]?.body).toEqual({
      responsibleUserId: responsible === '' ? null : responsible,
      performer: 'own_staff',
      performerUserId: performer,
      contractorNote: null,
      contractorId: null,
      // Asked of whoever the page names, as it was before.
      handedOnFrom: 'u-wendt',
      dueOn: dueOn === '' ? null : dueOn,
    })

    await save([responsible!, performer!, '2099-11-03'], 3)
    expect(written[2]?.body).toEqual({ dueOn: '2099-11-03' })
  })

  describe.each([
    ['one answer', 1],
    ['two answers', 2],
  ])('sends what was set back after %s got lost, though the page reads first', (_, lost) => {
    it.each([
      ['who answers for it', 'open', 'Verantwortlich', 'u-lindner', { responsible: 'u-lindner' }],
      ['who performs it', 'open', 'Ausführend', 'u-yilmaz', { performerPerson: 'u-yilmaz' }],
      ['who performs it', 'started', 'Ausführend', 'u-yilmaz', { performerPerson: 'u-yilmaz' }],
      ['the day it is due', 'open', 'Fällig am', '2099-11-02', { dueOn: '2099-11-02' }],
    ] as const)('%s, %s (#774)', async (_, status, label, value, came) => {
      const shown: Record<string, unknown> = { ...details({ ...own, status }) }
      const { mounted, written } = mount(
        '/pruefungen/ac-own',
        { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
        'site_management',
        () => ({ status: 200, body: shown }),
      )
      const field = () => screen.getByLabelText<HTMLInputElement>(label)
      const save = async (times: number) => {
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        await waitFor(() => {
          expect(written).toHaveLength(times)
        })
      }

      await mounted
      await untilTheRightsAreKnown()
      await screen.findByRole('option', { name: 'Murat Yilmaz' })

      const stood = field().value
      const reached = globalThis.fetch

      answersGetLost()
      fireEvent.change(field(), { target: { value } })
      await save(1)
      await screen.findByRole('alert')
      fireEvent.change(field(), { target: { value: stood } })

      if (lost === 2) {
        await save(2)
        await screen.findByRole('alert')
      }

      vi.stubGlobal('fetch', reached)
      // The first one came through, and the page reads it only now.
      Object.assign(
        shown,
        Object.fromEntries(
          Object.entries(came).map(([name, to]) => [
            name,
            name === 'dueOn' ? to : { userId: to, name: 'Von hier' },
          ]),
        ),
      )
      await changedElsewhere({ '/activities/ac-own': shown })
      expect(field().value).toBe(stood)
      await save(lost + 1)

      const body = written.at(-1)?.body as Record<string, unknown>

      expect(Object.values(body)).toContain(stood)

      // Whoever a lost save handed it to is whom it is taken from, once begun.
      if (label === 'Ausführend') {
        expect(body).toMatchObject({ performerUserId: stood, handedOnFrom: value })
      }
    })
  })

  it.each([
    [
      'the own people',
      { performer: 'own_staff', performerPerson: { userId: 'u-wendt', name: 'Tobias Wendt' } },
      { performer: 'own_staff', performerUserId: 'u-wendt', contractorId: null },
    ],
    [
      'a contractor of the list',
      { performer: 'contractor', performerPerson: null, contractorId: 'c-licht' },
      { performer: 'contractor', performerUserId: null, contractorId: 'c-licht' },
    ],
    [
      'a contractor that stands as text',
      { performer: 'contractor', performerPerson: null, contractorNote: 'Elektro Muster' },
      {
        performer: 'contractor',
        performerUserId: null,
        contractorId: null,
        contractorNote: 'Elektro Muster',
      },
    ],
  ])(
    'goes back to %s with who it was, though the page reads first (#774)',
    async (_, was, back) => {
      const stands = { ...details(own), contractorId: null, contractorNote: null, ...was }
      const { mounted, written } = mount(
        '/pruefungen/ac-own',
        {
          '/activities/ac-own': stands,
          '/activities/ac-own/candidates': candidates,
          '/contractors': [
            { id: 'c-licht', name: 'Licht Beispiel GmbH', services: ['440'] },
            { id: 'c-strom', name: 'Strom Beispiel GmbH', services: ['440'] },
          ],
        },
        'site_management',
        () => ({ status: 200, body: stands }),
      )
      const toOwn = was.performer === 'contractor'
      const pick = (name: string) => {
        fireEvent.click(screen.getByRole('radio', { name }))
      }
      const reached = globalThis.fetch

      await mounted
      await untilTheRightsAreKnown()
      await screen.findByRole('button', { name: 'Speichern' })
      answersGetLost()
      pick(toOwn ? 'Eigene Durchführung' : 'Fremde Durchführung')
      await screen.findByRole('option', { name: toOwn ? 'Murat Yilmaz' : 'Strom Beispiel GmbH' })
      fireEvent.change(screen.getByLabelText(toOwn ? 'Ausführend' : 'Fremdfirma'), {
        target: { value: toOwn ? 'u-yilmaz' : 'c-strom' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => {
        expect(written).toHaveLength(1)
      })
      await screen.findByRole('alert')
      pick(toOwn ? 'Fremde Durchführung' : 'Eigene Durchführung')
      vi.stubGlobal('fetch', reached)
      // It came through, and the page reads it only now.
      await changedElsewhere({
        '/activities/ac-own': {
          ...stands,
          contractorNote: null,
          performer: toOwn ? 'own_staff' : 'contractor',
          performerPerson: toOwn ? { userId: 'u-yilmaz', name: 'Murat Yilmaz' } : null,
          contractorId: toOwn ? null : 'c-strom',
        },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => {
        expect(written).toHaveLength(2)
      })
      expect(written[1]?.body).toMatchObject(back)
    },
  )

  it('sends a field no more once something else was read of it, also where the old value is back (#774)', async () => {
    const shown = details(own)
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )
    const due = () => screen.getByLabelText<HTMLInputElement>('Fällig am')
    const reads = async (dueOn: string) => {
      await changedElsewhere({ '/activities/ac-own': { ...shown, dueOn } })
      await waitFor(() => {
        expect(due().value).toBe(dueOn)
      })
    }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch
    const before = due().value

    answersGetLost()
    fireEvent.change(due(), { target: { value: '2099-11-20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    // It came through, and a colleague set it back after that.
    await reads('2099-11-20')
    await reads(before)
    fireEvent.change(screen.getByLabelText('Ausführend'), { target: { value: 'u-yilmaz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written).toHaveLength(2)
    })
    expect(written[1]?.body).not.toHaveProperty('dueOn')
  })

  it.each([
    ['who answers for it', 'Verantwortlich', ['u-lindner', ''], 'responsible', 'responsibleUserId'],
    ['who performs it', 'Ausführend', ['u-yilmaz', 'u-roth'], 'performerPerson', 'performerUserId'],
    ['the day it is due', 'Fällig am', ['2099-11-02', '2099-11-20'], 'dueOn', 'dueOn'],
  ] as const)(
    'keeps %s set back to the first of two lost ones, though the page reads that one first (#774)',
    async (_, label, [first, second], read, sent) => {
      const shown = details(own)
      const { mounted, written } = mount(
        '/pruefungen/ac-own',
        { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
        'site_management',
        () => ({ status: 200, body: shown }),
      )
      const field = () => screen.getByLabelText<HTMLInputElement>(label)
      const save = async (value: string, times: number) => {
        fireEvent.change(field(), { target: { value } })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        await waitFor(() => {
          expect(written).toHaveLength(times)
        })
      }
      const comes = (value: string) =>
        changedElsewhere({
          '/activities/ac-own': {
            ...shown,
            [read]:
              read === 'dueOn' ? value : value === '' ? null : { userId: value, name: 'Von hier' },
          },
        })

      await mounted
      await untilTheRightsAreKnown()
      await screen.findByRole('option', { name: 'Murat Yilmaz' })

      const reached = globalThis.fetch

      answersGetLost()
      await save(first, 1)
      await screen.findByRole('alert')
      await save(second, 2)
      await screen.findByRole('alert')
      vi.stubGlobal('fetch', reached)
      fireEvent.change(field(), { target: { value: first } })
      await comes(first)
      await comes(second)
      expect(field().value).toBe(first)
      await save(first, 3)
      expect(written[2]?.body).toMatchObject({ [sent]: first })
    },
  )

  it('keeps a contractor chosen again after it was lost and taken back, though the page reads it first (#774)', async () => {
    const wendt = {
      ...details(own),
      performer: 'own_staff',
      performerPerson: { userId: 'u-wendt', name: 'Tobias Wendt' },
      contractorId: null,
      contractorNote: null,
    }
    const firm = {
      ...wendt,
      performer: 'contractor',
      performerPerson: null,
      contractorId: 'c-strom',
    }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      {
        '/activities/ac-own': wendt,
        '/activities/ac-own/candidates': candidates,
        '/contractors': [{ id: 'c-strom', name: 'Strom Beispiel GmbH', services: ['440'] }],
      },
      'site_management',
      () => ({ status: 200, body: firm }),
    )
    const pick = (name: string) => {
      fireEvent.click(screen.getByRole('radio', { name }))
    }
    const chooseTheFirm = async () => {
      pick('Fremde Durchführung')
      await screen.findByRole('option', { name: /Strom Beispiel/ })
      fireEvent.change(screen.getByLabelText('Fremdfirma'), { target: { value: 'c-strom' } })
    }
    const save = async (times: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => {
        expect(written).toHaveLength(times)
      })
    }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('button', { name: 'Speichern' })

    const reached = globalThis.fetch

    answersGetLost()
    await chooseTheFirm()
    await save(1)
    await screen.findByRole('alert')
    pick('Eigene Durchführung')
    await save(2)
    await screen.findByRole('alert')
    expect(written[1]?.body).toMatchObject({ performer: 'own_staff', performerUserId: 'u-wendt' })
    vi.stubGlobal('fetch', reached)
    await chooseTheFirm()
    await changedElsewhere({ '/activities/ac-own': firm })
    await changedElsewhere({ '/activities/ac-own': { ...wendt } })
    expect(screen.getByLabelText<HTMLSelectElement>('Fremdfirma').value).toBe('c-strom')
    await save(3)
    expect(written[2]?.body).toMatchObject({ performer: 'contractor', contractorId: 'c-strom' })
  })

  it('keeps a field set back while the page reads only another one of the same lost save (#774)', async () => {
    const shown = details(own)
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )
    const due = () => screen.getByLabelText<HTMLInputElement>('Fällig am')
    const before = { responsible: { userId: 'u-lindner', name: 'Petra Lindner' } }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Petra Lindner' })

    const reached = globalThis.fetch
    const stood = due().value

    answersGetLost()
    fireEvent.change(screen.getByLabelText('Verantwortlich'), { target: { value: 'u-lindner' } })
    fireEvent.change(due(), { target: { value: '2099-11-20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    fireEvent.change(due(), { target: { value: stood } })
    // A colleague chose the same one, and only then the lost save comes through.
    await changedElsewhere({ '/activities/ac-own': { ...shown, ...before } })
    await changedElsewhere({ '/activities/ac-own': { ...shown, ...before, dueOn: '2099-11-20' } })
    expect(due().value).toBe(stood)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written).toHaveLength(2)
    })
    expect(written[1]?.body).toEqual({ dueOn: stood })
  })

  it('keeps a field set back also where the server refuses the save with it (#774)', async () => {
    const shown = details(own)
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () =>
        written.length === 2
          ? { status: 409, body: { message: 'Das geht gerade nicht.' } }
          : { status: 200, body: shown },
    )
    const due = () => screen.getByLabelText<HTMLInputElement>('Fällig am')
    const save = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch
    const stood = due().value

    answersGetLost()
    fireEvent.change(due(), { target: { value: '2099-11-20' } })
    save()
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    fireEvent.change(due(), { target: { value: stood } })
    fireEvent.change(screen.getByLabelText('Ausführend'), { target: { value: 'u-yilmaz' } })
    save()
    expect(await screen.findByText('Das geht gerade nicht.')).toBeDefined()
    // Only now the first one comes through.
    await changedElsewhere({ '/activities/ac-own': { ...shown, dueOn: '2099-11-20' } })
    expect(due().value).toBe(stood)
    save()
    await waitFor(() => {
      expect(written).toHaveLength(3)
    })
    expect(written[2]?.body).toMatchObject({ dueOn: stood })
  })

  it('takes a begun one from nobody who took it over again, once a lost handover was read (#774)', async () => {
    const shown = details({ ...own, status: 'started' })
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )
    const performing = () => screen.getByLabelText<HTMLInputElement>('Ausführend')
    const has = (userId: string, name: string) =>
      changedElsewhere({ '/activities/ac-own': { ...shown, performerPerson: { userId, name } } })
    const save = async (times: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => {
        expect(written).toHaveLength(times)
      })
    }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch

    answersGetLost()
    fireEvent.change(performing(), { target: { value: 'u-yilmaz' } })
    await save(1)
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    await has('u-yilmaz', 'Murat Yilmaz')
    await has('u-roth', 'Dennis Roth')
    fireEvent.change(performing(), { target: { value: 'u-wendt' } })
    // The one it was handed to first takes it over again before this is saved.
    await has('u-yilmaz', 'Murat Yilmaz')
    await save(2)
    expect(written[1]?.body).toMatchObject({
      performerUserId: 'u-wendt',
      handedOnFrom: 'u-roth',
    })
  })

  it('hands on a begun one from whom a lost handover gave it to, chosen before that was read (#774)', async () => {
    const shown = details({ ...own, status: 'started' })
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )
    const performing = () => screen.getByLabelText<HTMLInputElement>('Ausführend')
    const save = async (times: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => {
        expect(written).toHaveLength(times)
      })
    }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch

    answersGetLost()
    fireEvent.change(performing(), { target: { value: 'u-yilmaz' } })
    await save(1)
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    fireEvent.change(performing(), { target: { value: 'u-roth' } })
    await changedElsewhere({
      '/activities/ac-own': {
        ...shown,
        performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' },
      },
    })
    await save(2)
    expect(written[1]?.body).toMatchObject({
      performerUserId: 'u-roth',
      handedOnFrom: 'u-yilmaz',
    })
  })

  it('sends the contractor that stands as text and was gone back to, also over another one (#774)', async () => {
    const stands = (contractorNote: string) => ({
      ...details(own),
      performer: 'contractor',
      performerPerson: null,
      contractorId: null,
      contractorNote,
    })
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      {
        '/activities/ac-own': stands('Elektro Muster'),
        '/activities/ac-own/candidates': candidates,
        '/contractors': [],
      },
      'site_management',
      () => ({ status: 200, body: stands('Elektro Muster') }),
    )
    const pick = (name: string) => {
      fireEvent.click(screen.getByRole('radio', { name }))
    }
    const save = async (times: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => {
        expect(written).toHaveLength(times)
      })
    }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('button', { name: 'Speichern' })

    const reached = globalThis.fetch

    answersGetLost()
    pick('Eigene Durchführung')
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(screen.getByLabelText('Ausführend'), { target: { value: 'u-yilmaz' } })
    await save(1)
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    pick('Fremde Durchführung')
    // It came through, and then a colleague gave it to another one that stands as text.
    await changedElsewhere({
      '/activities/ac-own': {
        ...details(own),
        performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' },
      },
    })
    await changedElsewhere({ '/activities/ac-own': stands('Licht Muster') })
    await save(2)
    expect(written[1]?.body).toMatchObject({
      performer: 'contractor',
      contractorNote: 'Elektro Muster',
    })
  })

  describe.each([
    ['right behind the save', true],
    ['only later', false],
  ])('where the page reads %s what came through', (_when, atOnce) => {
    it.each([
      [
        'a person',
        { performer: 'own_staff', performerPerson: { userId: 'u-wendt', name: 'Tobias Wendt' } },
        ['Ausführend', 'u-yilmaz', 'Fremdfirma', 'c-strom'],
        { performer: 'contractor', performerPerson: null, contractorId: 'c-strom' },
      ],
      [
        'a contractor',
        { performer: 'contractor', performerPerson: null, contractorId: 'c-licht' },
        ['Fremdfirma', 'c-strom', 'Ausführend', 'u-yilmaz'],
        {
          performer: 'own_staff',
          performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' },
          contractorId: null,
        },
      ],
    ] as const)(
      'forgets %s chosen before the other one that came through, and sends neither over a colleague (#774)',
      async (_, was, [first, one, second, other], came) => {
        const stands = { ...details(own), contractorId: null, contractorNote: null, ...was }
        const { mounted, written } = mount(
          '/pruefungen/ac-own',
          {
            '/activities/ac-own': stands,
            '/activities/ac-own/candidates': candidates,
            '/contractors': ['licht', 'strom', 'netz'].map((name) => ({
              id: `c-${name}`,
              name: `${name} Beispiel GmbH`,
              services: ['440'],
            })),
          },
          'site_management',
          () => ({ status: 200, body: stands }),
        )
        const choose = async (label: string, value: string) => {
          await waitFor(() => {
            expect(
              screen.getByLabelText(label).querySelector(`option[value="${value}"]`),
            ).not.toBeNull()
          })
          fireEvent.change(screen.getByLabelText(label), { target: { value } })
        }
        const save = async (times: number) => {
          fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
          await waitFor(() => {
            expect(written).toHaveLength(times)
          })
        }

        await mounted
        await untilTheRightsAreKnown()
        await screen.findByRole('button', { name: 'Speichern' })

        const reached = globalThis.fetch

        answersGetLost()
        await choose(first, one)
        fireEvent.click(
          screen.getByRole('radio', {
            name: second === 'Fremdfirma' ? 'Fremde Durchführung' : 'Eigene Durchführung',
          }),
        )
        await choose(second, other)
        if (atOnce) {
          answeringNow({ '/activities/ac-own': { ...stands, ...came } })
        }

        await save(1)
        await screen.findByRole('alert')
        vi.stubGlobal('fetch', reached)
        await changedElsewhere({ '/activities/ac-own': { ...stands, ...came } })
        // A colleague gives it to somebody else, as it was performed before.
        await changedElsewhere({
          '/activities/ac-own': {
            ...stands,
            ...(first === 'Ausführend'
              ? { performerPerson: { userId: 'u-roth', name: 'Dennis Roth' } }
              : { contractorId: 'c-netz' }),
          },
        })
        expect(screen.getByLabelText<HTMLSelectElement>(first).value).toBe(
          first === 'Ausführend' ? 'u-roth' : 'c-netz',
        )
        fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-20' } })
        await save(2)
        expect(written[1]?.body).toEqual({ dueOn: '2099-11-20' })
      },
    )
  })

  it('hands nobody the work again with another field, once the page read who has it (#774)', async () => {
    const shown = details(own)
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )
    const performing = () => screen.getByLabelText<HTMLInputElement>('Ausführend')

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch

    answersGetLost()
    fireEvent.change(performing(), { target: { value: 'u-yilmaz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    await changedElsewhere({
      '/activities/ac-own': {
        ...shown,
        performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' },
      },
    })
    expect(performing().value).toBe('u-yilmaz')
    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written).toHaveLength(2)
    })
    // The own people perform it before and after, and still nothing of it is in doubt.
    expect(written[1]?.body).toEqual({ dueOn: '2099-11-20' })
  })

  it('keeps somebody chosen while a save is on its way whose answer gets lost (#774)', async () => {
    const shown: Record<string, unknown> = { ...details({ ...own, status: 'started' }) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => {
        if (written.length === 1) {
          fireEvent.change(performing(), { target: { value: 'u-roth' } })
          Object.assign(shown, { performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' } })
        }

        return { status: 200, body: shown }
      },
    )
    const performing = () => screen.getByLabelText<HTMLInputElement>('Ausführend')

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    answersGetLost()
    fireEvent.change(performing(), { target: { value: 'u-yilmaz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByRole('alert')
    await changedElsewhere({})
    expect(performing().value).toBe('u-roth')
  })

  it('keeps who is chosen where a begun one is with whom a lost answer handed it to (#774)', async () => {
    const shown: Record<string, unknown> = { ...details({ ...own, status: 'started' }) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () =>
        written.length === 2
          ? { status: 409, body: { message: 'Diesen hat inzwischen jemand übernommen.' } }
          : { status: 200, body: shown },
    )
    const performing = () => screen.getByLabelText<HTMLInputElement>('Ausführend')

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch

    answersGetLost()
    fireEvent.change(performing(), { target: { value: 'u-yilmaz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByRole('alert')
    vi.stubGlobal('fetch', reached)
    fireEvent.change(performing(), { target: { value: 'u-wendt' } })
    // It came through, which this page learns only from the refusal.
    Object.assign(shown, { performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByText('Diesen hat inzwischen jemand übernommen.')).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(performing().value).toBe('u-wendt')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(
        written.map(({ body }) => {
          const { handedOnFrom, performerUserId } = body as Record<string, unknown>

          return [handedOnFrom, performerUserId]
        }),
      ).toEqual([
        ['u-wendt', 'u-yilmaz'],
        ['u-wendt', 'u-wendt'],
        ['u-yilmaz', 'u-wendt'],
      ])
    })
  })

  it('names the contractor a begun one is handed on from (#731)', async () => {
    const begun = { ...own, status: 'started' as const, performer: 'contractor' as const }
    const shown = details(
      { ...begun, performerPerson: null },
      { contractorId: 'c-licht' as ActivityDetails['contractorId'] },
    )
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      {
        '/activities/ac-own': shown,
        '/activities/ac-own/candidates': candidates,
        '/contractors': [
          { id: 'c-licht', name: 'Licht Beispiel GmbH', services: ['440'] },
          { id: 'c-strom', name: 'Strom Beispiel GmbH', services: ['440'] },
        ],
      },
      'site_management',
      () => ({ status: 200, body: shown }),
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Strom Beispiel GmbH' })
    fireEvent.change(screen.getByLabelText('Fremdfirma'), { target: { value: 'c-strom' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map((write) => write.body)).toMatchObject([
        { performer: 'contractor', contractorId: 'c-strom', handedOnFrom: 'c-licht' },
      ])
    })
  })

  it('goes back to who carries it out when it is begun while the form is open (#731)', async () => {
    const shown: Record<string, unknown> = { ...details(own) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.click(screen.getByRole('radio', { name: 'Fremde Durchführung' }))
    expect(screen.queryByRole('combobox', { name: 'Ausführend' })).toBeNull()

    // Somebody begins it on site, and the page reads it again.
    shown['status'] = 'started'
    focusManager.setFocused(false)
    focusManager.setFocused(true)

    expect(await screen.findByRole('combobox', { name: 'Ausführend' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      // What was chosen and not saved is no choice any more.
      expect(written.map((write) => write.body)).toEqual([{}])
    })
  })

  it('takes over who carries it out where somebody else changed it and it was begun (#731)', async () => {
    const shown: Record<string, unknown> = {
      ...details({
        ...own,
        performer: 'contractor',
        performerPerson: null,
        contractorId: 'c-licht',
      }),
    }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )

    await mounted
    await untilTheRightsAreKnown()
    await waitFor(() => {
      expect(
        (screen.getByRole('radio', { name: 'Fremde Durchführung' }) as HTMLInputElement).checked,
      ).toBe(true)
    })

    // Planned for the own people elsewhere and begun by one of them.
    Object.assign(shown, details({ ...own, status: 'started' }), {
      performer: 'own_staff',
      performerPerson: own.performerPerson,
      contractorId: null,
    })
    focusManager.setFocused(false)
    focusManager.setFocused(true)

    const performing = await screen.findByRole('combobox', { name: 'Ausführend' })

    expect((performing as HTMLSelectElement).value).toBe(own.performerPerson?.userId)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([{}])
    })
  })

  it('sends the day alone when only the day was changed, and shows who was named meanwhile (#731)', async () => {
    const shown: Record<string, unknown> = { ...details(own) }
    const yilmaz = { userId: 'u-yilmaz', name: 'Murat Yilmaz' }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      (write) => {
        Object.assign(shown, write.body)

        return { status: 200, body: shown }
      },
    )
    const performing = () =>
      (screen.getByRole('combobox', { name: 'Ausführend' }) as HTMLSelectElement).value

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    expect(performing()).toBe('u-wendt')

    // Given to somebody else at another desk, who began.
    Object.assign(shown, { status: 'started', performerPerson: yilmaz })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect(performing()).toBe('u-yilmaz')
    })

    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([{ dueOn: '2099-11-02' }])
    })

    // Saved, the day follows the server again as well.
    await screen.findByText('Gespeichert.')
    Object.assign(shown, { dueOn: '2099-12-01' })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect((screen.getByLabelText('Fällig am') as HTMLInputElement).value).toBe('2099-12-01')
    })
  })

  it('reads the page again when a plan is refused, and names no day that was none before (#734)', async () => {
    const shown: Record<string, unknown> = { ...details(own), dueOn: null }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => {
        // Somebody began it on site meanwhile.
        Object.assign(shown, { status: 'started' })

        return { status: 409, body: { message: 'Diesen hat schon jemand begonnen.' } }
      },
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByText('Diesen hat schon jemand begonnen.')).toBeTruthy()
    await waitFor(() => {
      expect(
        screen.getByRole('radio', { name: 'Fremde Durchführung' }).closest('fieldset')?.disabled,
      ).toBe(true)
    })
    expect(Object.keys(written[0]?.body as object)).not.toContain('dueOn')
    // What was chosen is still there to be saved.
    expect((screen.getByRole('combobox', { name: 'Ausführend' }) as HTMLSelectElement).value).toBe(
      'u-yilmaz',
    )
  })

  it('takes a begun one from nobody the page did not name when somebody was chosen (#731)', async () => {
    const shown: Record<string, unknown> = { ...details({ ...own, status: 'started' }) }
    const lindner = { userId: 'u-lindner', name: 'Petra Lindner' }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () =>
        written.length === 1
          ? { status: 409, body: { message: 'Diesen hat inzwischen jemand übernommen.' } }
          : { status: 200, body: shown },
    )
    const performing = () =>
      (screen.getByRole('combobox', { name: 'Ausführend' }) as HTMLSelectElement).value
    const handedOn = () =>
      written.map(({ body }) => {
        const { performerUserId, handedOnFrom } = body as Record<string, unknown>

        return [handedOnFrom, performerUserId]
      })

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })

    // Handed on at another desk, and this page reads it again on its own.
    Object.assign(shown, { performerPerson: lindner })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await screen.findByRole('option', { name: 'Petra Lindner', selected: false })
    await waitFor(() => {
      expect(screen.getAllByRole('option', { name: 'Petra Lindner' })).toHaveLength(2)
    })
    expect(performing()).toBe('u-yilmaz')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    // The form names who has it now, and who comes next is chosen anew.
    expect(await screen.findByText('Diesen hat inzwischen jemand übernommen.')).toBeTruthy()
    await waitFor(() => {
      expect(performing()).toBe('u-lindner')
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(handedOn()).toEqual([
        ['u-wendt', 'u-yilmaz'],
        ['u-lindner', 'u-yilmaz'],
      ])
    })
  })

  it('goes on from whoever was saved where somebody else is chosen meanwhile (#731)', async () => {
    const shown: Record<string, unknown> = { ...details({ ...own, status: 'started' }) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => {
        if (written.length === 1) {
          fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
            target: { value: 'u-roth' },
          })
          Object.assign(shown, { performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' } })
        }

        return { status: 200, body: shown }
      },
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByText('Gespeichert.')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written.map((write) => write.body)).toMatchObject([
        { performerUserId: 'u-yilmaz', handedOnFrom: 'u-wendt' },
        { performerUserId: 'u-roth', handedOnFrom: 'u-yilmaz' },
      ])
    })
  })

  it('follows the server again once a person is changed back (#731)', async () => {
    const shown: Record<string, unknown> = { ...details(own) }
    const { mounted } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
    )
    const performing = () =>
      screen.getByRole('combobox', { name: 'Ausführend' }) as HTMLSelectElement

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(performing(), { target: { value: 'u-yilmaz' } })
    fireEvent.change(performing(), { target: { value: 'u-wendt' } })

    // Given to somebody else at another desk meanwhile.
    Object.assign(shown, { performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' } })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect(performing().value).toBe('u-yilmaz')
    })
  })

  it('keeps the person changed back while the other one is being saved (#731)', async () => {
    const shown: Record<string, unknown> = { ...details(own) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )
    // The answer to a write waits until it is let go.
    const answering = globalThis.fetch
    let letGo = () => {}
    const held = new Promise<void>((resolve) => {
      letGo = resolve
    })

    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      const answer = await answering(path, init)

      if (init?.method === 'PUT') {
        await held
      }

      return answer
    })

    const performing = () =>
      screen.getByRole('combobox', { name: 'Ausführend' }) as HTMLSelectElement

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(performing(), { target: { value: 'u-yilmaz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    fireEvent.change(performing(), { target: { value: 'u-wendt' } })

    // The day is changed and changed back meanwhile, which is no choice.
    const due = () => screen.getByLabelText('Fällig am') as HTMLInputElement
    const before = due().value

    fireEvent.change(due(), { target: { value: '2099-11-02' } })
    fireEvent.change(due(), { target: { value: before } })
    Object.assign(shown, { performerPerson: { userId: 'u-yilmaz', name: 'Murat Yilmaz' } })
    letGo()
    await screen.findByText('Gespeichert.')
    expect(performing().value).toBe('u-wendt')
    Object.assign(shown, { dueOn: '2099-12-01' })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect(due().value).toBe('2099-12-01')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(
        written.map((write) => (write.body as { performerUserId?: string }).performerUserId),
      ).toEqual(['u-yilmaz', 'u-wendt'])
    })
  })

  it('shows neither way as chosen where none is named, and saves the one picked (#731)', async () => {
    const unnamed = { ...own, performer: null, performerPerson: null }
    const shown: Record<string, unknown> = { ...details(unnamed) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      () => ({ status: 200, body: shown }),
    )
    const ownWay = () => screen.getByRole('radio', { name: 'Eigene Durchführung' })
    const picked = () =>
      screen.getAllByRole('radio').filter((way) => (way as HTMLInputElement).checked).length
    const ownStaff = {
      performer: 'own_staff',
      performerUserId: null,
      contractorNote: null,
      contractorId: null,
      handedOnFrom: null,
    }

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    expect(picked()).toBe(0)
    fireEvent.click(ownWay())
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([ownStaff])
    })
    await screen.findByText('Gespeichert.')

    // The server of this test still names none: a person means the own people.
    await waitFor(() => {
      expect(picked()).toBe(0)
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })
    expect((ownWay() as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        ownStaff,
        { ...ownStaff, performerUserId: 'u-yilmaz' },
      ])
    })
  })

  it('sends nothing a second time where the page cannot be read again after saving (#731)', async () => {
    const shown: Record<string, unknown> = { ...details(own) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      (write) => {
        const { dueOn = shown.dueOn } = write.body as Record<string, unknown>

        // The answer is what stands there now, and the way back is cut after it.
        return { status: 200, body: { ...shown, dueOn } }
      },
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch
    const asked: string[] = []

    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
      if (path !== '/activities/ac-own') {
        return reached(path, init)
      }

      asked.push(path)

      return Promise.reject(new TypeError('Failed to fetch'))
    })
    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByText('Gespeichert.')
    expect(asked).toEqual(['/activities/ac-own'])
    expect((screen.getByLabelText('Fällig am') as HTMLInputElement).value).toBe('2099-11-02')

    // Whoever planned the day anew elsewhere keeps it when a person is changed here.
    fireEvent.change(screen.getByRole('combobox', { name: 'Ausführend' }), {
      target: { value: 'u-yilmaz' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written).toHaveLength(2)
    })
    expect(written[1]?.body).toMatchObject({ performerUserId: 'u-yilmaz' })
    expect(Object.keys(written[1]?.body as object)).not.toContain('dueOn')
  })

  it('leaves nothing of what was saved to an account that signed in meanwhile (#731)', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const page = ['activities', 'page', 'ac-own']
    const title = 'Prüfung der Sicherheitsbeleuchtung'

    signedInOffice(
      'site_management',
      [sued],
      {
        ...servingCatalogue(),
        '/activities/ac-own': details(own),
        '/activities/ac-own/candidates': candidates,
      },
      () => ({ status: 200, body: details({ ...own, dueOn: '2099-11-02' }) }),
    )
    // What empties the cache for another account, as the application has it.
    render(<QueryProvider client={queries}>{null}</QueryProvider>)
    await mountOffice('/pruefungen/ac-own', server, everything, queries)
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })

    const reached = globalThis.fetch
    const pull = server.pull.bind(server)
    const asked: string[] = []
    let goOn = () => {}

    // The page is not to be had for whoever signs in while the exchange runs.
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
      if (path !== '/activities/ac-own') {
        return reached(path, init)
      }

      asked.push(path)

      return Promise.reject(new TypeError('Failed to fetch'))
    })
    server.pull = async () => {
      await new Promise<void>((resolve) => {
        goOn = resolve
        queries.setQueryData(accountQuery.queryKey, (account) =>
          account ? { ...account, userId: 'u-2' } : account,
        )
      })

      return pull()
    }
    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(screen.queryByRole('heading', { level: 1, name: title })).toBeNull()
    })

    const before = asked.length

    goOn()
    await waitFor(() => {
      expect(asked.length).toBeGreaterThan(before)
    })
    expect(queries.getQueryData(page)).toBeUndefined()
    expect(screen.queryByRole('heading', { level: 1, name: title })).toBeNull()
  })

  it('follows what somebody planned elsewhere right after it was saved here (#731)', async () => {
    const shown: Record<string, unknown> = { ...details(own) }
    const { mounted } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      (write) => {
        const answer = { ...shown, ...(write.body as object) }

        // Before this page reads it again, the day is another one.
        Object.assign(shown, { dueOn: '2099-12-01' })

        return { status: 200, body: answer }
      },
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByText('Gespeichert.')
    expect((screen.getByLabelText('Fällig am') as HTMLInputElement).value).toBe('2099-12-01')
  })

  it('keeps what is chosen while the rest is being saved, and only that (#731)', async () => {
    const shown: Record<string, unknown> = { ...details(own) }
    const { mounted, written } = mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': shown, '/activities/ac-own/candidates': candidates },
      'site_management',
      (write) => {
        // Somebody goes on in the form before the answer is there.
        if (written.length === 1) {
          fireEvent.change(screen.getByRole('combobox', { name: 'Verantwortlich' }), {
            target: { value: 'u-lindner' },
          })
        }

        Object.assign(shown, write.body)

        return { status: 200, body: shown }
      },
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('option', { name: 'Murat Yilmaz' })
    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2099-11-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByText('Gespeichert.')

    // The day is planned anew elsewhere, and the form says so.
    Object.assign(shown, { dueOn: '2099-12-01' })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => {
      expect((screen.getByLabelText('Fällig am') as HTMLInputElement).value).toBe('2099-12-01')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written.map((write) => write.body)).toEqual([
        { dueOn: '2099-11-02' },
        { responsibleUserId: 'u-lindner' },
      ])
    })
  })

  it.each([
    ['technician', 'open'],
    ['technician', 'started'],
    ['site_management', 'signed'],
  ] as const)('is not offered to "%s" for an activity that is %s', async (role, status) => {
    const { mounted } = mount(
      '/pruefungen/ac-own',
      {
        '/activities/ac-own': details({ ...own, status }),
        '/activities/ac-own/candidates': candidates,
      },
      role,
    )

    await mounted
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { level: 1, name: 'Prüfung der Sicherheitsbeleuchtung' })

    const facts = screen.getByRole('region', { name: 'Durchführung' })

    expect(within(facts).getByText('Tobias Wendt')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Ausführend' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Fremde Durchführung' })).toBeNull()
  })
})

describe('closing an activity with the reason (#183)', () => {
  const reason = 'Das Schulhaus war wegen des Umbaus gesperrt.'

  function closing(answerToWrite?: (write: Written) => { status: number; body: unknown }) {
    return mount(
      '/pruefungen/ac-own',
      { '/activities/ac-own': details(own), '/activities/ac-own/candidates': candidates },
      'site_management',
      answerToWrite,
    )
  }

  async function dialogOpened() {
    await untilTheRightsAreKnown()
    fireEvent.click(await screen.findByRole('button', { name: 'Nicht durchgeführt' }))

    return within(await screen.findByRole('dialog', { name: 'Nicht durchgeführt' }))
  }

  it('sends the reason for whoever plans, and closes the dialog', async () => {
    const { mounted, written } = closing(() => ({
      status: 201,
      body: details({ ...own, status: 'not_performed' }, { closingReason: reason }),
    }))

    await mounted

    const dialog = await dialogOpened()

    fireEvent.change(dialog.getByLabelText(/^Grund/), { target: { value: `  ${reason}  ` } })
    fireEvent.click(dialog.getByRole('button', { name: 'Als nicht durchgeführt schließen' }))

    await waitFor(() => {
      expect(written).toEqual([
        { method: 'POST', path: '/activities/ac-own/close', body: { closingReason: reason } },
      ])
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('sends nothing without a reason, and says so', async () => {
    const { mounted, written } = closing()

    await mounted

    const dialog = await dialogOpened()

    fireEvent.change(dialog.getByLabelText(/^Grund/), { target: { value: '   ' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Als nicht durchgeführt schließen' }))

    await dialog.findByText('Ein Vorgang, der nicht durchgeführt wurde, nennt den Grund.')
    expect(written).toEqual([])
  })

  it('shows what the server refuses with, and keeps the dialog open', async () => {
    const refusal = 'Geschlossen wird ein Vorgang, solange er offen oder begonnen ist.'
    const { mounted } = closing(() => ({ status: 409, body: { message: refusal } }))

    await mounted

    const dialog = await dialogOpened()

    fireEvent.change(dialog.getByLabelText(/^Grund/), { target: { value: reason } })
    fireEvent.click(dialog.getByRole('button', { name: 'Als nicht durchgeführt schließen' }))

    await dialog.findByText(refusal)
  })

  it.each([
    ['site_management', 'started', true],
    ['technical_management', 'open', true],
    ['technician', 'open', false],
    ['site_management', 'signed', false],
    ['site_management', 'done', false],
    ['site_management', 'not_performed', false],
  ] as const)(
    'is offered to "%s" for an activity that is %s: %s',
    async (role, status, offered) => {
      const { mounted } = mount(
        '/pruefungen/ac-own',
        {
          '/activities/ac-own': details({ ...own, status }),
          '/activities/ac-own/candidates': candidates,
        },
        role,
      )

      await mounted
      await untilTheRightsAreKnown()
      await screen.findByRole('heading', { level: 1, name: 'Prüfung der Sicherheitsbeleuchtung' })

      expect(screen.queryByRole('button', { name: 'Nicht durchgeführt' }) !== null).toBe(offered)
    },
  )

  it('is not offered for a work order, which has a page of its own (#117)', async () => {
    const { mounted } = mount('/pruefungen/ac-own', {
      '/activities/ac-own': details({ ...own, kind: 'work_order' }),
      '/activities/ac-own/candidates': candidates,
    })

    await mounted
    await untilTheRightsAreKnown()
    // The page of the work order asks for it at its own address.
    await screen.findByText(
      'Diesen Auftrag gibt es nicht, oder er liegt außerhalb dessen, was dieser Zugang sieht.',
    )

    expect(screen.queryByRole('button', { name: 'Nicht durchgeführt' })).toBeNull()
  })
})

describe('the list "Prüfungen" as a table (#236)', () => {
  it('is asked for with what the list is narrowed by, whole and not a page', async () => {
    const { mounted } = mount('/pruefungen', {
      [firstPage]: page([own]),
      '/activities?state=done&offset=0&limit=50': page([nobodys]),
      '/activities?state=done&kind=maintenance&offset=0&limit=50': page([nobodys]),
    })

    await mounted
    await screen.findByRole('link', { name: 'Prüfung der Sicherheitsbeleuchtung' })
    fireEvent.click(screen.getByRole('button', { name: 'Erledigt' }))
    await screen.findByRole('link', { name: 'Wartung der Brandmeldeanlage' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Art' }), {
      target: { value: 'maintenance' },
    })
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Art' })).toHaveProperty('value', 'maintenance')
    })

    // After the answers of the test, which it hands every other request to.
    const tables = servingTables()

    fireEvent.click(screen.getByRole('button', { name: 'Als Tabelle' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }))

    await waitFor(() => {
      expect(tables.asked).toEqual(['/activities/table?state=done&kind=maintenance&format=xlsx'])
    })
  })
})
