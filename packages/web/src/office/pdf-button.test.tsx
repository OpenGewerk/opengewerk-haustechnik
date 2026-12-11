import { AnsweredForAnotherAccount, RequestRefused } from '@opengewerk/platform-web/sync'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fileTrouble } from '../app/prints.js'
import { saysWhy } from '../app/says-why.js'
import { pdfWords, usePdf } from './pdf-button.js'

/** How often another account took the page over, as the foundation counts it. */
const turns = vi.hoisted(() => ({ now: 0 }))

vi.mock('@opengewerk/platform-web/sync', async (original) => {
  const sync = await original<typeof import('@opengewerk/platform-web/sync')>()

  return {
    ...sync,
    accountTurn: () => turns.now,
    stillTurn: (turn: number) => turn === turns.now,
  }
})

/** The sentence of an answer that came for the account before (#641). */
const late = new AnsweredForAnotherAccount().message

function Download() {
  const pdf = usePdf('/evidence/e-1/pdf', 'Nachweis')

  return (
    <>
      {pdf.button}
      {pdf.trouble}
    </>
  )
}

beforeEach(() => {
  turns.now = 0
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('what a screen says when a file did not come (#641)', () => {
  it('is the sentence of the server, of a late answer, and otherwise its own', () => {
    expect(fileTrouble(new RequestRefused(503, 'Hier macht niemand PDFs.'), 'eigen')).toBe(
      'Hier macht niemand PDFs.',
    )
    expect(fileTrouble(new AnsweredForAnotherAccount(), 'eigen')).toBe(late)
    // The browser says this in its own words, and in English.
    expect(fileTrouble(new TypeError('Failed to fetch'), 'eigen')).toBe('eigen')
    expect(fileTrouble('kaputt', 'eigen')).toBe('eigen')
  })

  it('lets the sentence of a refusal and of a late answer through, and nothing else (#673)', () => {
    expect(saysWhy(new RequestRefused(403, 'Dafür fehlt ein Recht.'))).toBe(true)
    expect(saysWhy(new AnsweredForAnotherAccount())).toBe(true)
    expect(saysWhy(new TypeError('Failed to fetch'))).toBe(false)
    expect(saysWhy(new Error('kaputt'))).toBe(false)
    expect(saysWhy(null)).toBe(false)
  })

  it('says of a PDF that came after another account took the page over that it was for the one before', async () => {
    vi.stubGlobal('fetch', () => {
      turns.now += 1

      return Promise.resolve(
        new Response(new Blob(['%PDF']), { headers: { 'Content-Type': 'application/pdf' } }),
      )
    })
    render(<Download />)

    fireEvent.click(screen.getByRole('button', { name: pdfWords.download }))

    await screen.findByText(late)
    expect(screen.queryByText(pdfWords.offline)).toBeNull()
  })

  it('says there is no connection where the request did not reach the server', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
    render(<Download />)

    fireEvent.click(screen.getByRole('button', { name: pdfWords.download }))

    await screen.findByText(pdfWords.offline)
    expect(screen.queryByText('Failed to fetch')).toBeNull()
  })
})
