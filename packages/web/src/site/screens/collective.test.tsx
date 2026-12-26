import { createHash } from 'node:crypto'

import { canonicalForm } from '@opengewerk/haustechnik-domain'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { failureWords } from '../../app/failure.js'
import { pageOnDevice } from '../../app/signing.js'
import { servingCatalogue } from '../../app/test-catalogue.js'
import { formCatalogue, heaterDuty, inspection, lineOf, workServer } from '../test-form.js'
import {
  afterEachSiteTest,
  goOffline,
  heater,
  house,
  mountSite,
  pump,
  queued,
  school,
} from '../test-site.js'

/**
 * A collective activity on site (#342, 4.4 of the concept): the list of its
 * assets with their results, the result of one asset without a signature,
 * and the one signature under a page that names every asset with its
 * result, all of it also without a network.
 */

afterEach(afterEachSiteTest)

const withTheForm = { answers: servingCatalogue(formCatalogue) }
const atTheSchool = { propertyId: school.id, areaId: school.areaId }

const collective = {
  ...inspection,
  id: 'ac-col',
  assetId: null,
  buildingId: house.id,
  title: 'Prüfung der Speicher, Schulhaus',
  formKey: null,
  formVersion: null,
  collectiveKind: 'probe.heater_test',
  collectiveId: null,
}
const atTheHeater = { ...inspection, id: 'ac-heater', collectiveId: collective.id }
const atThePump = { ...inspection, id: 'ac-pump', assetId: pump.id, collectiveId: collective.id }
const pumpDuty = { ...heaterDuty, id: 'du-pump', assetId: pump.id }

/**
 * The school with the collective activity of the heater and the pump: the
 * heater has its result, the pump has the one given, or none.
 */
function collectiveServer(
  pumpResult: { result: string; resultReason: string | null } | null = null,
  pumpDay = '2026-10-09',
) {
  const server = workServer()

  server.put('duties', pumpDuty)
  server.put('activities', collective)
  server.put('activities', { ...atTheHeater, status: 'started', performedOn: '2026-10-09' })
  // The day comes with the first input, as the result does.
  server.put(
    'activities',
    pumpResult === null ? atThePump : { ...atThePump, status: 'started', performedOn: pumpDay },
  )
  server.put('activity_duties', { ...lineOf(atTheHeater.id), result: 'without_defects' })
  server.put('activity_duties', {
    ...lineOf(atThePump.id),
    dutyId: pumpDuty.id,
    ...(pumpResult ?? {}),
  })

  return server
}

function draw() {
  const field = screen.getByRole('img', { name: 'Feld für die Unterschrift' })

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

describe('a collective activity on site', () => {
  it('lists its assets with their results, and leads to the signature once every asset has one', async () => {
    await mountSite(`/vorgaenge/${collective.id}`, { server: collectiveServer(), ...withTheForm })

    const list = await screen.findByRole('list', { name: 'Anlagen' })

    expect(
      within(list)
        .getAllByRole('link')
        .map((row) => [row.textContent, row.getAttribute('href')]),
    ).toEqual([
      ['AN-00057 Aufzug HeizraumErdgeschoss, E.14 HeizraumOhne Mangel', '/m/vorgaenge/ac-heater'],
      ['AN-00059 ZirkulationspumpeErdgeschoss, E.14 Heizraumoffen', '/m/vorgaenge/ac-pump'],
    ])
    expect(screen.getByText('1 von 2 mit Ergebnis')).toBeTruthy()
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Weiter zur Unterschrift' }).disabled,
    ).toBe(true)
    expect(
      screen.getByText('Unterschrieben wird, wenn jede Anlage ein Ergebnis hat. Noch 1 ohne.'),
    ).toBeTruthy()
  })

  it('counts an asset that could not be reached, not performed with its reason, as one with a result', async () => {
    await mountSite(`/vorgaenge/${collective.id}`, {
      server: collectiveServer({ result: 'not_performed', resultReason: 'Raum verschlossen' }),
      ...withTheForm,
    })

    await screen.findByText('2 von 2 mit Ergebnis')

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Weiter zur Unterschrift' }).disabled,
    ).toBe(false)
  })
})

