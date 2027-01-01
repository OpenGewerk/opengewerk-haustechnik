import { otherAccountSignedIn } from '@opengewerk/haustechnik-domain'
import { AnsweredForAnotherAccount, isOtherAccount, refusalOf } from '@opengewerk/platform-web/sync'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { printLabels, printShelfLabels } from './labels.js'

/** How often another account took the page over, as the foundation counts it. */
const turns = vi.hoisted(() => ({ now: 0 }))

vi.mock('@opengewerk/platform-web/sync', async (original) => {
  const sync = await original<typeof import('@opengewerk/platform-web/sync')>()

  return {
    ...sync,
    refusalOf: vi.fn(sync.refusalOf),
    accountTurn: () => turns.now,
    stillTurn: (turn: number) => turn === turns.now,
  }
})
import { evidencePdfAddress, fetchPdf, roundPdfAddress } from './prints.js'

/**
 * The PDFs this application fetches itself, beside the requests of the
 * foundation (#360). An evidence, a round and a sheet of labels name people
 * and places of an operator; signing out empties the stores of the device and
 * cannot reach the HTTP cache of the browser, so none of them may land there.
 * The server says the same in its answer; the request says it as well, as
 * every request of the foundation does.
 */

let asked: { readonly path: string; readonly init: RequestInit | undefined }[]

/** What the server answers instead of a PDF, where a test says. */
let refusing: { readonly status: number; readonly body: string } | null = null

/** Whether another account takes the page over while the request is on its way. */
let takenOver = false

beforeEach(() => {
  asked = []
  refusing = null
  takenOver = false
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
    asked.push({ path, init })

    if (takenOver) {
      turns.now += 1
    }

    return Promise.resolve(
      refusing === null
        ? new Response(new Blob(['%PDF'], { type: 'application/pdf' }), { status: 200 })
        : new Response(refusing.body, {
            status: refusing.status,
            headers: { 'content-type': 'application/json' },
          }),
    )
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a PDF the application fetches', () => {
  it('goes past the HTTP cache for an evidence and a round', async () => {
    await fetchPdf(evidencePdfAddress('e-1'))
    await fetchPdf(roundPdfAddress('r-1'))

    expect(asked.map((one) => [one.path, one.init?.cache])).toEqual([
      ['/evidence/e-1/pdf', 'no-store'],
      ['/rounds/r-1/pdf', 'no-store'],
    ])
  })

  it('goes past the HTTP cache for a print of labels and for the labels of a store', async () => {
    await printLabels({ what: 'blank', propertyId: 'p-1', count: 4 }, 'sheet', 1)
    await printShelfLabels('s-1', 'all', 'sheet', 1)

    expect(asked.map((one) => [one.path, one.init?.method, one.init?.cache])).toEqual([
      ['/labels/print/blank', 'POST', 'no-store'],
      ['/stores/s-1/labels/print', 'POST', 'no-store'],
    ])
  })
})

describe('a PDF the server refuses', () => {
  const fetches = [
    ['of an evidence', () => fetchPdf(evidencePdfAddress('e-1'))],
    ['of labels', () => printLabels({ what: 'blank', propertyId: 'p-1', count: 4 }, 'sheet', 1)],
  ] as const

  it.each(fetches)('%s says in German what Nest says in English', async (_, fetching) => {
    refusing = {
      status: 500,
      body: JSON.stringify({ statusCode: 500, message: 'Internal Server Error' }),
    }

    await expect(fetching()).rejects.toThrow('Auf dem Server ist ein Fehler aufgetreten.')
  })

  // refusalOf of the foundation tells whoever listens for another account
  // signed in (the provider of the queries asks again who is signed in).
  it.each(fetches)(
    '%s refuses through the foundation when another account signed in',
    async (_, fetching) => {
      const answer = {
        statusCode: 409,
        message: 'Angemeldet ist ein anderes Konto.',
        code: otherAccountSignedIn,
      }

      refusing = { status: 409, body: JSON.stringify(answer) }
      vi.mocked(refusalOf).mockClear()

      const refused: unknown = await fetching().catch((error: unknown) => error)

      expect(refusalOf).toHaveBeenCalledWith(409, answer)
      expect(isOtherAccount(refused)).toBe(true)
    },
  )

  it('keeps its own sentence where the answer brings none', async () => {
    refusing = { status: 502, body: '<html>Bad Gateway</html>' }

    await expect(fetchPdf(evidencePdfAddress('e-1'))).rejects.toThrow('Das PDF ist nicht gelungen.')
    await expect(
      printLabels({ what: 'blank', propertyId: 'p-1', count: 4 }, 'sheet', 1),
    ).rejects.toThrow('Der Druck ist nicht gelungen.')
  })
})

describe('a PDF that comes after another account took the page over', () => {
  const fetches = [
    ['of an evidence', () => fetchPdf(evidencePdfAddress('e-1'))],
    ['of labels', () => printLabels({ what: 'blank', propertyId: 'p-1', count: 4 }, 'sheet', 1)],
  ] as const

  it.each(fetches)('%s reaches no screen', async (_, fetching) => {
    takenOver = true

    await expect(fetching()).rejects.toBeInstanceOf(AnsweredForAnotherAccount)
  })

  it.each(fetches)('%s reaches no screen as a refusal either', async (_, fetching) => {
    takenOver = true
    refusing = {
      status: 403,
      body: JSON.stringify({
        statusCode: 403,
        message: 'Dieser Nachweis liegt nicht in deinem Bereich.',
      }),
    }

    await expect(fetching()).rejects.toBeInstanceOf(AnsweredForAnotherAccount)
  })
})
