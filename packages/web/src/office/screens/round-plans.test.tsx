import {
  addDays,
  type CatalogueBundle,
  type IsoDate,
  type RoleKey,
  weekdayOf,
} from '@opengewerk/haustechnik-domain'
import { today } from '@opengewerk/platform-web/format'
import { updatesHeld } from '@opengewerk/platform-web/shell'
import { TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { servingCatalogue, testCatalogue, unacceptedReview } from '../../app/test-catalogue.js'
import {
  answersGetLost,
  mountOffice,
  type NamedArea,
  rowsOf,
  servingTables,
  signedInOffice,
  untilTheRightsAreKnown,
  type WriteAnswer,
  type Written,
} from '../test-office.js'
import { dayWords, planWords } from './round-plans.js'

/**
 * The plans of the rounds in the office (#113, section 4.5 of the concept):
 * the list, a new plan with the days its rhythm names, the next passes
 * without the days the building is closed, and a plan that runs, rests and
 * ends. Made and changed by whoever plans; whoever only performs reads.
 */

const nord: NamedArea = { id: 'a-nord', name: 'Nord' }
const on = today() as IsoDate

const station = {
  id: 'p-station',
  areaId: nord.id,
  name: 'Feuerwache Nord',
  federalState: 'DE-BW',
}
const guard = { id: 'b-guard', propertyId: station.id, areaId: nord.id, name: 'Wache' }
const template = {
  id: 't-guard',
  title: 'Wache, täglicher Rundgang',
  sourceKey: null,
  sourceVersion: null,
}
const version = {
  id: 'v-1',
  templateId: template.id,
  formVersion: 5,
  definition: JSON.stringify({ title: template.title, sections: [] }),
  asksCountersignature: false,
  createdAt: '2026-07-01T08:00:00.000Z',
}
const daily = {
  id: 'plan-daily',
  propertyId: station.id,
  buildingId: guard.id,
  areaId: nord.id,
  templateId: template.id,
  rhythm: 'daily',
  // A list travels as its text, as on a device.
  weekdays: '[1,2,3,4,5]',
  dayOfMonth: null,
  month: null,
  leadDays: 0,
  startsOn: '2026-07-01',
  endsOn: null,
  resting: false,
  performerUserId: null,
}
const weekly = {
  ...daily,
  id: 'plan-weekly',
  rhythm: 'weekly',
  weekdays: '[3]',
  resting: true,
  performerUserId: 'u-tobias',
}
/** A closure of the building from the day after tomorrow for a week. */
const closure = {
  id: 'c-works',
  buildingId: guard.id,
  propertyId: station.id,
  areaId: nord.id,
  startsOn: addDays(on, 2),
  endsOn: addDays(on, 8),
  reason: 'Sanierung',
}

const everything = [
  'properties',
  'buildings',
  'building_closures',
  'activities',
  'round_templates',
  'round_template_versions',
  'round_plans',
]

let server: TestServer
let answerToWrite: (write: Written) => WriteAnswer
let written: Written[]

/**
 * A statutory public holiday of Baden-Württemberg on the first day the
 * daily plan falls on (#200): a weekday, never the 29th of February, which
 * no rule of a day names. The test that shows it moves the closure away, so
 * that the holiday is among the next passes on any day of the week.
 */
const holiday = (() => {
  let day = on

  while (weekdayOf(day) > 5 || day.endsWith('-02-29')) {
    day = addDays(day, 1)
  }

  return day
})()

/** The catalogue of the screens with a package that holds that holiday. */
const withHolidays: CatalogueBundle = {
  ...testCatalogue,
  sha256: 'f'.repeat(64),
  packages: [
    ...testCatalogue.packages,
    {
      name: 'feiertage',
      title: 'Gesetzliche Feiertage',
      version: '1.0.0',
      minimumCore: '0.1.0',
      assetKinds: [],
      dutyKinds: [],
      forms: [],
      roundTemplates: [],
      rules: [
        {
          record: {
            key: 'feiertage.probe_day',
            scope: 'DE-BW',
            validFrom: '1995-05-08',
            validUntil: null,
            unit: 'month_day',
            value: Number(holiday.slice(5, 7)) * 100 + Number(holiday.slice(8, 10)),
            source: '§ 1 FTG',
            origin: 'state_law',
            note: 'Probefeiertag',
          },
          review: unacceptedReview,
        },
      ],
      defectClasses: [],
      qualifications: [],
    },
  ],
}

function signedIn(role: RoleKey, catalogue: CatalogueBundle | null = null) {
  written = signedInOffice(
    role,
    [nord],
    {
      ...(catalogue === null ? {} : servingCatalogue(catalogue)),
      '/rounds/people': [{ userId: 'u-tobias', name: 'Tobias Wendt' }],
      [`/rounds/performers?area=${nord.id}`]: [
        { userId: 'u-tobias', name: 'Tobias Wendt' },
        { userId: 'u-lena', name: 'Lena Vogt' },
      ],
    },
    (write) => answerToWrite(write),
  )
}

function choose(name: string, value: string): void {
  fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } })
}

function type(name: string, value: string): void {
  fireEvent.change(screen.getByLabelText(name), { target: { value } })
}

function press(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }))
}

beforeEach(() => {
  localStorage.clear()
  server = new TestServer()
  server.put('properties', station)
  server.put('buildings', guard)
  server.put('building_closures', closure)
  server.put('round_templates', template)
  server.put('round_template_versions', version)
  server.put('round_plans', daily)
  server.put('round_plans', weekly)
  answerToWrite = () => ({
    status: 500,
    body: { message: 'Dieser Test hat keinen Schreibzugriff erwartet.' },
  })
  signedIn('site_management')
})

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

