import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { goOffline, goOnline, mountSite, queued, schoolServer } from '../test-site.js'

/**
 * A copy of a key handed out on site (#656), the board "Schlüssel vor Ort
 * ausgeben": the scan of the label of the copy opens the handing out, which
 * goes to the outbox with the signature, also without a network, for whoever
 * hands out copies.
 */

const at = { propertyId: 'p-school', areaId: 'a-nord' }
const key = {
  id: 'k-t03',
  lockingSystemId: 'ls-1',
  ...at,
  number: 'T-03',
  name: 'Technikräume',
  locksEveryRoom: false,
}
const copy = { id: 'c-3', keyId: key.id, ...at, number: 3, lostAt: null, lostReason: null }
const code = 'KEY3XQ7M2K9PDH4T'
const label = { id: 'kl-3', copyId: copy.id, ...at, code, blockedAt: null }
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

function withKeys() {
  const server = schoolServer()

  server.put('keys', key)
  server.put('key_copies', copy)
  server.put('key_copy_labels', label)
  server.put('contractors', firm)

  return server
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

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a copy of a key handed out on site (#656)', () => {
  it('opens by the scan of its label and goes out to a firm without a network', async () => {
    const { server, router, hold, client } = await mountSite('/scannen', {
      server: withKeys(),
      role: 'site_management',
    })

    hold(`https://haustechnik.example/a/${code}`)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/schluessel/${copy.id}/ausgeben`)
    })
    expect(await screen.findByText('T-03/3, Technikräume')).toBeTruthy()

    const confirm = screen.getByRole('button', { name: 'Ausgeben' }) as HTMLButtonElement

    fireEvent.change(screen.getByRole('combobox', { name: 'Fremdfirma' }), {
      target: { value: firm.id },
    })
    fireEvent.change(screen.getByLabelText('Name der Person'), {
      target: { value: 'Marco Petri' },
    })
    // Without the drawing it goes nowhere.
    expect(confirm.disabled).toBe(true)
    draw('Hier unterschreiben')
    await waitFor(() => {
      expect(confirm.disabled).toBe(false)
    })
    // Another day to bring it back after the signature: it was for the first.
    fireEvent.change(screen.getByLabelText(/^Zurück bis/), { target: { value: '2099-12-31' } })
    expect(confirm.disabled).toBe(true)
    draw('Hier unterschreiben')
    await waitFor(() => {
      expect(confirm.disabled).toBe(false)
    })
    // Another name after the signature: it was for the first one.
    fireEvent.change(screen.getByLabelText('Name der Person'), {
      target: { value: 'Marco Petring' },
    })
    expect(confirm.disabled).toBe(true)
    draw('Hier unterschreiben')
    await waitFor(() => {
      expect(confirm.disabled).toBe(false)
    })

    goOffline(server)
    fireEvent.click(confirm)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/scannen')
    })

    goOnline(server)
    await client.synchronise()
    expect(queued(server).find((each) => each.entity === 'key_issues')?.values).toMatchObject({
      copyId: copy.id,
      recipientKind: 'contractor',
      contractorId: firm.id,
      personName: 'Marco Petring',
    })
  })

  it('hands out to a person of the operator only with a network, also once the list was read', async () => {
    const { server } = await mountSite(`/schluessel/${copy.id}/ausgeben`, {
      server: withKeys(),
      role: 'site_management',
      answers: { '/key-issues/people': [{ userId: 'u-tobias', name: 'Tobias Wendt' }] },
    })

    fireEvent.click(await screen.findByRole('radio', { name: /Person des Betreibers/ }))
    fireEvent.change(await screen.findByRole('combobox', { name: 'Person' }), {
      target: { value: 'u-tobias' },
    })
    draw('Hier unterschreiben')

    const confirm = screen.getByRole('button', { name: 'Ausgeben' }) as HTMLButtonElement

    await waitFor(() => {
      expect(confirm.disabled).toBe(false)
    })
    goOffline(server)

    try {
      await waitFor(() => {
        expect(confirm.disabled).toBe(true)
      })
    } finally {
      goOnline(server)
    }
  })

  it('offers nothing to whoever may not hand copies out', async () => {
    await mountSite(`/schluessel/${copy.id}/ausgeben`, { server: withKeys(), role: 'technician' })

    expect(await screen.findByText(/Schlüssel gibt aus, wer dafür das Recht hat/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ausgeben' })).toBeNull()
  })

  it('says a copy is out already and gives it out no second time', async () => {
    const server = withKeys()

    server.put('key_issues', {
      id: 'i-1',
      copyId: copy.id,
      keyId: key.id,
      ...at,
      recipientKind: 'contractor',
      recipientUserId: null,
      contractorId: firm.id,
      personName: 'Marco Petri',
      dueOn: null,
      path: 'M1,1L2,2',
      signedAt: '2026-12-01T08:00:00.000Z',
      deviceInfo: null,
    })
    await mountSite(`/schluessel/${copy.id}/ausgeben`, { server, role: 'site_management' })

    expect(await screen.findByText(/schon ausgegeben/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Ausgeben' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('gives a copy out again once it came back', async () => {
    const server = withKeys()

    server.put('key_issues', {
      id: 'i-1',
      copyId: copy.id,
      keyId: key.id,
      ...at,
      recipientKind: 'contractor',
      recipientUserId: null,
      contractorId: firm.id,
      personName: 'Marco Petri',
      dueOn: null,
      path: 'M1,1L2,2',
      signedAt: '2026-12-01T08:00:00.000Z',
      deviceInfo: null,
    })
    server.put('key_returns', {
      id: 'r-1',
      issueId: 'i-1',
      copyId: copy.id,
      ...at,
      kind: 'returned',
      endedOn: '2026-12-05',
      path: 'M1,1L2,2',
      lostReason: null,
      recordedBy: 'u-lead',
    })
    await mountSite(`/schluessel/${copy.id}/ausgeben`, { server, role: 'site_management' })

    expect(await screen.findByRole('combobox', { name: 'Fremdfirma' })).toBeTruthy()
    expect(screen.queryByText(/schon ausgegeben/)).toBeNull()
  })
})
