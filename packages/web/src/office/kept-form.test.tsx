import { TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { servingCatalogue } from '../app/test-catalogue.js'
import { recordScreenWords } from './screens/processing-record.js'
import {
  answeringNow,
  answersGetLost,
  changedElsewhere,
  mountOffice,
  type NamedArea,
  signedInOffice,
  untilTheRightsAreKnown,
  type WriteAnswer,
  type Written,
} from './test-office.js'

/**
 * The forms that stand open over a setting while the page reads what others
 * change by itself (#767): what was typed stays, what nobody touched follows,
 * and "Gespeichert." is said only of what was saved here.
 */

const north: NamedArea = { id: 'a-nord', name: 'Nord' }

const years = {
  activity: 7,
  defect: 7,
  task: null,
  reading_person: null,
  booking_person: null,
  access_reveal: null,
}
const minor = {
  key: 'allgemein.minor',
  label: 'gering',
  unsafe: false,
  packageName: 'allgemein',
  packageTitle: 'Allgemein',
}
const heating = { id: 'c-heat', name: 'Heizung', position: 1, reports: 0 }
const who = { officer: null, activities: [] }
const costs = { enabled: true, standardRateCents: 6500, tradeRatesCents: { '460': 7200 } }

/** The questions of a page beside the one its form is over. */
const beside = {
  '/settings/evidence-retention': { minimumYears: 2 },
  '/settings/evidence-retention/proposals': { proposals: [], mayConfirm: true, more: false },
  '/settings/record-retention': years,
  '/settings/record-retention/proposals': {
    keyReceipts: [],
    activities: [],
    defects: [],
    mayConfirm: true,
    more: false,
  },
  '/settings/fault-categories': [heating],
  '/settings/fault-reports': { openByLabel: false },
  '/settings/privacy-documents': { kinds: [], versions: [] },
}

interface Kept {
  readonly what: string
  readonly at: string
  readonly path: string
  readonly field: RegExp
  /** What the server holds, and what somebody else makes of it twice. */
  readonly held: unknown
  readonly changed: readonly [unknown, unknown]
  /** What the field shows over each of the three. */
  readonly shown: readonly [string, string, string]
  readonly typed: string
  /** What goes out with what was typed, and with what the server held. */
  readonly sent: readonly [object, object]
}

const forms: readonly Kept[] = [
  {
    what: 'the key day',
    at: '/einstellungen/zaehler',
    path: '/settings/meters',
    field: /^Stichtag/,
    held: { keyDay: 1 },
    changed: [{ keyDay: 5 }, { keyDay: 9 }],
    shown: ['1', '5', '9'],
    typed: '15',
    sent: [{ keyDay: 15 }, { keyDay: 1 }],
  },
  {
    what: 'the longer retention of the evidence',
    at: '/einstellungen/aufbewahrung',
    path: '/settings/evidence-retention',
    field: /^Mindestens aufbewahren/,
    held: { minimumYears: 2 },
    changed: [{ minimumYears: 4 }, { minimumYears: null }],
    shown: ['2', '4', ''],
    typed: '12',
    sent: [{ minimumYears: 12 }, { minimumYears: 2 }],
  },
  {
    what: 'the years of what hangs on no evidence',
    at: '/einstellungen/aufbewahrung',
    path: '/settings/record-retention',
    field: /^Mangel nach Beseitigung, Jahre/,
    held: years,
    changed: [
      { ...years, defect: 6 },
      { ...years, defect: 8 },
    ],
    shown: ['7', '6', '8'],
    typed: '12',
    sent: [{ defect: 12 }, { defect: 7 }],
  },
  {
    what: 'the default of a class of defects',
    at: '/einstellungen/maengelklassen',
    path: '/settings/defect-classes',
    field: /^Vorgabe der Frist für gering/,
    held: [{ ...minor, dueDays: null }],
    changed: [[{ ...minor, dueDays: 30 }], [{ ...minor, dueDays: 60 }]],
    shown: ['', '30', '60'],
    typed: '14',
    sent: [{ dueDays: 14 }, { dueDays: null }],
  },
  {
    what: 'the name of a category',
    at: '/einstellungen/stoerungen',
    path: '/settings/fault-categories',
    field: /^Name der Kategorie/,
    held: [heating],
    changed: [[{ ...heating, name: 'Heizung, Lüftung' }], [{ ...heating, name: 'Wärme' }]],
    shown: ['Heizung', 'Heizung, Lüftung', 'Wärme'],
    typed: 'Heizung und Warmwasser',
    sent: [{ name: 'Heizung und Warmwasser' }, { name: 'Heizung' }],
  },
  {
    what: 'a rate of the costs',
    at: '/einstellungen/kosten',
    path: '/settings/costs',
    field: /^Satz .*460/,
    held: costs,
    changed: [
      { ...costs, tradeRatesCents: { '460': 7500 } },
      { ...costs, tradeRatesCents: {} },
    ],
    shown: ['72,00', '75,00', ''],
    typed: '80,00',
    sent: [{ tradeRatesCents: { '460': 8000 } }, { tradeRatesCents: { '460': 7200 } }],
  },
  {
    what: 'who is responsible for the processing',
    at: '/einstellungen/datenschutz/verzeichnis',
    path: '/settings/processing-record',
    field: new RegExp(`^${recordScreenWords.controller}`),
    held: { ...who, controller: 'Wohnbau Nord' },
    changed: [
      { ...who, controller: 'Wohnbau Nord eG' },
      { ...who, controller: 'Wohnbau Süd' },
    ],
    shown: ['Wohnbau Nord', 'Wohnbau Nord eG', 'Wohnbau Süd'],
    typed: 'Wohnbau West',
    sent: [{ controller: 'Wohnbau West' }, { controller: 'Wohnbau Nord' }],
  },
]

const switches = [
  {
    what: 'reports without an account',
    at: '/einstellungen/stoerungen',
    path: '/settings/fault-reports',
    field: /ohne Anmeldung annehmen/,
    off: { openByLabel: false },
    on: { openByLabel: true },
  },
  {
    what: 'the names and times on a service report',
    at: '/einstellungen/auftraege',
    path: '/settings/work-orders',
    field: /^Namen und Uhrzeiten/,
    off: { namesAndTimes: false },
    on: { namesAndTimes: true },
  },
] as const

let written: Written[]
let answerToWrite: (write: Written) => WriteAnswer

async function mount(at: string, answers: Readonly<Record<string, unknown>>) {
  written = signedInOffice(
    'management',
    [north],
    { ...servingCatalogue(), ...beside, ...answers },
    (write) => answerToWrite(write),
  )
  await mountOffice(at, new TestServer(), [])
  await untilTheRightsAreKnown()
}

const field = (name: RegExp) =>
  screen.findByLabelText<HTMLInputElement>(name, { selector: 'input, select, textarea' })
const type = (into: HTMLElement, value: string) => {
  fireEvent.change(into, { target: { value } })
}
const saveOf = (input: HTMLElement) =>
  within(input.closest('form') as HTMLElement).getByRole<HTMLButtonElement>('button', {
    name: /peichern/,
  })

beforeEach(() => {
  answerToWrite = () => ({ status: 200, body: {} })
})

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

describe('a form over a setting that somebody else changes meanwhile (#767)', () => {
  it.each(forms)('follows in $what while nobody touched it', async (form) => {
    await mount(form.at, { [form.path]: form.held })
    expect((await field(form.field)).value).toBe(form.shown[0])

    await changedElsewhere({ [form.path]: form.changed[0] })
    await waitFor(async () => {
      expect((await field(form.field)).value).toBe(form.shown[1])
    })
  })

  it.each(forms)('keeps what was typed for $what', async (form) => {
    await mount(form.at, { [form.path]: form.held })
    type(await field(form.field), form.typed)

    await changedElsewhere({ [form.path]: form.changed[0] })
    await changedElsewhere({ [form.path]: form.changed[1] })

    expect((await field(form.field)).value).toBe(form.typed)
  })

  it.each(switches)(
    'follows and keeps the switch of $what',
    async ({ at, path, off, on, ...of }) => {
      await mount(at, { [path]: off })
      expect((await field(of.field)).checked).toBe(false)

      await changedElsewhere({ [path]: on })
      await waitFor(async () => {
        expect((await field(of.field)).checked).toBe(true)
      })

      fireEvent.click(await field(of.field))
      await changedElsewhere({ [path]: { ...on, standard: true } })
      expect((await field(of.field)).checked).toBe(false)
    },
  )

  it('sends the rate somebody else set beside the one typed here', async () => {
    await mount('/einstellungen/kosten', { '/settings/costs': costs })
    type(await field(/^Satz .*460/), '80')
    await changedElsewhere({ '/settings/costs': { ...costs, standardRateCents: 7000 } })

    const typed = await field(/^Satz .*460/)

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>(/^Standardsatz/).value).toBe('70,00')
    })
    fireEvent.click(saveOf(typed))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        { enabled: true, standardRateCents: 7000, tradeRatesCents: { '460': 8000 } },
      ])
    })
  })
})