describe('the list of the plans', () => {
  it('lists each plan with its rhythm, its place, who walks it, its next pass and whether it runs', async () => {
    await mountOffice('/rundgaenge/plaene', server, everything)
    await screen.findByRole('heading', { name: 'Pläne', level: 1 })

    await waitFor(() => {
      expect(
        rowsOf('Pläne der Rundgänge mit Ort, Zuständigkeit, nächstem Durchgang und Stand'),
      ).toHaveLength(2)
    })

    const rows = rowsOf('Pläne der Rundgänge mit Ort, Zuständigkeit, nächstem Durchgang und Stand')
    const running = rows.find((row) => row[0]?.includes('täglich, Montag bis Freitag'))
    const resting = rows.find((row) => row[0]?.includes('wöchentlich, Mittwoch'))

    expect(running?.slice(1, 3)).toEqual(['WacheFeuerwache Nord', 'Alle im Bereich Nord'])
    expect(running?.[4]).toBe('Läuft')
    expect(resting?.slice(2)).toEqual(['Tobias Wendt', 'keiner', 'Ruht'])
    expect(screen.getByRole('button', { name: 'Neuer Plan' })).toBeTruthy()
  })
})

describe('the statutory public holidays of a plan (#200)', () => {
  it('are offered to leave out where the catalogue holds them for the state, and the next passes show them', async () => {
    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    server.put('building_closures', {
      ...closure,
      startsOn: addDays(on, 60),
      endsOn: addDays(on, 61),
    })
    signedIn('site_management', withHolidays)
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    const choice = await screen.findByRole('checkbox', { name: /Gesetzliche Feiertage auslassen/ })

    expect(choice.closest('label')?.textContent).toContain(
      planWords.holidaysHint('Baden-Württemberg'),
    )
    expect((choice as HTMLInputElement).checked).toBe(false)

    fireEvent.click(choice)
    await waitFor(() => {
      expect(
        rowsOf('Die nächsten Durchgänge des Plans mit der Person, die sie geht').find(
          (row) => row[0] === dayWords(holiday),
        ),
      ).toEqual([dayWords(holiday), planWords.holiday('Probefeiertag')])
    })

    press('Speichern')
    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    // Only what changed goes out (#671).
    expect(written[0]).toEqual({
      method: 'PATCH',
      path: `/round-plans/${daily.id}`,
      body: { skipHolidays: true },
    })
  })

  it('sends nothing where nothing in the plan changed (#671)', async () => {
    answerToWrite = () => ({
      status: 400,
      body: { message: 'Es fehlt, was am Plan geändert werden soll.' },
    })
    signedIn('site_management', withHolidays)
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    press('Speichern')
    await act(async () => {
      await Promise.resolve()
    })

    expect(written).toEqual([])
    expect(screen.queryByText('Es fehlt, was am Plan geändert werden soll.')).toBeNull()
  })

  it('are not offered where the catalogue holds none for the state of the property', async () => {
    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    signedIn('site_management', withHolidays)

    const mounted = await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)

    // Offered in Baden-Württemberg, so the catalogue is on the device; then the property moves.
    // Ticked before it moves: not sent while it is not offered, and sent once it is again (#671).
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /Gesetzliche Feiertage auslassen/ }),
    )
    server.put('properties', { ...station, federalState: 'DE-HE' })
    await act(async () => {
      await mounted.client.synchronise()
    })
    await waitFor(() => {
      expect(screen.queryByRole('checkbox', { name: /Gesetzliche Feiertage auslassen/ })).toBeNull()
    })

    // Something to send: a plan where nothing changed sends nothing (#671).
    type('Vorlauf', '2')
    press('Speichern')
    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    expect(written[0]?.body).not.toHaveProperty('skipHolidays')

    server.put('properties', station)
    await act(async () => {
      await mounted.client.synchronise()
    })
    await screen.findByRole('checkbox', { name: /Gesetzliche Feiertage auslassen/ })
    await screen.findByRole('button', { name: 'Speichern' })
    press('Speichern')
    await waitFor(() => {
      expect(written).toHaveLength(2)
    })
    expect(written[1]?.body).toEqual({ skipHolidays: true })
  })
})

