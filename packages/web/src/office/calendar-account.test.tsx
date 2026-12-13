import { calendarWords } from '@opengewerk/haustechnik-domain'
import { TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager, QueryClient } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  mountOffice,
  type NamedArea,
  signedInOffice,
  untilTheRightsAreKnown,
  type Written,
} from './test-office.js'

/**
 * "Konto" with the card "Kalender" (#659, the boards "Konto: eigene Schlüssel
 * und Kalender-Abo" and "… neue Adresse des Kalenders"): an address made is
 * shown this once, one set up says since when, and a new one or the end of
 * the subscription are asked for first.
 */

const nord: NamedArea = { id: 'a-nord', name: 'Nord' }
const address = 'https://haustechnik.example/calendar/h3Kp9wQ7mLx2.ics'

/** The card with an address since a day, with none, or with no answer to the reading at all. */
function mounted(since: string | null | 'no answer', queries?: QueryClient) {
  const written = signedInOffice(
    'technician',
    [nord],
    since === 'no answer' ? {} : { '/calendar/feed': { since } },
    (write: Written) =>
      write.method === 'POST'
        ? { status: 201, body: { address, since: '2026-12-14T07:00:00.000Z' } }
        : { status: 204, body: null },
  )

  return { written, done: mountOffice('/konto', new TestServer(), [], queries) }
}

async function theCard(): Promise<HTMLElement> {
  return (await screen.findByText(calendarWords.lead)).closest('section') as HTMLElement
}

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

describe('the own calendar under "Konto"', () => {
  it('makes an address and shows it this once', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted(null)

    await done
    await untilTheRightsAreKnown()

    const card = within(await theCard())

    await user.click(await card.findByRole('button', { name: 'Adresse erzeugen' }))

    expect(await card.findByText(address)).toBeTruthy()
    expect(card.getByText(calendarWords.once)).toBeTruthy()
    expect(written).toEqual([{ method: 'POST', path: '/calendar/feed', body: { renew: false } }])
  })

  it('says since when there is one, and ends it only once asked', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('2026-11-02T08:00:00.000Z')

    await done
    await untilTheRightsAreKnown()

    const card = within(await theCard())

    expect(await card.findByText('Abo seit 02.11.2026')).toBeTruthy()
    expect(card.queryByText(address)).toBeNull()

    await user.click(card.getByRole('button', { name: 'Abo beenden' }))

    const asked = within(await screen.findByRole('alertdialog', { name: calendarWords.endTitle }))

    expect(written).toEqual([])
    await user.click(asked.getByRole('button', { name: 'Abo beenden' }))
    await waitFor(() => {
      expect(written.map(({ method, path }) => ({ method, path }))).toEqual([
        { method: 'DELETE', path: '/calendar/feed' },
      ])
    })
  })

  it('makes no address where it could not read whether there is one', async () => {
    const { written, done } = mounted('no answer')

    await done
    await untilTheRightsAreKnown()

    const card = within(await theCard())

    expect(await card.findByText(calendarWords.unknown)).toBeTruthy()
    expect(
      (card.getByRole('button', { name: 'Adresse erzeugen' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(written).toEqual([])
  })

  it('reads anew when it opens, and makes no address from what the cache held before', async () => {
    // The cache of the application, which keeps an answer for half a minute,
    // still holds "none" from an earlier visit; meanwhile an address was made
    // elsewhere.
    const queries = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    })

    queries.setQueryData(['calendar', 'feed'], { since: null })

    const user = userEvent.setup()
    const { written, done } = mounted('2026-12-01T08:00:00.000Z', queries)

    await done
    await untilTheRightsAreKnown()

    const card = within(await theCard())

    expect(await card.findByText('Abo seit 01.12.2026')).toBeTruthy()
    expect(card.queryByRole('button', { name: 'Adresse erzeugen' })).toBeNull()
    await user.click(card.getByRole('button', { name: 'Neue Adresse erzeugen' }))
    const asked = within(await screen.findByRole('alertdialog', { name: calendarWords.renewTitle }))

    expect(written).toEqual([])
    // Asked, the new address says so: only then does the server end the one there is.
    await user.click(asked.getByRole('button', { name: 'Neue Adresse erzeugen' }))
    await waitFor(() => {
      expect(written).toEqual([{ method: 'POST', path: '/calendar/feed', body: { renew: true } }])
    })
  })

  it('says why it makes no address where the reading failed after an earlier one', async () => {
    const queries = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    })

    queries.setQueryData(['calendar', 'feed'], { since: null })

    const { done } = mounted('no answer', queries)

    await done
    await untilTheRightsAreKnown()

    const card = within(await theCard())

    expect(await card.findByText(calendarWords.unknown)).toBeTruthy()
    expect(
      (card.getByRole('button', { name: 'Adresse erzeugen' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('offers a new address after a refusal of a state the screen had not read', async () => {
    // An address made elsewhere after the card read "none": the server refuses
    // the first one, and the reading after it knows the subscription.
    let madeElsewhere = false

    signedInOffice('technician', [nord], {}, () => {
      madeElsewhere = true

      return { status: 409, body: { message: 'Sie haben schon ein Abo.' } }
    })

    const inner = globalThis.fetch

    vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
      (init?.method ?? 'GET') === 'GET' && path === '/calendar/feed'
        ? Promise.resolve(
            new Response(
              JSON.stringify({ since: madeElsewhere ? '2026-12-01T08:00:00.000Z' : null }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          )
        : inner(path, init),
    )

    const user = userEvent.setup()

    await mountOffice('/konto', new TestServer(), [])
    await untilTheRightsAreKnown()

    const card = within(await theCard())

    await user.click(await card.findByRole('button', { name: 'Adresse erzeugen' }))

    expect(await card.findByText('Abo seit 01.12.2026')).toBeTruthy()
    expect(card.getByRole('button', { name: 'Neue Adresse erzeugen' })).toBeTruthy()
  })

  it('lets go of the address it made once the subscription stands from another day', async () => {
    // Another window renews the subscription after this card made its address.
    let renewedElsewhere = false

    signedInOffice('technician', [nord], {}, () => ({
      status: 201,
      body: { address, since: '2026-12-14T07:00:00.000Z' },
    }))

    const inner = globalThis.fetch

    vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
      (init?.method ?? 'GET') === 'GET' && path === '/calendar/feed'
        ? Promise.resolve(
            new Response(
              JSON.stringify({ since: renewedElsewhere ? '2026-12-15T09:00:00.000Z' : null }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          )
        : inner(path, init),
    )

    const user = userEvent.setup()
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    await mountOffice('/konto', new TestServer(), [], queries)
    await untilTheRightsAreKnown()

    const card = within(await theCard())

    await user.click(await card.findByRole('button', { name: 'Adresse erzeugen' }))
    expect(await card.findByText(address)).toBeTruthy()

    renewedElsewhere = true
    await queries.invalidateQueries({ queryKey: ['calendar', 'feed'] })

    expect(await card.findByText('Abo seit 15.12.2026')).toBeTruthy()
    expect(card.queryByText(address)).toBeNull()
  })
})