describe('"Gespeichert." (#767)', () => {
  const at = '/einstellungen/zaehler'
  const path = '/settings/meters'

  it('stays while the page reads what was saved here, and goes with a value of somebody else', async () => {
    await mount(at, { [path]: { keyDay: 1 } })
    type(await field(/^Stichtag/), '15')
    await changedElsewhere({ [path]: { keyDay: 1 } })
    answerToWrite = () => {
      answeringNow({ [path]: { keyDay: 15 } })

      return { status: 200, body: { keyDay: 15 } }
    }
    fireEvent.click(saveOf(await field(/^Stichtag/)))

    expect(await screen.findByText('Gespeichert.')).toBeTruthy()
    await changedElsewhere({ [path]: { keyDay: 15 } })
    expect(screen.getByText('Gespeichert.')).toBeTruthy()

    await changedElsewhere({ [path]: { keyDay: 20 } })
    await waitFor(() => {
      expect(screen.queryByText('Gespeichert.')).toBeNull()
    })
    expect((await field(/^Stichtag/)).value).toBe('20')
  })

  it('is not said of a refusal, whose sentence stands beside what was typed', async () => {
    answerToWrite = () => ({ status: 403, body: { message: 'Das darf nur die Leitung.' } })
    await mount(at, { [path]: { keyDay: 1 } })
    type(await field(/^Stichtag/), '15')
    fireEvent.click(saveOf(await field(/^Stichtag/)))

    expect(await screen.findByText('Das darf nur die Leitung.')).toBeTruthy()
    expect(screen.queryByText('Gespeichert.')).toBeNull()
    expect((await field(/^Stichtag/)).value).toBe('15')

    type(await field(/^Stichtag/), '16')
    expect(screen.queryByText('Das darf nur die Leitung.')).toBeNull()
  })

  it('is not said any more once the same is sent again and refused', async () => {
    const minimum = '/settings/evidence-retention'

    answerToWrite = () => ({ status: 200, body: { minimumYears: 5 } })
    await mount('/einstellungen/aufbewahrung', { [minimum]: { minimumYears: 5 } })
    const years = await field(/^Mindestens/)

    fireEvent.click(saveOf(years))
    await screen.findByText('Gespeichert.')

    answerToWrite = () => ({ status: 403, body: { message: 'Das dürfen Sie nicht mehr.' } })
    fireEvent.click(saveOf(years))
    await screen.findByText('Das dürfen Sie nicht mehr.')
    expect(screen.queryByText('Gespeichert.')).toBeNull()
  })

  /** Every later reading of the address fails; what is written there goes through. */
  function unreadableFromNowOn(at: string) {
    const before = globalThis.fetch

    vi.stubGlobal('fetch', (address: string, init?: RequestInit) =>
      address === at && (init?.method ?? 'GET') === 'GET'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : before(address, init),
    )
  }

  it('can be set back at once, also where the reading after the save fails', async () => {
    answerToWrite = () => ({ status: 200, body: { keyDay: 15 } })
    await mount(at, { [path]: { keyDay: 1 } })
    type(await field(/^Stichtag/), '15')

    unreadableFromNowOn(path)
    fireEvent.click(saveOf(await field(/^Stichtag/)))
    await screen.findByText('Gespeichert.')
    expect(saveOf(await field(/^Stichtag/)).disabled).toBe(true)

    type(await field(/^Stichtag/), '1')
    expect(saveOf(await field(/^Stichtag/)).disabled).toBe(false)
  })

  it('lets the costs be switched off again right after they were switched on, and keeps the rate (#767)', async () => {
    answerToWrite = () => ({ status: 200, body: { ...costs, enabled: true } })
    await mount('/einstellungen/kosten', {
      '/settings/costs': { enabled: false, standardRateCents: null, tradeRatesCents: {} },
    })
    unreadableFromNowOn('/settings/costs')

    const shown = await field(/^Kostensicht einschalten/)

    fireEvent.click(shown)
    fireEvent.change(await field(/^Standardsatz/), { target: { value: '65,00' } })
    fireEvent.click(saveOf(shown))
    await screen.findByText('Gespeichert.')
    fireEvent.click(shown)
    expect(saveOf(shown).disabled).toBe(false)
    fireEvent.click(saveOf(shown))
    await screen.findByText('Gespeichert.')

    expect(written.map(({ body }) => body)).toEqual([
      { enabled: true, standardRateCents: 6500, tradeRatesCents: {} },
      // The switch alone: the server keeps the rates.
      { enabled: false },
    ])

    // What the server kept, although nothing could be read since.
    fireEvent.click(shown)
    expect((await field(/^Standardsatz/)).value).toBe('65,00')
  })

  it('leaves a field as set back where nobody answered and the change came through all the same', async () => {
    answerToWrite = () => ({ status: 502, body: {} })
    await mount(at, { [path]: { keyDay: 1 } })
    type(await field(/^Stichtag/), '15')
    fireEvent.click(saveOf(await field(/^Stichtag/)))
    await screen.findByRole('alert')

    type(await field(/^Stichtag/), '1')
    await changedElsewhere({ [path]: { keyDay: 15 } })
    expect((await field(/^Stichtag/)).value).toBe('1')
  })

  it.each(forms)(
    'lets $what be set back and saved where the answer got lost',
    async ({ at, path, field: name, held, shown, typed, sent }) => {
      await mount(at, { [path]: held })
      answersGetLost()
      type(await field(name), typed)
      fireEvent.click(saveOf(await field(name)))
      await waitFor(async () => {
        expect(written).toHaveLength(1)
        expect(saveOf(await field(name)).disabled).toBe(false)
      })
      type(await field(name), shown[0])
      await waitFor(async () => {
        expect(saveOf(await field(name)).disabled).toBe(false)
      })
      fireEvent.click(saveOf(await field(name)))
      await waitFor(() => {
        expect(written.map(({ body }) => body)).toMatchObject(sent)
      })
    },
  )

  it.each([
    ...switches.map((each) => ({ ...each, goes: each.off })),
    {
      what: 'the costs',
      at: '/einstellungen/kosten',
      path: '/settings/costs',
      field: /^Kostensicht einschalten/,
      off: { ...costs, enabled: false },
      on: costs,
      goes: { enabled: false },
    },
  ])(
    'lets $what be switched off and saved where the answer to switching on got lost',
    async ({ at, path, field: name, off, on, goes }) => {
      await mount(at, { [path]: off })
      answersGetLost()

      for (const sent of [[on], [on, goes]]) {
        fireEvent.click(await field(name))
        expect(saveOf(await field(name)).disabled).toBe(false)
        fireEvent.click(saveOf(await field(name)))
        await screen.findByRole('alert')
        await waitFor(() => {
          expect(written.map(({ body }) => body)).toMatchObject(sent)
        })
      }
    },
  )

  it('leaves who is responsible as set back while the save was on its way', async () => {
    const at = '/einstellungen/datenschutz/verzeichnis'
    const path = '/settings/processing-record'
    const name = new RegExp(`^${recordScreenWords.controller}`)
    const now = { ...who, controller: 'Neu eG' }
    let answer: (() => void) | undefined

    await mount(at, { [path]: { ...who, controller: 'Wohnbau Nord' } })

    const before = globalThis.fetch

    vi.stubGlobal('fetch', (address: string, init?: RequestInit) =>
      init?.method === 'PUT'
        ? new Promise<Response>((resolve) => {
            answer = () => {
              resolve(
                new Response(JSON.stringify(now), {
                  headers: { 'content-type': 'application/json' },
                }),
              )
            }
          })
        : before(address, init),
    )
    type(await field(name), 'Neu eG')
    fireEvent.click(saveOf(await field(name)))
    type(await field(name), 'Wohnbau Nord')
    await changedElsewhere({ [path]: now })
    expect((await field(name)).value).toBe('Wohnbau Nord')
    await waitFor(() => {
      expect(answer).toBeDefined()
    })
    answer?.()
    await waitFor(async () => {
      expect(saveOf(await field(name)).disabled).toBe(false)
    })
    expect((await field(name)).value).toBe('Wohnbau Nord')
  })

  it('stays with the second save while the page still reads what the first one made', async () => {
    const waiting: (() => void)[] = []
    let stands = 1

    answerToWrite = (write) => {
      stands = (write.body as { readonly keyDay: number }).keyDay

      return { status: 200, body: { keyDay: stands } }
    }
    await mount(at, { [path]: { keyDay: 1 } })

    const before = globalThis.fetch

    vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
      if (address !== path || (init?.method ?? 'GET') !== 'GET') {
        return before(address, init)
      }

      const read = stands

      await new Promise<void>((resolve) => waiting.push(resolve))

      return new Response(JSON.stringify({ keyDay: read }), {
        headers: { 'content-type': 'application/json' },
      })
    })

    for (const day of ['15', '16']) {
      type(await field(/^Stichtag/), day)
      await waitFor(async () => {
        expect(saveOf(await field(/^Stichtag/)).disabled).toBe(false)
      })
      fireEvent.click(saveOf(await field(/^Stichtag/)))
      await screen.findByText('Gespeichert.')
    }

    await waitFor(() => {
      expect(waiting).toHaveLength(2)
    })

    for (const answer of waiting) {
      await act(async () => {
        answer()
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect((await field(/^Stichtag/)).value).toBe('16')
      expect(screen.getByText('Gespeichert.')).toBeTruthy()
    }
  })

  it('can be saved again once the change is taken', async () => {
    await mount(at, { [path]: { keyDay: 1 } })

    for (const day of ['15', '16']) {
      answerToWrite = () => {
        answeringNow({ [path]: { keyDay: Number(day) } })

        return { status: 200, body: {} }
      }
      type(await field(/^Stichtag/), day)
      fireEvent.click(saveOf(await field(/^Stichtag/)))
      expect(await screen.findByText('Gespeichert.')).toBeTruthy()
    }

    expect(written.map(({ body }) => body)).toEqual([{ keyDay: 15 }, { keyDay: 16 }])
  })
})

describe('the name of a category that is not to be removed', () => {
  it('has the sentence of the refusal beside it until something is typed', async () => {
    answerToWrite = () => ({ status: 409, body: { message: 'Eine Meldung nennt sie noch.' } })
    await mount('/einstellungen/stoerungen', {})
    fireEvent.click(await screen.findByRole('button', { name: 'Heizung entfernen' }))

    expect(await screen.findByText('Eine Meldung nennt sie noch.')).toBeTruthy()

    type(await field(/^Name der Kategorie/), 'Wärme')
    expect(screen.queryByText('Eine Meldung nennt sie noch.')).toBeNull()
  })
})