describe('a new plan', () => {
  it('sends the days its rhythm names, the place and the person, and nothing of another rhythm', async () => {
    answerToWrite = () => {
      server.put('round_plans', { ...daily, id: 'plan-new' })

      return { status: 201, body: { id: 'plan-new' } }
    }
    await mountOffice('/rundgaenge/plaene/neu', server, everything)
    await screen.findByRole('button', { name: 'Plan anlegen' })

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Feuerwache Nord, Wache' })).toBeTruthy()
    })
    choose('Vorlage', template.id)
    choose('Ort', `b:${guard.id}`)
    fireEvent.click(screen.getByRole('radio', { name: 'täglich' }))
    // Monday to Friday stand pressed; Monday goes, Saturday comes.
    press('Montag')
    press('Samstag')
    type('Vorlauf', '1')
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Lena Vogt' })).toBeTruthy()
    })
    choose('Person', 'u-lena')
    press('Plan anlegen')

    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    expect(written[0]).toEqual({
      method: 'POST',
      path: '/round-plans',
      body: {
        rhythm: 'daily',
        weekdays: [2, 3, 4, 5, 6],
        dayOfMonth: null,
        month: null,
        leadDays: 1,
        showsFromDay: null,
        showsFromMonth: null,
        startsOn: on,
        endsOn: null,
        performerUserId: 'u-lena',
        templateId: template.id,
        propertyId: station.id,
        buildingId: guard.id,
      },
    })
  })

  it('sends a yearly plan with its day and month, and no days of the week', async () => {
    answerToWrite = () => ({ status: 201, body: { id: 'plan-new' } })
    await mountOffice('/rundgaenge/plaene/neu', server, everything)
    await screen.findByRole('button', { name: 'Plan anlegen' })

    choose('Vorlage', template.id)
    choose('Ort', `p:${station.id}`)
    fireEvent.click(screen.getByRole('radio', { name: 'jährlich' }))
    type('Tag', '29')
    choose('Monat', '2')
    fireEvent.click(screen.getByRole('radio', { name: 'Alle im Bereich' }))
    press('Plan anlegen')

    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    expect(written[0]?.body).toMatchObject({
      rhythm: 'yearly',
      weekdays: null,
      dayOfMonth: 29,
      month: 2,
      leadDays: 0,
      showsFromDay: 1,
      showsFromMonth: 1,
      performerUserId: null,
      propertyId: station.id,
      buildingId: null,
    })
  })

  it('sends the day a round of a monthly plan shows from, and no lead (#394)', async () => {
    answerToWrite = () => ({ status: 201, body: { id: 'plan-new' } })
    await mountOffice('/rundgaenge/plaene/neu', server, everything)
    await screen.findByRole('button', { name: 'Plan anlegen' })

    choose('Vorlage', template.id)
    choose('Ort', `p:${station.id}`)
    fireEvent.click(screen.getByRole('radio', { name: 'monatlich' }))
    expect(screen.queryByLabelText('Vorlauf')).toBeNull()
    type('Tag', '31')
    type('Sichtbar ab Tag', '20')
    fireEvent.click(screen.getByRole('radio', { name: 'Alle im Bereich' }))
    press('Plan anlegen')

    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    expect(written[0]?.body).toMatchObject({
      rhythm: 'monthly',
      dayOfMonth: 31,
      leadDays: 0,
      showsFromDay: 20,
      showsFromMonth: null,
    })
  })

  it('sends the day of the week a round of a weekly plan shows from (#394)', async () => {
    answerToWrite = () => ({ status: 201, body: { id: 'plan-new' } })
    await mountOffice('/rundgaenge/plaene/neu', server, everything)
    await screen.findByRole('button', { name: 'Plan anlegen' })

    choose('Vorlage', template.id)
    choose('Ort', `p:${station.id}`)
    fireEvent.click(screen.getByRole('radio', { name: 'wöchentlich' }))
    choose('Sichtbar ab', '3')
    fireEvent.click(screen.getByRole('radio', { name: 'Alle im Bereich' }))
    press('Plan anlegen')

    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    expect(written[0]?.body).toMatchObject({
      rhythm: 'weekly',
      dayOfMonth: null,
      leadDays: 0,
      showsFromDay: 3,
      showsFromMonth: null,
    })
  })

  it('says what is missing and sends nothing', async () => {
    await mountOffice('/rundgaenge/plaene/neu', server, everything)
    await screen.findByRole('button', { name: 'Plan anlegen' })

    fireEvent.click(screen.getByRole('radio', { name: 'täglich' }))

    for (const day of ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag']) {
      press(day)
    }

    type('Vorlauf', '15')
    press('Plan anlegen')

    expect(await screen.findByText(planWords.noTemplate)).toBeTruthy()
    expect(screen.getByText(planWords.noPlace)).toBeTruthy()
    expect(screen.getByText(planWords.noPerson)).toBeTruthy()
    expect(screen.getByText('Ein täglicher Plan nennt mindestens einen Wochentag.')).toBeTruthy()
    expect(screen.getByText('Der Vorlauf ist eine Zahl von 0 bis 14 Tagen.')).toBeTruthy()
    expect(written).toEqual([])
  })

  it('offers a whole property as its place only where the person holds its area, and its buildings all the same (#310)', async () => {
    // The school lies in an area the person does not hold, its gym in one of its own they do.
    const school = { ...station, id: 'p-school', areaId: 'a-sued', name: 'Schulzentrum' }

    server.put('properties', school)
    server.put('buildings', {
      ...guard,
      id: 'b-gym',
      propertyId: school.id,
      ownAreaId: nord.id,
      name: 'Turnhalle',
    })
    await mountOffice('/rundgaenge/plaene/neu', server, everything)
    await screen.findByRole('button', { name: 'Plan anlegen' })

    const places = () =>
      within(screen.getByRole('combobox', { name: 'Ort' }))
        .getAllByRole('option')
        .map((option) => option.textContent)

    await waitFor(() => {
      expect(places()).toContain('Schulzentrum, Turnhalle')
    })
    await waitFor(() => {
      expect(places()).not.toContain('Schulzentrum, ganze Liegenschaft')
    })
    expect(places()).toContain('Feuerwache Nord, ganze Liegenschaft')
  })

  it('offers the people of the area of a building with one of its own, not those of its property (#316)', async () => {
    // The campus lies in an area of its own and its hall in Nord; the person holds both.
    const campus: NamedArea = { id: 'a-campus', name: 'Campus' }
    const site = { ...station, id: 'p-campus', areaId: campus.id, name: 'Campus Mitte' }

    server.put('properties', site)
    server.put('buildings', {
      ...guard,
      id: 'b-hall',
      propertyId: site.id,
      areaId: nord.id,
      ownAreaId: nord.id,
      name: 'Halle',
    })
    written = signedInOffice(
      'site_management',
      [nord, campus],
      {
        '/rounds/people': [{ userId: 'u-tobias', name: 'Tobias Wendt' }],
        [`/rounds/performers?area=${nord.id}`]: [{ userId: 'u-lena', name: 'Lena Vogt' }],
        [`/rounds/performers?area=${campus.id}`]: [{ userId: 'u-karl', name: 'Karl Brandt' }],
      },
      (write) => answerToWrite(write),
    )
    await mountOffice('/rundgaenge/plaene/neu', server, everything)
    await screen.findByRole('button', { name: 'Plan anlegen' })

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Campus Mitte, Halle' })).toBeTruthy()
    })
    choose('Ort', 'b:b-hall')

    const people = () =>
      within(screen.getByRole('combobox', { name: 'Person' }))
        .getAllByRole('option')
        .map((option) => option.textContent)

    await waitFor(() => {
      expect(people()).toContain('Lena Vogt')
    })
    expect(people()).not.toContain('Karl Brandt')

    fireEvent.click(screen.getByRole('radio', { name: 'Alle im Bereich' }))
    expect(await screen.findByText(planWords.everybody('Nord'))).toBeTruthy()
  })
})

