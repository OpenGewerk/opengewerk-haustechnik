import type { RoleKey } from '@opengewerk/haustechnik-domain'
import { TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager } from '@tanstack/react-query'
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

/**
 * "Verträge" (#329, 4.11 of the concept, the boards of that name): the
 * contracts with the firms, what each covers, its term, the last day to give
 * notice and how it stands, and the page of a contract. The Leitung, the
 * Technische Leitung and the Objektleitung read them; the Leitung and the
 * Technische Leitung keep them.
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

const lifts = {
  ...synced,
  id: 'k-lifts',
  contractorId: 'c-lift',
  title: 'Wartung der Aufzüge',
  startsOn: '2024-01-01',
  endsOn: '2024-12-31',
  renewalMonths: 12,
  noticeAmount: 3,
  noticeUnit: 'months',
  cancelledTo: null,
  responseTime: '4 Stunden bei Personeneinschluss',
  price: '4.800 € netto im Jahr',
  annualFlatCents: null,
  note: null,
  contractorName: 'Aufzugsdienst Rhein-Neckar GmbH',
  buildings: 1,
  assets: 2,
  runsUntil: '2026-12-31',
  noticeBy: '2026-09-30',
  standing: 'renews',
}

const water = {
  ...synced,
  id: 'k-water',
  contractorId: 'c-water',
  title: 'Untersuchung des Trinkwassers',
  startsOn: '2025-01-01',
  endsOn: null,
  renewalMonths: null,
  noticeAmount: null,
  noticeUnit: null,
  cancelledTo: null,
  responseTime: null,
  price: null,
  annualFlatCents: null,
  note: null,
  contractorName: 'Wasserlabor Beispielstadt',
  buildings: 3,
  assets: 0,
  runsUntil: null,
  noticeBy: null,
  standing: 'running',
}

const answers = {
  '/contracts': [lifts, water],
  '/contractors': [
    {
      ...synced,
      id: 'c-lift',
      name: 'Aufzugsdienst Rhein-Neckar GmbH',
      services: ['460'],
      openDuties: 0,
    },
  ],
  '/contracts/k-lifts': {
    contract: lifts,
    items: [
      {
        id: 'i-1',
        kind: 'building',
        buildingId: 'b-a',
        assetId: null,
        name: 'Haus A',
        where: 'Verwaltung Am Probehang',
      },
      {
        id: 'i-2',
        kind: 'asset',
        buildingId: null,
        assetId: 'as-71',
        name: 'AN-00071 Personenaufzug Haus B',
        where: 'Verwaltung Am Probehang, Haus B',
      },
    ],
    duties: [],
  },
}

function mounted(
  role: RoleKey,
  at = '/vertraege',
  further: Readonly<Record<string, unknown>> = {},
) {
  const written = signedInOffice(role, [nord], { ...answers, ...further }, (write: Written) => ({
    status: write.method === 'POST' ? 201 : 200,
    body: { id: 'made' },
  }))

  return { written, done: mountOffice(at, new TestServer(), []) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

const listTable = 'Verträge mit Firma, Erfasstem, Laufzeit, Kündigung und Stand'

describe('the list of the contracts', () => {
  it('shows every contract with its firm, what it covers, its term, the day to give notice and how it stands', async () => {
    const { done } = mounted('site_management')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: listTable })

    expect(rowsOf(listTable)).toEqual([
      [
        'Wartung der AufzügeAufzugsdienst Rhein-Neckar GmbH',
        '1 Gebäude, 2 Anlagen',
        'bis 31.12.2026, verlängert sich um 12 Monate',
        '30.09.2026',
        'Verlängert sich',
      ],
      [
        'Untersuchung des TrinkwassersWasserlabor Beispielstadt',
        '3 Gebäude',
        'unbefristet',
        'keine',
        'Läuft',
      ],
    ])
  })

  it('offers a new contract only to whoever keeps the contracts', async () => {
    for (const [role, offered] of [
      ['technical_management', true],
      ['site_management', false],
    ] as const) {
      const { done } = mounted(role)

      await done
      await untilTheRightsAreKnown()
      await screen.findByRole('table', { name: listTable })

      expect(screen.queryByRole('button', { name: 'Vertrag anlegen' }) !== null).toBe(offered)
      document.body.innerHTML = ''
    }
  })

  it('makes a contract with its term, its renewal and its notice', async () => {
    const { written, done } = mounted('technical_management')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Vertrag anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Vertrag anlegen' }))

    await userEvent.type(dialog.getByLabelText(/^Bezeichnung/), 'Wartung der Lüftung')
    await userEvent.selectOptions(dialog.getByLabelText(/^Fremdfirma/), 'c-lift')
    await userEvent.type(dialog.getByLabelText(/^Beginn/), '2026-01-01')
    await userEvent.type(dialog.getByLabelText(/^Ende der Laufzeit/), '2026-12-31')
    await userEvent.type(dialog.getByLabelText(/^Verlängert sich um/), '12')
    await userEvent.type(dialog.getByLabelText(/^Kündigungsfrist/), '6')
    await userEvent.selectOptions(dialog.getByLabelText(/^Einheit/), 'weeks')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/contracts',
          body: {
            title: 'Wartung der Lüftung',
            contractorId: 'c-lift',
            startsOn: '2026-01-01',
            endsOn: '2026-12-31',
            renewalMonths: 12,
            noticeAmount: 6,
            noticeUnit: 'weeks',
            cancelledTo: null,
            responseTime: null,
            price: null,
            note: null,
          },
        },
      ])
    })
  })

  it('refuses a renewal without an end in the form, in the words of the server', async () => {
    const { written, done } = mounted('technical_management')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Vertrag anlegen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Vertrag anlegen' }))

    await userEvent.type(dialog.getByLabelText(/^Bezeichnung/), 'Wartung der Lüftung')
    await userEvent.selectOptions(dialog.getByLabelText(/^Fremdfirma/), 'c-lift')
    await userEvent.type(dialog.getByLabelText(/^Beginn/), '2026-01-01')
    await userEvent.type(dialog.getByLabelText(/^Verlängert sich um/), '12')
    await userEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))

    expect(
      await dialog.findByText('Verlängern kann sich nur ein Vertrag mit einem Ende der Laufzeit.'),
    ).toBeTruthy()
    expect(written).toEqual([])
  })
})

describe('the page of a contract', () => {
  it('shows its term, what it covers and its firm, and offers changes only to whoever keeps the contracts', async () => {
    for (const [role, keeps] of [
      ['technical_management', true],
      ['site_management', false],
    ] as const) {
      const { done } = mounted(role, '/vertraege/k-lifts')

      await done
      await untilTheRightsAreKnown()
      await screen.findByRole('heading', { name: 'Wartung der Aufzüge' })

      expect(await screen.findByText('30.09.2026')).toBeTruthy()
      expect(rowsOf('Gebäude und Anlagen, die dieser Vertrag erfasst')).toEqual(
        keeps
          ? [
              ['Haus AGebäude', 'ganzes Gebäude', 'Entfernen'],
              [
                'AN-00071 Personenaufzug Haus BAnlage',
                'Verwaltung Am Probehang, Haus B',
                'Entfernen',
              ],
            ]
          : [
              ['Haus AGebäude', 'ganzes Gebäude'],
              ['AN-00071 Personenaufzug Haus BAnlage', 'Verwaltung Am Probehang, Haus B'],
            ],
      )

      for (const name of ['Bearbeiten', 'Entfernen', 'Erfassen']) {
        expect(screen.queryAllByRole('button', { name }).length > 0).toBe(keeps)
      }

      document.body.innerHTML = ''
    }
  })
})

describe('the dialog of a contract (#683)', () => {
  it('sends only what was changed in it, the notice with its unit', async () => {
    const { written, done } = mounted('technical_management', '/vertraege/k-lifts')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Wartung der Aufzüge' })
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' }),
    )

    await userEvent.clear(dialog.getByLabelText(/^Preis/))
    await userEvent.type(dialog.getByLabelText(/^Preis/), '5.000 € netto im Jahr')
    await userEvent.selectOptions(dialog.getByLabelText(/^Einheit/), 'weeks')
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PATCH',
          path: '/contracts/k-lifts',
          body: { noticeAmount: 3, noticeUnit: 'weeks', price: '5.000 € netto im Jahr' },
        },
      ])
    })
  })

  it('takes a price beside a term held with years half typed, and asks about a day typed anew (#748)', async () => {
    const { written, done } = mounted('technical_management', '/vertraege/k-lifts', {
      '/contracts/k-lifts': {
        ...answers['/contracts/k-lifts'],
        contract: { ...lifts, startsOn: '0024-01-01', endsOn: '0024-12-31' },
      },
    })

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Wartung der Aufzüge' })
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' }),
    )
    const starts = dialog.getByLabelText(/^Beginn/)

    await userEvent.clear(dialog.getByLabelText(/^Preis/))
    await userEvent.type(dialog.getByLabelText(/^Preis/), '5.000 €')
    fireEvent.change(starts, { target: { value: '0025-01-01' } })
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    expect(dialog.getByText('Der Beginn ist ein Tag, geschrieben 2026-10-03.')).toBeTruthy()
    expect(written).toEqual([])

    fireEvent.change(starts, { target: { value: '0024-01-01' } })
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(written).toEqual([
        { method: 'PATCH', path: '/contracts/k-lifts', body: { price: '5.000 €' } },
      ])
    })
  })

  it('takes the flat rate of a year as an amount, with the view of costs switched on (#660)', async () => {
    const { written, done } = mounted('technical_management', '/vertraege/k-lifts', {
      '/costs': { enabled: true },
    })

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Wartung der Aufzüge' })
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' }),
    )

    await userEvent.type(dialog.getByLabelText(/^Pauschale je Jahr/), '4.800,00')
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written).toEqual([
        { method: 'PATCH', path: '/contracts/k-lifts', body: { annualFlatCents: 480_000 } },
      ])
    })
  })

  it('offers no flat rate while the view of costs is off (#660)', async () => {
    const { done } = mounted('technical_management', '/vertraege/k-lifts')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Wartung der Aufzüge' })
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' }),
    )

    expect(dialog.getByLabelText(/^Preis/)).toBeDefined()
    expect(dialog.queryByLabelText(/^Pauschale je Jahr/)).toBeNull()
  })

  it('asks nothing of the server where nothing was changed', async () => {
    const { written, done } = mounted('technical_management', '/vertraege/k-lifts')

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('heading', { name: 'Wartung der Aufzüge' })
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    await userEvent.click(
      within(
        await screen.findByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' }),
      ).getByRole('button', { name: 'Speichern' }),
    )

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' })).toBeNull()
    })
    expect(written).toEqual([])
  })

  /**
   * The flat rate is there only once the view of costs is known to be on. Taken
   * for in doubt while nobody saw it, it took back what a colleague set.
   */
  it('leaves out a flat rate that was not there yet when the answer got lost (#774)', async () => {
    const held = answers['/contracts/k-lifts'] as { readonly contract: object }
    const { written, done } = mounted('technical_management', '/vertraege/k-lifts', {
      '/contracts/k-lifts': {
        ...held,
        contract: { ...held.contract, annualFlatCents: 10_000 },
      },
      '/costs': { enabled: true },
    })
    const answering = globalThis.fetch
    let knowCosts: () => void = () => undefined
    const known = new Promise<void>((resolve) => {
      knowCosts = resolve
    })

    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (path.endsWith('/costs')) {
        await known
      }

      return answering(path, init)
    })

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' }),
    )
    const named = (title: string) => {
      fireEvent.change(dialog.getByLabelText(/^Bezeichnung/), { target: { value: title } })
      fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    }

    answersGetLost()
    expect(dialog.queryByLabelText(/^Pauschale je Jahr/)).toBeNull()
    named('Aufzüge')
    await dialog.findByRole('alert')
    knowCosts()
    expect(await dialog.findByLabelText(/^Pauschale je Jahr/)).toHaveProperty('value', '100,00')
    named('Alle Aufzüge')

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        { title: 'Aufzüge' },
        { title: 'Alle Aufzüge' },
      ])
    })
  })

  it('sends a notice set back, with its unit, where the answer got lost (#774)', async () => {
    const { written, done } = mounted('technical_management', '/vertraege/k-lifts')

    await done
    await untilTheRightsAreKnown()
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Wartung der Aufzüge bearbeiten' }),
    )

    answersGetLost()
    fireEvent.change(dialog.getByLabelText(/^Einheit/), { target: { value: 'weeks' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))
    await dialog.findByRole('alert')
    fireEvent.change(dialog.getByLabelText(/^Einheit/), { target: { value: 'months' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        { noticeAmount: 3, noticeUnit: 'weeks' },
        { noticeAmount: 3, noticeUnit: 'months' },
      ])
    })
  })
})