describe('the result of an asset of a collective activity', () => {
  it('is given without a signature and asks no answer of an asset that could not be reached', async () => {
    const server = collectiveServer()

    await mountSite(`/vorgaenge/${atThePump.id}/ergebnis`, { server, ...withTheForm })
    await screen.findByRole('group', { name: 'Ergebnis' })

    expect(screen.queryByRole('button', { name: 'Unterschreiben' })).toBeNull()
    expect(screen.queryByRole('img', { name: 'Feld für die Unterschrift' })).toBeNull()
    expect(
      screen.getByText('Unterschrieben wird einmal für alle Anlagen, unter der Liste.'),
    ).toBeTruthy()
    // Its protocol is still to be answered …
    expect(screen.getByText('Noch ohne Antwort:')).toBeTruthy()

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Ergebnis' })).getByRole('radio', {
        name: 'Nicht durchgeführt',
      }),
    )

    const reason = screen.getByRole('textbox', { name: /^Warum nicht durchgeführt/ })

    fireEvent.change(reason, { target: { value: 'Raum verschlossen' } })
    fireEvent.blur(reason)

    // … and not any more for an asset that could not be reached.
    await waitFor(() => {
      expect(screen.queryByText('Noch ohne Antwort:')).toBeNull()
    })
    await waitFor(() => {
      expect(queued(server)).toEqual(
        expect.arrayContaining([
          {
            entity: 'activities',
            kind: 'update',
            values: expect.objectContaining({ status: 'started' }),
          },
          {
            entity: 'activity_duties',
            kind: 'update',
            values: { result: 'not_performed', resultReason: 'Raum verschlossen' },
          },
        ]),
      )
    })
    // The first input begins the part, and its collective activity with it.
    expect(
      server
        .operations()
        .filter((operation) => operation.entity === 'activities')
        .map((operation) => operation.recordId)
        .sort(),
    ).toEqual([atThePump.id, collective.id].sort())

    fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    await screen.findByRole('list', { name: 'Anlagen' })
  })
})