describe('a plan that runs', () => {
  it('shows its next passes, and the days its building is closed without a round', async () => {
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    const expected: string[][] = []

    for (let day = on; expected.length < 5; day = addDays(day, 1)) {
      if (weekdayOf(day) <= 5) {
        const closed = day >= closure.startsOn && day <= closure.endsOn

        expected.push([dayWords(day), closed ? 'Sanierung, geschlossen' : 'Alle im Bereich Nord'])
      }
    }

    await waitFor(() => {
      expect(rowsOf('Die nächsten Durchgänge des Plans mit der Person, die sie geht')).toEqual(
        expected,
      )
    })
  })

  it('rests, runs again and ends on a day', async () => {
    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    press('Ruhen lassen')
    await waitFor(() => {
      expect(written).toHaveLength(1)
      expect((screen.getByRole('button', { name: 'Beenden' }) as HTMLButtonElement).disabled).toBe(
        false,
      )
    })
    press('Beenden')

    const dialog = await screen.findByRole('dialog', { name: 'Plan beenden' })

    fireEvent.change(within(dialog).getByLabelText('Letzter Durchgang am'), {
      target: { value: addDays(on, 3) },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Beenden' }))

    await waitFor(() => {
      expect(written).toHaveLength(2)
    })
    expect(written).toEqual([
      { method: 'PATCH', path: `/round-plans/${daily.id}`, body: { resting: true } },
      { method: 'PATCH', path: `/round-plans/${daily.id}`, body: { endsOn: addDays(on, 3) } },
    ])
  })

  it('sends a lead set back where the answer got lost, and no more once it was answered (#774)', async () => {
    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    const lead = (screen.getByLabelText('Vorlauf') as HTMLInputElement).value
    const reached = globalThis.fetch
    const save = async (times: number) => {
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(times)
        expect(screen.getByRole('button', { name: 'Speichern' })).toHaveProperty('disabled', false)
      })
    }

    answersGetLost()
    type('Vorlauf', '5')
    await save(1)
    vi.stubGlobal('fetch', reached)
    type('Vorlauf', lead)
    await save(2)
    expect(written.map(({ body }) => (body as { leadDays: number }).leadDays)).toEqual([
      5,
      Number(lead),
    ])
    await save(2)
  })

  it('knows the end again once the plan was ended on it, after the answer got lost (#774)', async () => {
    const end = addDays(on, 5)

    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    server.put('round_plans', { ...daily, version: 2, endsOn: end })
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    const reached = globalThis.fetch

    answersGetLost()
    fireEvent.change(screen.getByLabelText(/^Bis/), { target: { value: addDays(on, 8) } })
    press('Speichern')
    await waitFor(() => {
      expect(written).toHaveLength(1)
      expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
    })
    vi.stubGlobal('fetch', reached)
    press('Beenden')

    const dialog = await screen.findByRole('dialog', { name: 'Plan beenden' })

    fireEvent.change(within(dialog).getByLabelText('Letzter Durchgang am'), {
      target: { value: end },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Beenden' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(written).toHaveLength(2)
    })
    expect(written[1]?.body).toEqual({ endsOn: end })
    type('Vorlauf', '2')
    press('Speichern')
    await waitFor(() => {
      expect(written).toHaveLength(3)
    })
    expect(written[2]?.body).toMatchObject({ leadDays: 2 })
    expect(written[2]?.body).not.toHaveProperty('endsOn')
  })

  describe('an end set over "Beenden" whose answer got lost (#774)', () => {
    const end = addDays(on, 5)
    const until = () => screen.getByLabelText<HTMLInputElement>(/^Bis/)

    /** The page of the plan after that, with the dialog closed again. */
    async function afterLosingTheEnd(
      ofAColleague?: IsoDate,
      before?: (client: Awaited<ReturnType<typeof mountOffice>>['client']) => void | Promise<void>,
    ) {
      answerToWrite = () => ({ status: 200, body: { id: daily.id } })
      const { client } = await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
      await screen.findByRole('button', { name: 'Speichern' })

      if (ofAColleague !== undefined) {
        server.put('round_plans', { ...daily, version: 2, endsOn: ofAColleague })
        await act(() => client.synchronise())
        // The form was opened before, and nobody has asked for an end yet.
        expect(until().value).toBe('')
      }

      await before?.(client)

      const already = written.length

      const reached = globalThis.fetch

      answersGetLost()
      press('Beenden')

      const dialog = within(await screen.findByRole('dialog', { name: 'Plan beenden' }))

      fireEvent.change(dialog.getByLabelText('Letzter Durchgang am'), { target: { value: end } })
      fireEvent.click(dialog.getByRole('button', { name: 'Beenden' }))
      await waitFor(() => {
        expect(written).toHaveLength(already + 1)
        expect(dialog.getByRole('button', { name: 'Abbrechen' })).toHaveProperty('disabled', false)
      })
      vi.stubGlobal('fetch', reached)
      fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })

      return client
    }

    /** The plan as another exchange brings it, with the end that came through. */
    async function theEndArrives(
      client: Awaited<ReturnType<typeof afterLosingTheEnd>>,
      arrived: IsoDate = end,
    ) {
      server.put('round_plans', { ...daily, version: 3, endsOn: arrived })
      await act(() => client.synchronise())
      expect(client.get('round_plans', daily.id)?.['endsOn']).toBe(arrived)
    }

    it('shows a later one of a colleague again, once one typed back and forth was saved', async () => {
      const client = await afterLosingTheEnd()

      await theEndArrives(client)
      fireEvent.change(until(), { target: { value: addDays(on, 7) } })
      fireEvent.change(until(), { target: { value: end } })
      press('Speichern')
      // Nothing had to be sent for it.
      expect(written).toHaveLength(1)
      server.put('round_plans', { ...daily, version: 4, endsOn: addDays(on, 9) })
      await act(() => client.synchronise())
      expect(until().value).toBe(addDays(on, 9))
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(2)
      })
      expect(written[1]?.body).not.toHaveProperty('endsOn')
    })

    it('keeps one typed where a save of it was refused, also when a colleague sets another', async () => {
      const client = await afterLosingTheEnd()

      await theEndArrives(client)
      fireEvent.change(until(), { target: { value: addDays(on, 7) } })
      fireEvent.change(until(), { target: { value: end } })
      type('Vorlauf', '2')
      answerToWrite = () => ({ status: 403, body: { message: 'Dafür fehlt das Recht.' } })
      press('Speichern')
      expect(await screen.findByText('Dafür fehlt das Recht.')).toBeDefined()
      server.put('round_plans', { ...daily, version: 4, endsOn: addDays(on, 9) })
      await act(() => client.synchronise())
      expect(until().value).toBe(end)
    })

    it('is taken back with the next save, as the form shows none, and nothing is in doubt then', async () => {
      const client = await afterLosingTheEnd()

      expect(until().value).toBe('')
      press('Speichern')
      await waitFor(() => {
        expect(written.map(({ body }) => body)).toEqual([{ endsOn: end }, { endsOn: null }])
      })
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      })
      // One of a colleague after that is not taken for it.
      await theEndArrives(client, addDays(on, 9))
      expect(until().value).toBe('')
    })

    it('leaves nothing in doubt where the server said no to it', async () => {
      answerToWrite = () => ({ status: 403, body: { message: 'Dafür fehlt das Recht.' } })

      const { client } = await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)

      await screen.findByRole('button', { name: 'Speichern' })
      press('Beenden')

      const dialog = within(await screen.findByRole('dialog', { name: 'Plan beenden' }))

      fireEvent.change(dialog.getByLabelText('Letzter Durchgang am'), { target: { value: end } })
      fireEvent.click(dialog.getByRole('button', { name: 'Beenden' }))
      expect(await dialog.findByText('Dafür fehlt das Recht.')).toBeDefined()
      fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }))
      // One of a colleague is not taken for it.
      await theEndArrives(client, addDays(on, 9))
      expect(until().value).toBe('')
      // And stays with the next save.
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(2)
      })
      expect(written[1]?.body).not.toHaveProperty('endsOn')
    })

    it('goes by the end that arrives with a later version, also where this device held it before', async () => {
      const held = addDays(on, 3)

      server.put('round_plans', { ...daily, version: 2, endsOn: held })

      // The form saved another end, and nothing reached this device after that.
      const client = await afterLosingTheEnd(undefined, async (device) => {
        const synchronise = vi.spyOn(device, 'synchronise').mockResolvedValue()

        fireEvent.change(until(), { target: { value: addDays(on, 8) } })
        press('Speichern')
        await waitFor(() => {
          expect(written).toHaveLength(1)
          expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
        })
        synchronise.mockRestore()
      })

      expect(until().value).toBe(addDays(on, 8))
      // A colleague set it back since, which comes with another version.
      server.put('round_plans', { ...daily, version: 5, endsOn: held })
      await act(() => client.synchronise())
      expect(until().value).toBe(held)
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(3)
      })
      expect(written[2]?.body).not.toHaveProperty('endsOn')
    })

    it.each([
      ['it', end],
      // Of a colleague, or of an earlier try at it.
      ['another one', addDays(on, 7)],
    ])(
      'shows in the form once the plan has %s, and stays with the next save',
      async (_, arrived) => {
        await theEndArrives(await afterLosingTheEnd(), arrived)
        expect(until().value).toBe(arrived)
        type('Vorlauf', '2')
        press('Speichern')
        await waitFor(() => {
          expect(written).toHaveLength(2)
        })
        expect(written[1]?.body).toMatchObject({ leadDays: 2 })
        expect(written[1]?.body).not.toHaveProperty('endsOn')
      },
    )

    it('stays taken back where it arrives while that is on its way, and the exchange after it fails', async () => {
      const client = await afterLosingTheEnd()
      const reached = globalThis.fetch

      let answer: (() => void) | undefined
      const answering = new Promise<void>((resolve) => {
        answer = resolve
      })

      vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          await answering
        }

        return reached(path, init)
      })
      press('Speichern')
      await theEndArrives(client)

      const exchanged = vi.spyOn(client, 'synchronise').mockResolvedValue()

      answer?.()
      await waitFor(() => {
        expect(written.map(({ body }) => body)).toEqual([{ endsOn: end }, { endsOn: null }])
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      })
      expect(until().value).toBe('')

      // Ended once more, and lost again: the end of before does not come back.
      answersGetLost()
      press('Beenden')
      fireEvent.click(
        within(await screen.findByRole('dialog', { name: 'Plan beenden' })).getByRole('button', {
          name: 'Beenden',
        }),
      )
      await waitFor(() => {
        expect(written).toHaveLength(3)
      })
      expect(until().value).toBe('')
      vi.stubGlobal('fetch', reached)
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Abbrechen' })).toHaveProperty('disabled', false)
      })
      press('Abbrechen')
      press('Speichern')
      await waitFor(() => {
        expect(written[3]?.body).toEqual({ endsOn: null })
      })
      exchanged.mockRestore()
    })

    it('leaves what was typed meanwhile, which goes out over it', async () => {
      const client = await afterLosingTheEnd()

      fireEvent.change(until(), { target: { value: addDays(on, 8) } })
      await theEndArrives(client)
      expect(until().value).toBe(addDays(on, 8))
      press('Speichern')
      await waitFor(() => {
        expect(written[1]?.body).toEqual({ endsOn: addDays(on, 8) })
      })
    })

    /** Saves without an answer, and the first end reaches this device on the way. */
    async function losingASaveAsTheEndArrives(
      client: Awaited<ReturnType<typeof afterLosingTheEnd>>,
    ) {
      const reached = globalThis.fetch

      answersGetLost()

      const losing = globalThis.fetch

      vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          server.put('round_plans', { ...daily, version: 3, endsOn: end })
          await client.synchronise()
        }

        return losing(path, init)
      })
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(2)
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      })
      expect(client.get('round_plans', daily.id)?.['endsOn']).toBe(end)
      vi.stubGlobal('fetch', reached)
    }

    it('keeps the field empty where taking the end back got lost as well, and sends that again', async () => {
      const client = await afterLosingTheEnd()

      await losingASaveAsTheEndArrives(client)
      expect(until().value).toBe('')
      press('Speichern')
      await waitFor(() => {
        expect(written.map(({ body }) => body)).toEqual([
          { endsOn: end },
          { endsOn: null },
          { endsOn: null },
        ])
      })
    })

    it('has the last word over one typed before it, also where an older one arrives on the way', async () => {
      answerToWrite = () => ({ status: 200, body: { id: daily.id } })

      const { client } = await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
      const typed = addDays(on, 8)
      const reached = globalThis.fetch

      await screen.findByRole('button', { name: 'Speichern' })
      fireEvent.change(until(), { target: { value: typed } })
      answersGetLost()

      const losing = globalThis.fetch

      vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          // From before this change, and the same day as the one typed.
          server.put('round_plans', { ...daily, version: 2, endsOn: typed })
          await client.synchronise()
        }

        return losing(path, init)
      })
      press('Beenden')

      const dialog = within(await screen.findByRole('dialog', { name: 'Plan beenden' }))

      fireEvent.change(dialog.getByLabelText('Letzter Durchgang am'), { target: { value: end } })
      fireEvent.click(dialog.getByRole('button', { name: 'Beenden' }))
      await dialog.findByRole('alert')
      fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }))
      vi.stubGlobal('fetch', reached)
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(2)
      })
      expect(written[1]?.body).not.toHaveProperty('endsOn')
      await theEndArrives(client)
      expect(until().value).toBe(end)
    })

    it('leaves an end alone that arrived and was taken back by a colleague since', async () => {
      const client = await afterLosingTheEnd()

      await theEndArrives(client)
      expect(until().value).toBe(end)
      server.put('round_plans', { ...daily, version: 4, endsOn: null })
      await act(() => client.synchronise())
      expect(until().value).toBe('')
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(2)
      })
      expect(written[1]?.body).not.toHaveProperty('endsOn')
    })

    it('leaves the end alone that arrived after it was ended once more, whatever a save asked for before', async () => {
      const client = await afterLosingTheEnd()
      const reached = globalThis.fetch
      const enabled = () => {
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      }

      // The save takes the end back, and its answer gets lost as well.
      answersGetLost()
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(2)
        enabled()
      })
      press('Beenden')

      const dialog = within(await screen.findByRole('dialog', { name: 'Plan beenden' }))

      fireEvent.change(dialog.getByLabelText('Letzter Durchgang am'), { target: { value: end } })
      fireEvent.click(dialog.getByRole('button', { name: 'Beenden' }))
      await waitFor(() => {
        expect(written).toHaveLength(3)
        expect(dialog.getByRole('button', { name: 'Abbrechen' })).toHaveProperty('disabled', false)
      })
      vi.stubGlobal('fetch', reached)
      fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }))
      await theEndArrives(client)
      expect(until().value).toBe(end)
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(4)
      })
      expect(written[3]?.body).not.toHaveProperty('endsOn')
    })

    it('sends the end that stands there after a save of another one got lost as well', async () => {
      const client = await afterLosingTheEnd()

      fireEvent.change(until(), { target: { value: addDays(on, 8) } })
      await losingASaveAsTheEndArrives(client)
      fireEvent.change(until(), { target: { value: end } })
      press('Speichern')
      await waitFor(() => {
        expect(written.map(({ body }) => body)).toEqual([
          { endsOn: end },
          { endsOn: addDays(on, 8) },
          { endsOn: end },
        ])
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      })

      // Answered, it is known again, and stays out of the next save.
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(4)
      })
      expect(written[3]?.body).not.toHaveProperty('endsOn')
    })

    it('keeps the end set back after a lost save, where "Beenden" is refused after that', async () => {
      const stood = addDays(on, 3)

      server.put('round_plans', { ...daily, version: 2, endsOn: stood })
      answerToWrite = () => ({ status: 200, body: { id: daily.id } })

      const { client } = await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
      const reached = globalThis.fetch

      await screen.findByRole('button', { name: 'Speichern' })
      answersGetLost()
      fireEvent.change(until(), { target: { value: addDays(on, 8) } })
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(1)
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      })
      vi.stubGlobal('fetch', reached)
      fireEvent.change(until(), { target: { value: stood } })
      // A colleague sets another one, and ending the plan is refused.
      server.put('round_plans', { ...daily, version: 5, endsOn: addDays(on, 9) })
      await act(() => client.synchronise())
      answerToWrite = () => ({ status: 403, body: { message: 'Dafür fehlt das Recht.' } })
      press('Beenden')

      const dialog = within(await screen.findByRole('dialog', { name: 'Plan beenden' }))

      fireEvent.change(dialog.getByLabelText('Letzter Durchgang am'), { target: { value: end } })
      fireEvent.click(dialog.getByRole('button', { name: 'Beenden' }))
      expect(await dialog.findByText('Dafür fehlt das Recht.')).toBeDefined()
      fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }))
      expect(until().value).toBe(stood)
    })

    it('leaves the field empty where somebody typed an end meanwhile and took it out again', async () => {
      const client = await afterLosingTheEnd()

      fireEvent.change(until(), { target: { value: addDays(on, 8) } })
      fireEvent.change(until(), { target: { value: '' } })
      await theEndArrives(client)
      expect(until().value).toBe('')
      press('Speichern')
      await waitFor(() => {
        expect(written[1]?.body).toEqual({ endsOn: null })
      })
    })

    it('shows the end where the field was typed in only before it was asked for', async () => {
      const client = await afterLosingTheEnd(undefined, () => {
        fireEvent.change(until(), { target: { value: addDays(on, 8) } })
        fireEvent.change(until(), { target: { value: '' } })
      })

      await theEndArrives(client)
      expect(until().value).toBe(end)
    })

    it('leaves an end saved after it where the exchange behind that fails', async () => {
      const client = await afterLosingTheEnd()
      const exchanged = vi.spyOn(client, 'synchronise').mockResolvedValue(undefined as never)

      fireEvent.change(until(), { target: { value: addDays(on, 8) } })
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(2)
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      })
      expect(client.get('round_plans', daily.id)?.['endsOn'] ?? null).toBeNull()
      expect(until().value).toBe(addDays(on, 8))

      // Ended once more, and lost again: what was saved still stands in the form.
      const reached = globalThis.fetch

      answersGetLost()
      press('Beenden')
      fireEvent.click(
        within(await screen.findByRole('dialog', { name: 'Plan beenden' })).getByRole('button', {
          name: 'Beenden',
        }),
      )
      await waitFor(() => {
        expect(written).toHaveLength(3)
      })
      vi.stubGlobal('fetch', reached)
      expect(until().value).toBe(addDays(on, 8))
      exchanged.mockRestore()
      await theEndArrives(client, addDays(on, 9))
      expect(until().value).toBe(addDays(on, 9))
    })

    it('leaves the later of two ends saved before it, which this device does not hold yet', async () => {
      const save = async (day: IsoDate, times: number) => {
        fireEvent.change(until(), { target: { value: day } })
        press('Speichern')
        await waitFor(() => {
          expect(written).toHaveLength(times)
          expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
        })
      }

      answerToWrite = () => {
        server.put('round_plans', { ...daily, version: 2, endsOn: addDays(on, 8) })

        return { status: 200, body: { id: daily.id } }
      }
      const { client } = await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)

      await screen.findByRole('button', { name: 'Speichern' })
      await save(addDays(on, 8), 1)
      await waitFor(() => {
        expect(client.get('round_plans', daily.id)?.['endsOn']).toBe(addDays(on, 8))
      })
      vi.spyOn(client, 'synchronise').mockResolvedValue(undefined as never)
      await save(addDays(on, 10), 2)
      answersGetLost()
      press('Beenden')
      fireEvent.click(
        within(await screen.findByRole('dialog', { name: 'Plan beenden' })).getByRole('button', {
          name: 'Beenden',
        }),
      )
      await waitFor(() => {
        expect(written).toHaveLength(3)
      })
      expect(until().value).toBe(addDays(on, 10))
    })

    it.each([
      ['shows over the one of a colleague once it arrives', true],
      ['leaves the one of a colleague with the next save where it never arrives', false],
    ])('%s', async (_, arrives) => {
      const client = await afterLosingTheEnd(addDays(on, 20))

      expect(until().value).toBe(addDays(on, 20))

      if (arrives) {
        await theEndArrives(client)
        expect(until().value).toBe(end)
      } else {
        press('Speichern')
        await waitFor(() => {
          expect(written.map(({ body }) => body)).toEqual([
            { endsOn: end },
            { endsOn: addDays(on, 20) },
          ])
        })
      }
    })

    it('stays taken back where it arrives while the next save is on its way', async () => {
      const client = await afterLosingTheEnd()
      const reached = globalThis.fetch

      vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          server.put('round_plans', { ...daily, version: 3, endsOn: end })
          await client.synchronise()
          // What the save did does not come back any more.
          vi.spyOn(client, 'synchronise').mockResolvedValue(undefined as never)
        }

        return reached(path, init)
      })
      press('Speichern')
      await waitFor(() => {
        expect(written.map(({ body }) => body)).toEqual([{ endsOn: end }, { endsOn: null }])
        expect(screen.getByRole('button', { name: 'Beenden' })).toHaveProperty('disabled', false)
      })
      expect(client.get('round_plans', daily.id)?.['endsOn']).toBe(end)
      expect(until().value).toBe('')
    })

    it('goes by each end the plan gets after it, also while another field is saved', async () => {
      const client = await afterLosingTheEnd()

      await theEndArrives(client, addDays(on, 7))
      expect(until().value).toBe(addDays(on, 7))
      // The exchange after this save brings the one of a colleague.
      answerToWrite = () => {
        server.put('round_plans', { ...daily, version: 4, endsOn: addDays(on, 9) })

        return { status: 200, body: { id: daily.id } }
      }
      type('Vorlauf', '2')
      press('Speichern')
      await waitFor(() => {
        expect(until().value).toBe(addDays(on, 9))
      })
      type('Vorlauf', '3')
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Speichern' })).toHaveProperty('disabled', false)
      })
      press('Speichern')
      await waitFor(() => {
        expect(written).toHaveLength(3)
      })
      expect(written[2]?.body).not.toHaveProperty('endsOn')
    })
  })

  it('keeps an end once set when the calendar changes after it (#671)', async () => {
    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    press('Beenden')

    const dialog = await screen.findByRole('dialog', { name: 'Plan beenden' })

    fireEvent.change(within(dialog).getByLabelText('Letzter Durchgang am'), {
      target: { value: addDays(on, 3) },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Beenden' }))
    await waitFor(() => {
      expect(written).toHaveLength(1)
    })

    await screen.findByRole('button', { name: 'Speichern' })
    // The form shows the end it was given.
    expect((screen.getByLabelText(/^Bis/) as HTMLInputElement).value).toBe(addDays(on, 3))
    type('Vorlauf', '2')
    press('Speichern')
    await waitFor(() => {
      expect(written).toHaveLength(2)
    })
    expect(written[1]?.body).toMatchObject({ rhythm: 'daily', leadDays: 2 })
    expect(written[1]?.body).not.toHaveProperty('endsOn')
    expect(written[1]?.body).not.toHaveProperty('startsOn')
  })

  it('changes the lead beside a first day held with a year half typed, and asks about one typed anew (#748)', async () => {
    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    server.put('round_plans', { ...daily, version: 2, startsOn: '0026-10-01' })
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    const first = screen.getByLabelText<HTMLInputElement>(/^Ab/)

    const next = () => rowsOf('Die nächsten Durchgänge des Plans mit der Person, die sie geht')

    expect(first.value).toBe('0026-10-01')
    // It runs on the server, and its next passes stand here.
    expect(next()).toHaveLength(5)
    type('Vorlauf', '2')
    fireEvent.change(first, { target: { value: '0026-10-02' } })
    expect(next()).toEqual([])
    press('Speichern')
    expect(screen.getByText('Der erste Tag ist ein Tag, geschrieben 2026-10-03.')).toBeTruthy()
    expect(written).toEqual([])

    fireEvent.change(first, { target: { value: '0026-10-01' } })
    press('Speichern')
    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    expect(written[0]?.body).toMatchObject({ leadDays: 2 })
    expect(written[0]?.body).not.toHaveProperty('startsOn')
  })

  it('removes a plan entered by mistake after asking, and goes back to the plans (#320)', async () => {
    answerToWrite = () => {
      server.put('round_plans', { ...daily, version: 2, deletedAt: '2026-10-15T12:00:00.000Z' })

      return { status: 200, body: { id: daily.id } }
    }
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    press('Entfernen')

    const question = within(
      await screen.findByRole('alertdialog', { name: `„${template.title}“ entfernen?` }),
    )

    expect(question.getByText(planWords.removeAsks)).toBeTruthy()
    expect(written).toEqual([])

    fireEvent.click(question.getByRole('button', { name: 'Entfernen' }))

    await waitFor(() => {
      expect(written).toEqual([
        { method: 'DELETE', path: `/round-plans/${daily.id}`, body: undefined },
      ])
    })
    await screen.findByRole('heading', { name: 'Pläne', level: 1 })
  })

  it('offers no removal once a round of the plan was begun, and ending all the same (#320)', async () => {
    server.put('activities', {
      id: 'r-begun',
      kind: 'round',
      roundPlanId: daily.id,
      propertyId: station.id,
      buildingId: guard.id,
      areaId: nord.id,
      dueOn: on,
      status: 'started',
      title: template.title,
    })
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })

    expect(screen.getByRole('button', { name: 'Beenden' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Entfernen' })).toBeNull()
  })

  it('offers no new plan to whoever only performs', async () => {
    signedIn('technician')
    await mountOffice('/rundgaenge/plaene', server, everything)
    await untilTheRightsAreKnown()
    await waitFor(() => {
      expect(
        rowsOf('Pläne der Rundgänge mit Ort, Zuständigkeit, nächstem Durchgang und Stand'),
      ).toHaveLength(2)
    })

    expect(screen.queryByRole('button', { name: 'Neuer Plan' })).toBeNull()
  })

  it('offers nothing to change, rest or end to whoever only performs', async () => {
    signedIn('technician')
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: template.title, level: 1 })

    for (const name of ['Speichern', 'Ruhen lassen', 'Beenden', 'Entfernen']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }

    // The fieldset of the form holds every field shut.
    expect(screen.getByRole('combobox', { name: 'Vorlage' }).closest('fieldset')?.disabled).toBe(
      true,
    )
  })

  it('holds a new version of the application while a day of the week pressed is not saved, and lets it go once it is (#465)', async () => {
    answerToWrite = () => ({ status: 200, body: { id: daily.id } })
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)
    await screen.findByRole('button', { name: 'Speichern' })
    await untilTheRightsAreKnown()

    expect(updatesHeld()).toBe(false)

    // Pressed, not typed: the hold of the foundation for what was typed does not see it.
    press('Samstag')
    expect(updatesHeld()).toBe(true)

    // Pressed again, the plan is as it was.
    press('Samstag')
    expect(updatesHeld()).toBe(false)

    press('Samstag')
    press('Speichern')

    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    await waitFor(() => {
      expect(updatesHeld()).toBe(false)
    })
  })
})