describe('a wrong day of an asset', () => {
  it('keeps the screen until it is right, for the list names no day before the signature (#748)', async () => {
    const { client, router } = await mountSite(`/vorgaenge/${atThePump.id}/ergebnis`, {
      server: collectiveServer({ result: 'without_defects', resultReason: null }),
      ...withTheForm,
    })
    const day = await screen.findByLabelText<HTMLInputElement>('Tag der Prüfung')
    const toTheList = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    }
    const held = () => client.get('activities', atThePump.id)?.['performedOn']

    for (const wrong of ['0026-10-08', '6002-10-08', '']) {
      fireEvent.change(day, { target: { value: wrong } })
      toTheList()

      // Said under the field and beside the button, which are a screen apart.
      expect((await screen.findAllByText(/^Der Tag der Durchführung /)).length, wrong).toBe(2)
      expect(day.value).toBe(wrong)
      // Nor by any other way: the arrow of the header, the bar, the button of the browser.
      await act(async () => {
        void router.navigate({ to: '/' })
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(router.state.location.pathname).toContain('/ergebnis')
    }

    expect(held()).toBe('2026-10-09')

    fireEvent.change(day, { target: { value: '2026-10-08' } })
    toTheList()
    await screen.findByRole('list', { name: 'Anlagen' })
    await waitFor(() => {
      expect(held()).toBe('2026-10-08')
    })
  })

  it('keeps the screen as well where the device refuses the day while somebody leaves (#748)', async () => {
    const { client, router } = await mountSite(`/vorgaenge/${atThePump.id}/ergebnis`, {
      server: collectiveServer({ result: 'without_defects', resultReason: null }),
      ...withTheForm,
    })
    const day = await screen.findByLabelText<HTMLInputElement>('Tag der Prüfung')
    const update = client.update.bind(client)
    let refuse: () => void = () => undefined
    const writing = vi.spyOn(client, 'update').mockImplementation((...change) =>
      'performedOn' in change[2]
        ? new Promise((resolve) => {
            refuse = () => {
              resolve({ outcome: 'refused', reason: 'changed_elsewhere', fields: [] })
            }
          })
        : update(...change),
    )

    fireEvent.change(day, { target: { value: '2026-10-08' } })
    await waitFor(() => {
      expect(writing.mock.calls.some((change) => 'performedOn' in change[2])).toBe(true)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    await act(async () => {
      refuse()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(router.state.location.pathname).toContain('/ergebnis')
    // Said on the screen and beside the button, which are a screen apart.
    expect(
      screen.getAllByText('Jemand anderes hat das inzwischen geändert. Bitte neu ansehen.'),
    ).toHaveLength(2)
    expect(day.value).toBe('2026-10-09')

    // Seen, it may be left as it is.
    fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    await screen.findByRole('list', { name: 'Anlagen' })
  })

  it.each([
    ['a day refused before', 'performedOn', true],
    ['a remark refused before', 'remark', true],
    ['a remark written only then', 'remark', false],
  ])('keeps the screen once for %s somebody leaves (#748)', async (_input, field, before) => {
    const { client, router } = await mountSite(`/vorgaenge/${atThePump.id}/ergebnis`, {
      server: collectiveServer({ result: 'without_defects', resultReason: null }),
      ...withTheForm,
    })
    const day = await screen.findByLabelText<HTMLInputElement>('Tag der Prüfung')
    const update = client.update.bind(client)
    const refusal = 'Jemand anderes hat das inzwischen geändert. Bitte neu ansehen.'

    vi.spyOn(client, 'update').mockImplementation((...change) =>
      field in change[2]
        ? Promise.resolve({ outcome: 'refused', reason: 'changed_elsewhere', fields: [] })
        : update(...change),
    )

    if (field === 'performedOn') {
      fireEvent.change(day, { target: { value: '2026-10-08' } })
      expect(await screen.findByText(refusal)).toBeTruthy()
      expect(day.value).toBe('2026-10-09')
    } else {
      const remark = screen.getByRole('textbox', { name: /^Bemerkung/ })

      fireEvent.change(remark, { target: { value: 'Lager läuft warm' } })

      // Not left, the field is written only by the way back.
      if (before) {
        fireEvent.blur(remark)
        expect(await screen.findByText(refusal)).toBeTruthy()
      }
    }

    const toTheList = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    }

    // Tapped twice in a hurry, it is said all the same.
    toTheList()
    toTheList()
    await waitFor(() => {
      expect(screen.getAllByText(refusal)).toHaveLength(2)
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(router.state.location.pathname).toContain('/ergebnis')

    // Seen, it may be left as it is.
    toTheList()
    await screen.findByRole('list', { name: 'Anlagen' })
  })

  it('waits for a remark typed while the day is written, and keeps nobody twice for it (#748)', async () => {
    const { client, router } = await mountSite(`/vorgaenge/${atThePump.id}/ergebnis`, {
      server: collectiveServer({ result: 'without_defects', resultReason: null }),
      ...withTheForm,
    })
    const day = await screen.findByLabelText<HTMLInputElement>('Tag der Prüfung')
    const update = client.update.bind(client)
    const refused = { outcome: 'refused', reason: 'changed_elsewhere', fields: [] } as const
    const refusal = 'Jemand anderes hat das inzwischen geändert. Bitte neu ansehen.'
    const writes: (() => void)[] = []
    let refusing = false

    vi.spyOn(client, 'update').mockImplementation((...change) =>
      'remark' in change[2]
        ? Promise.resolve(refused)
        : !('performedOn' in change[2])
          ? update(...change)
          : refusing
            ? Promise.resolve(refused)
            : new Promise((resolve) => {
                writes.push(() => {
                  resolve(update(...change))
                })
              }),
    )
    const toTheList = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    }

    fireEvent.change(day, { target: { value: '2026-10-08' } })
    await waitFor(() => {
      expect(writes).toHaveLength(1)
    })
    toTheList()
    // The field is not left, so nothing but the way back writes it down.
    fireEvent.change(screen.getByRole('textbox', { name: /^Bemerkung/ }), {
      target: { value: 'Lager läuft warm' },
    })
    writes[0]?.()
    await waitFor(() => {
      expect(screen.getAllByText(refusal)).toHaveLength(2)
    })
    expect(router.state.location.pathname).toContain('/ergebnis')

    // Another input refused after that and made good keeps nobody for the remark again.
    refusing = true
    fireEvent.change(day, { target: { value: '2026-10-07' } })
    await waitFor(() => {
      expect(day.value).toBe('2026-10-08')
    })
    refusing = false
    fireEvent.change(day, { target: { value: '2026-10-06' } })
    await waitFor(() => {
      expect(writes).toHaveLength(2)
    })
    writes[1]?.()
    toTheList()
    await screen.findByRole('list', { name: 'Anlagen' })
  })

  it('keeps the screen for a day typed while the one before it is written (#748)', async () => {
    const { client, router } = await mountSite(`/vorgaenge/${atThePump.id}/ergebnis`, {
      server: collectiveServer({ result: 'without_defects', resultReason: null }),
      ...withTheForm,
    })
    const day = await screen.findByLabelText<HTMLInputElement>('Tag der Prüfung')
    const update = client.update.bind(client)
    const writes: { readonly write: () => void; readonly refuse: () => void }[] = []

    vi.spyOn(client, 'update').mockImplementation((...change) =>
      'performedOn' in change[2]
        ? new Promise((resolve) => {
            writes.push({
              write: () => {
                resolve(update(...change))
              },
              refuse: () => {
                resolve({ outcome: 'refused', reason: 'changed_elsewhere', fields: [] })
              },
            })
          })
        : update(...change),
    )
    const type = (typed: string) => {
      fireEvent.change(day, { target: { value: typed } })
    }
    const nextWrite = async (count: number) => {
      await waitFor(() => {
        expect(writes).toHaveLength(count)
      })

      return writes[count - 1]
    }
    const settled = (end: (() => void) | undefined) =>
      act(async () => {
        end?.()
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
    const toTheList = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    }

    // A wrong one: it is never written, so nothing of it is waited for.
    type('2026-10-08')
    const first = await nextWrite(1)

    toTheList()
    type('0026-10-07')
    await settled(first?.write)
    expect(router.state.location.pathname).toContain('/ergebnis')
    expect(day.value).toBe('0026-10-07')
    expect(screen.getAllByText(/^Der Tag der Durchführung /)).toHaveLength(2)

    // A right one, which the device refuses after the first is written.
    type('2026-10-07')
    const second = await nextWrite(2)

    toTheList()
    type('2026-10-06')
    await settled(second?.write)
    await settled((await nextWrite(3))?.refuse)
    expect(router.state.location.pathname).toContain('/ergebnis')
    expect(day.value).toBe('2026-10-07')

    // One refused that the next made good keeps nobody: there is nothing to say.
    type('2026-10-05')
    const fourth = await nextWrite(4)

    toTheList()
    type('2026-10-04')
    await settled(fourth?.refuse)
    await settled((await nextWrite(5))?.write)
    await screen.findByRole('list', { name: 'Anlagen' })
    expect(client.get('activities', atThePump.id)?.['performedOn']).toBe('2026-10-04')
  })

  it('says so and leads on where the device cannot write the day at all (#748)', async () => {
    const { client, router } = await mountSite(`/vorgaenge/${atThePump.id}/ergebnis`, {
      server: collectiveServer({ result: 'without_defects', resultReason: null }),
      ...withTheForm,
    })
    const day = await screen.findByLabelText<HTMLInputElement>('Tag der Prüfung')
    const update = client.update.bind(client)
    let full = true

    vi.spyOn(client, 'update').mockImplementation((...change) =>
      full && 'performedOn' in change[2]
        ? Promise.reject(new Error('The storage of the device is full.'))
        : update(...change),
    )

    fireEvent.change(day, { target: { value: '2026-10-08' } })
    expect(await screen.findByText(failureWords.input)).toBeTruthy()
    expect(router.state.location.pathname).toContain('/ergebnis')
    expect(day.value).toBe('2026-10-09')

    // Another input that is written leaves it said; the day written does not.
    const line = () =>
      client.list('activity_duties').find((each) => each['activityId'] === atThePump.id)

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Ergebnis' })).getByRole('radio', {
        name: 'Mit Mängeln',
      }),
    )
    await waitFor(() => {
      expect(line()?.['result']).toBe('with_defects')
    })
    expect(screen.getByText(failureWords.input)).toBeTruthy()
    full = false
    fireEvent.change(day, { target: { value: '2026-10-07' } })
    await waitFor(() => {
      expect(screen.queryByText(failureWords.input)).toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Zur Liste' }))
    await screen.findByRole('list', { name: 'Anlagen' })
    expect(client.get('activities', atThePump.id)?.['performedOn']).toBe('2026-10-07')
  })
})

describe('the one signature', () => {
  it('signs once, for the page of every asset, also without a network', async () => {
    const server = collectiveServer({ result: 'not_performed', resultReason: 'Raum verschlossen' })
    const { client } = await mountSite(`/vorgaenge/${collective.id}/unterschrift`, {
      server,
      ...withTheForm,
    })

    const named = await screen.findByRole('list', { name: 'Was Sie unterschreiben' })

    expect(
      within(named)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'AN-00057 Aufzug HeizraumErdgeschoss, E.14 HeizraumOhne Mangel',
      'AN-00059 ZirkulationspumpeErdgeschoss, E.14 HeizraumNicht durchgeführt',
    ])
    expect(screen.getByText('2 Nachweise, einer je Pflicht.')).toBeTruthy()
    expect(
      screen.getByText(
        'Nicht durchgeführt: AN-00059 Zirkulationspumpe. Ihr Termin bleibt, wie er ist.',
      ),
    ).toBeTruthy()

    goOffline(server)
    draw()

    const sign = screen.getByRole<HTMLButtonElement>('button', { name: 'Unterschreiben' })

    await waitFor(() => {
      expect(sign.disabled).toBe(false)
    })
    fireEvent.click(sign)

    expect(await screen.findByText('Unterschrieben')).toBeTruthy()

    // The page holds the page of each part, and the signature is for it.
    const page = pageOnDevice(client, collective.id)

    expect(page?.parts?.map((part) => [part.activity.id, part.place.asset?.id])).toEqual([
      [atTheHeater.id, heater.id],
      [atThePump.id, pump.id],
    ])
    expect(
      client.list('activity_signatures').filter((each) => each['activityId'] === collective.id),
    ).toMatchObject([
      {
        role: 'signer',
        pageFingerprint: createHash('sha256').update(canonicalForm(page), 'utf8').digest('hex'),
      },
    ])
    expect(atTheSchool.propertyId).toBe(school.id)
  })

  it('is not given while the day of an asset has its year half typed, and names the asset (#748)', async () => {
    const { client } = await mountSite(`/vorgaenge/${collective.id}/unterschrift`, {
      server: collectiveServer({ result: 'without_defects', resultReason: null }, '0026-10-09'),
      ...withTheForm,
    })

    await screen.findByRole('list', { name: 'Was Sie unterschreiben' })
    draw()

    const sign = screen.getByRole<HTMLButtonElement>('button', { name: 'Unterschreiben' })

    await waitFor(() => {
      expect(sign.disabled).toBe(false)
    })
    fireEvent.click(sign)

    expect(
      await screen.findByText(
        'Zirkulationspumpe: Der Tag der Durchführung braucht ein Jahr mit vier Ziffern, etwa 2026.',
      ),
    ).toBeTruthy()
    expect(client.list('activity_signatures')).toEqual([])
  })
})