describe('the plans as a table (#236)', () => {
  it('are asked for as the list shows them', async () => {
    await mountOffice('/rundgaenge/plaene', server, everything)

    const button = await screen.findByRole('button', { name: 'Als Tabelle' })
    // After the answers of the test, which it hands every other request to.
    const tables = servingTables()

    fireEvent.click(button)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }))

    await waitFor(() => {
      expect(tables.asked).toEqual(['/round-plans/table?format=xlsx'])
    })
  })
})

describe('the rounds of a plan as a table (#344)', () => {
  it('are asked for over the period chosen, in the format chosen', async () => {
    await mountOffice(`/rundgaenge/plaene/${daily.id}`, server, everything)

    const opener = await screen.findByRole('button', { name: 'Als Tabelle' })
    // After the answers of the test, which it hands every other request to.
    const tables = servingTables()

    fireEvent.click(opener)

    const dialog = within(await screen.findByRole('dialog', { name: 'Rundgänge als Tabelle' }))

    fireEvent.change(dialog.getByLabelText(/^Von/), { target: { value: '2026-10-01' } })
    fireEvent.change(dialog.getByLabelText(/^Bis/), { target: { value: '2026-10-31' } })
    fireEvent.click(dialog.getByRole('radio', { name: 'CSV (.csv)' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Ausgeben' }))

    await waitFor(() => {
      expect(tables.asked).toEqual([
        `/round-plans/${daily.id}/table?from=2026-10-01&to=2026-10-31&format=csv`,
      ])
    })
  })
})
